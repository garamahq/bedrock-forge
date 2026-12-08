import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import { existsSync, readFileSync } from "fs";
import { resolve } from "path";
import { createRemoteExecutor } from "@bedrock-forge/remote-executor";
import {
  ExtensionManagement,
  UpdatesCompareItem,
  UpdatesCompareKind,
  UpdatesCompareResponse,
  VersionDiffStatus,
  resolveBestEffortPhpBinary,
} from "@bedrock-forge/shared";
import { SyncRepository } from "./sync.repository";
import { ServersService } from "../servers/servers.service";
import { UpdatesCompareDto } from "./dto/sync.dto";

export interface ProbeExtensionRecord {
  slug: string;
  name: string;
  package_name: string | null;
  management: ExtensionManagement;
  version: string | null;
  constraint: string | null;
  locked_version: string | null;
  locked_ref?: string | null;
}

export interface ProbeCoreRecord {
  package_name: string | null;
  management: ExtensionManagement;
  version: string | null;
  constraint: string | null;
  locked_version: string | null;
  locked_ref?: string | null;
}

export interface RemoteComposerValidation {
  composer_json_found: boolean;
  json_valid: boolean;
  json_error: string | null;
  composer_valid: boolean | null;
  lockfile_out_of_date?: boolean;
  unreachable_repositories?: string[];
  disk_drifts?: string[];
  errors: string[];
  warnings: string[];
}

export interface RemoteUpdatesProbe {
  is_bedrock: boolean;
  composer_lock_hash: string | null;
  core: ProbeCoreRecord;
  plugins: ProbeExtensionRecord[];
  themes: ProbeExtensionRecord[];
  validation?: RemoteComposerValidation;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function resolveCompareScriptPath(): string {
  const candidates = [
    resolve(__dirname, "../../../../../apps/worker/scripts/updates-compare.php"),
    resolve(__dirname, "../../../../worker/scripts/updates-compare.php"),
    resolve(process.cwd(), "apps/worker/scripts/updates-compare.php"),
    resolve(process.cwd(), "../worker/scripts/updates-compare.php"),
  ];
  for (const path of candidates) {
    if (existsSync(path)) return path;
  }
  throw new Error("Could not locate updates-compare.php script");
}

function normalizeVersionParts(raw: string): number[] | null {
  const cleaned = raw.trim().replace(/^v/i, "").split(/[-+]/)[0] ?? "";
  if (!/^\d+(?:\.\d+)*$/.test(cleaned)) return null;
  return cleaned.split(".").map((n) => Number(n));
}

export function compareVersions(
  sourceVer: string | null,
  targetVer: string | null,
): VersionDiffStatus {
  if (sourceVer && !targetVer) return "source_only";
  if (!sourceVer && targetVer) return "target_only";
  if (!sourceVer && !targetVer) return "match";

  const s = sourceVer!.trim();
  const t = targetVer!.trim();
  if (s === t) return "match";

  const sParts = normalizeVersionParts(s);
  const tParts = normalizeVersionParts(t);
  if (sParts && tParts) {
    const maxLen = Math.max(sParts.length, tParts.length);
    for (let i = 0; i < maxLen; i += 1) {
      const a = sParts[i] ?? 0;
      const b = tParts[i] ?? 0;
      if (a > b) return "source_newer";
      if (a < b) return "target_newer";
    }
    return "match";
  }

  return "differs";
}

function resolveStatus(
  src: ProbeExtensionRecord | ProbeCoreRecord | null,
  tgt: ProbeExtensionRecord | ProbeCoreRecord | null,
): VersionDiffStatus {
  if (src && !tgt) return "source_only";
  if (!src && tgt) return "target_only";
  if (!src && !tgt) return "match";

  const srcVer = src!.locked_version ?? src!.version;
  const tgtVer = tgt!.locked_version ?? tgt!.version;
  const verDiff = compareVersions(srcVer, tgtVer);
  if (verDiff !== "match") return verDiff;

  const srcRef = src!.locked_ref ?? null;
  const tgtRef = tgt!.locked_ref ?? null;
  if (srcRef && tgtRef && srcRef !== tgtRef) return "differs";

  if (src!.constraint && tgt!.constraint && src!.constraint !== tgt!.constraint) {
    return "differs";
  }

  return "match";
}

@Injectable()
export class SyncUpdatesService {
  private readonly logger = new Logger(SyncUpdatesService.name);

  constructor(
    private readonly repo: SyncRepository,
    private readonly servers: ServersService,
  ) {}

  async compareEnvironments(
    dto: UpdatesCompareDto,
  ): Promise<UpdatesCompareResponse> {
    if (dto.sourceEnvironmentId === dto.targetEnvironmentId) {
      throw new BadRequestException(
        "Source and target environments cannot be the same.",
      );
    }

    const started = Date.now();
    const [sourceEnv, targetEnv] = await Promise.all([
      this.repo.findEnvironmentById(dto.sourceEnvironmentId),
      this.repo.findEnvironmentById(dto.targetEnvironmentId),
    ]);

    if (
      sourceEnv.project.status === "archived" ||
      targetEnv.project.status === "archived"
    ) {
      throw new BadRequestException(
        "Project is archived — comparison and update sync are disabled.",
      );
    }

    const [sourceProbe, targetProbe] = await Promise.all([
      this.probeEnvironmentUpdates(
        Number(sourceEnv.server.id),
        sourceEnv.root_path,
      ),
      this.probeEnvironmentUpdates(
        Number(targetEnv.server.id),
        targetEnv.root_path,
      ),
    ]);

    const warnings: string[] = [];
    for (const [label, probe] of [
      [sourceEnv.type, sourceProbe],
      [targetEnv.type, targetProbe],
    ] as const) {
      const v = probe.validation;
      if (!v) continue;
      if (v.json_valid === false) {
        throw new BadRequestException({
          message: `${label} composer.json contains invalid JSON (${v.json_error ?? "Syntax error"}).`,
          code: "COMPOSER_INVALID_JSON",
          details: {
            environment: label,
            file: "composer.json",
            jsonError: v.json_error ?? "Syntax error",
          },
        });
      }
      if (v.composer_valid === false && v.errors.length > 0) {
        throw new BadRequestException({
          message: `${label} composer.json failed Composer validation: ${v.errors[0]}`,
          code: "COMPOSER_VALIDATE_FAILED",
          details: {
            environment: label,
            file: "composer.json",
            errors: v.errors,
          },
        });
      }
      for (const w of v.warnings) {
        warnings.push(`${label} composer.json: ${w}`);
      }
    }

    if (!sourceProbe.is_bedrock) {
      warnings.push(
        `Source (${sourceEnv.type}) does not have composer.json — Bedrock Composer lockfile promotion requires Bedrock on both environments.`,
      );
    }
    if (!targetProbe.is_bedrock) {
      warnings.push(
        `Target (${targetEnv.type}) does not have composer.json — Bedrock Composer lockfile promotion requires Bedrock on both environments.`,
      );
    }
    if (
      sourceProbe.is_bedrock &&
      sourceProbe.core.management !== "composer"
    ) {
      warnings.push(
        `Source (${sourceEnv.type}) WordPress Core is not declared in composer.json (roots/wordpress).`,
      );
    }

    const coreStatus = resolveStatus(sourceProbe.core, targetProbe.core);
    const core: UpdatesCompareItem = {
      kind: "core",
      slug: "wordpress-core",
      name: "WordPress Core",
      packageName:
        sourceProbe.core.package_name ?? targetProbe.core.package_name,
      management: sourceProbe.core.management,
      sourceVersion: sourceProbe.core.version,
      targetVersion: targetProbe.core.version,
      sourceConstraint: sourceProbe.core.constraint,
      targetConstraint: targetProbe.core.constraint,
      sourceLockedVersion: sourceProbe.core.locked_version,
      targetLockedVersion: targetProbe.core.locked_version,
      sourceLockedRef: sourceProbe.core.locked_ref ?? null,
      targetLockedRef: targetProbe.core.locked_ref ?? null,
      status: coreStatus,
      selectable: Boolean(sourceProbe.core.version || sourceProbe.core.locked_version),
    };

    const plugins = this.diffExtensionLists(
      "plugin",
      sourceProbe.plugins,
      targetProbe.plugins,
    );
    const themes = this.diffExtensionLists(
      "theme",
      sourceProbe.themes,
      targetProbe.themes,
    );

    const composerLockInSync = Boolean(
      sourceProbe.composer_lock_hash &&
        targetProbe.composer_lock_hash &&
        sourceProbe.composer_lock_hash === targetProbe.composer_lock_hash,
    );

    const unreachableRepositories = Array.from(
      new Set([
        ...(sourceProbe.validation?.unreachable_repositories ?? []),
        ...(targetProbe.validation?.unreachable_repositories ?? []),
      ]),
    );
    const diskDrifts = Array.from(
      new Set([
        ...(sourceProbe.validation?.disk_drifts ?? []).map(
          (d) => `${sourceEnv.type}: ${d}`,
        ),
        ...(targetProbe.validation?.disk_drifts ?? []).map(
          (d) => `${targetEnv.type}: ${d}`,
        ),
      ]),
    );

    return {
      sourceEnvironmentId: dto.sourceEnvironmentId,
      targetEnvironmentId: dto.targetEnvironmentId,
      sourceIsBedrock: sourceProbe.is_bedrock,
      targetIsBedrock: targetProbe.is_bedrock,
      composerLockInSync,
      comparedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
      core,
      plugins,
      themes,
      warnings,
      ...(unreachableRepositories.length > 0 ? { unreachableRepositories } : {}),
      ...(sourceProbe.validation?.lockfile_out_of_date !== undefined
        ? { sourceLockfileOutOfDate: sourceProbe.validation.lockfile_out_of_date }
        : {}),
      ...(targetProbe.validation?.lockfile_out_of_date !== undefined
        ? { targetLockfileOutOfDate: targetProbe.validation.lockfile_out_of_date }
        : {}),
      ...(diskDrifts.length > 0 ? { diskDrifts } : {}),
    };
  }

  private diffExtensionLists(
    kind: Exclude<UpdatesCompareKind, "core">,
    sourceList: ProbeExtensionRecord[],
    targetList: ProbeExtensionRecord[],
  ): UpdatesCompareItem[] {
    const srcBySlug = new Map(sourceList.map((item) => [item.slug, item]));
    const tgtBySlug = new Map(targetList.map((item) => [item.slug, item]));
    const allSlugs = Array.from(
      new Set([...srcBySlug.keys(), ...tgtBySlug.keys()]),
    ).sort((a, b) => a.localeCompare(b));

    return allSlugs.map((slug) => {
      const src = srcBySlug.get(slug) ?? null;
      const tgt = tgtBySlug.get(slug) ?? null;
      const status = resolveStatus(src, tgt);
      const management =
        src?.management ?? tgt?.management ?? ("custom" as ExtensionManagement);

      return {
        kind,
        slug,
        name: src?.name ?? tgt?.name ?? slug,
        packageName: src?.package_name ?? tgt?.package_name ?? null,
        management,
        sourceVersion: src?.version ?? null,
        targetVersion: tgt?.version ?? null,
        sourceConstraint: src?.constraint ?? null,
        targetConstraint: tgt?.constraint ?? null,
        sourceLockedVersion: src?.locked_version ?? null,
        targetLockedVersion: tgt?.locked_version ?? null,
        sourceLockedRef: src?.locked_ref ?? null,
        targetLockedRef: tgt?.locked_ref ?? null,
        status,
        selectable: src !== null,
      };
    });
  }

  protected async probeEnvironmentUpdates(
    serverId: number,
    rootPath: string,
  ): Promise<RemoteUpdatesProbe> {
    const scriptPath = resolveCompareScriptPath();
    const scriptB64 = Buffer.from(readFileSync(scriptPath, "utf8")).toString(
      "base64",
    );
    const sshConfig = await this.servers.getServerSshConfig(serverId);
    const executor = createRemoteExecutor(sshConfig);
    const cleanRoot = rootPath.replace(/\/+$/, "") || "/";
    const phpBin = await resolveBestEffortPhpBinary(executor, cleanRoot, [
      "json",
    ]);
    const phpCmd = phpBin === "php" ? "php" : shellQuote(phpBin);

    const cmd = `echo ${shellQuote(scriptB64)} | base64 -d | ${phpCmd} -- --docroot=${shellQuote(cleanRoot)}`;
    const res = await executor.execute(cmd, { timeout: 25_000 });
    if (res.code !== 0) {
      this.logger.warn(
        `updates-compare probe failed on server ${serverId} (${cleanRoot}): ${res.stderr}`,
      );
      throw new BadRequestException(
        `Failed to inspect updates on ${cleanRoot}: ${res.stderr.trim() || "SSH/PHP error"}`,
      );
    }

    try {
      return JSON.parse(res.stdout) as RemoteUpdatesProbe;
    } catch {
      throw new BadRequestException(
        `Invalid JSON from updates inspector on ${cleanRoot}.`,
      );
    }
  }
}
