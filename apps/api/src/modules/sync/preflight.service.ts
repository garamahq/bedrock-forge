import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import {
  PreflightCheckItem,
  PreflightReport,
  PreflightStatus,
  QUEUES,
  ROLES,
} from "@bedrock-forge/shared";
import { createRemoteExecutor } from "@bedrock-forge/remote-executor";
import { SyncRepository } from "./sync.repository";
import { ServersService } from "../servers/servers.service";
import { MaintenanceWindowsService } from "../maintenance-windows/maintenance-windows.service";
import { PreflightCheckDto } from "./dto/sync.dto";

const FATAL_MARKERS = [
  "There has been a critical error on this website",
  "There has been a critical error on your website",
  "Error establishing a database connection",
  "<b>Fatal error</b>:",
  "PHP Fatal error:",
  "Parse error: syntax error",
];

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function parseMajorMinor(version: string): [number, number] | null {
  const m = version.trim().match(/^(\d+)\.(\d+)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2])];
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(0)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

interface RemoteProbeResult {
  reachable: boolean;
  error?: string;
  dirExists: boolean;
  dirWritable: boolean;
  freeBytes: number;
  usedBytes: number;
  phpVersion: string;
  wpVersion: string;
  gitDirtyCount: number | null;
  hasComposer?: boolean;
  hasComposerJson?: boolean;
  unreachableRepos?: string[];
  diskDrifts?: string[];
}

@Injectable()
export class PreflightService {
  private readonly logger = new Logger(PreflightService.name);

  constructor(
    private readonly repo: SyncRepository,
    private readonly servers: ServersService,
    private readonly maintenanceWindows: MaintenanceWindowsService,
    @InjectQueue(QUEUES.SYNC) private readonly syncQueue: Queue,
  ) {}

  async runPreflight(
    dto: PreflightCheckDto,
    actorRoles?: readonly string[],
  ): Promise<PreflightReport> {
    const started = Date.now();
    const isSync =
      dto.operation === "sync:clone" ||
      dto.operation === "sync:push" ||
      dto.operation === "sync:updates";

    if (isSync && !dto.sourceEnvironmentId) {
      throw new BadRequestException(
        "sourceEnvironmentId is required for sync preflight checks.",
      );
    }
    if (
      dto.sourceEnvironmentId &&
      dto.sourceEnvironmentId === dto.targetEnvironmentId
    ) {
      throw new BadRequestException(
        "Source and target environments cannot be the same.",
      );
    }

    const [targetEnv, sourceEnv] = await Promise.all([
      this.repo.findEnvironmentById(dto.targetEnvironmentId),
      dto.sourceEnvironmentId
        ? this.repo.findEnvironmentById(dto.sourceEnvironmentId)
        : Promise.resolve(null),
    ]);

    const checks: PreflightCheckItem[] = [];

    // 1. Concurrency / active jobs & Redis lock
    const [hasActiveDbJob, redisLockHeld] = await Promise.all([
      this.repo.hasActiveJob(targetEnv.id),
      this.isRedisEnvLockHeld(Number(targetEnv.id)),
    ]);
    if (hasActiveDbJob || redisLockHeld) {
      checks.push({
        id: "concurrency",
        title: "Environment availability",
        status: "block",
        summary: `Another sync, backup, or update is active on ${targetEnv.type}.`,
        detail: redisLockHeld
          ? "Per-environment Redis lock is currently held."
          : "Queued or active mutating job found in job_executions.",
      });
    } else {
      checks.push({
        id: "concurrency",
        title: "Environment availability",
        status: "pass",
        summary: `No conflicting jobs running on ${targetEnv.type}.`,
      });
    }

    // 2. Maintenance window awareness
    const underMaintenance = await this.maintenanceWindows
      .isEnvironmentUnderMaintenance(Number(targetEnv.id))
      .catch(() => false);
    checks.push({
      id: "maintenance",
      title: "Maintenance window",
      status: targetEnv.project.status === "archived" ? "block" : "pass",
      summary:
        targetEnv.project.status === "archived"
          ? "Project is archived — mutating operations are blocked."
          : underMaintenance
            ? `Active maintenance window covers ${targetEnv.type} (alerts suppressed).`
            : "No active maintenance window.",
    });

    // 3. Safety backup readiness
    const scope = dto.scope ?? "both";
    const needsDbBackup =
      dto.operation === "sync:clone" ||
      (dto.operation === "sync:push" && scope !== "files") ||
      (dto.operation === "sync:updates" &&
        (dto.updatesMode === "lockfile" || dto.includeCore === true)) ||
      dto.operation === "plugin:update";
    const latestBackup = await this.repo.findLatestCompletedBackup(targetEnv.id);

    if (needsDbBackup) {
      if (dto.skipSafetyBackup) {
        const isAdmin = actorRoles?.includes(ROLES.ADMIN) ?? false;
        checks.push({
          id: "backup",
          title: "Safety backup",
          status: isAdmin ? "warn" : "block",
          summary: isAdmin
            ? "Safety backup will be skipped (admin override)."
            : "Only administrators may skip the safety backup.",
        });
      } else if (!targetEnv.google_drive_folder_id) {
        checks.push({
          id: "backup",
          title: "Safety backup",
          status: dto.operation === "plugin:update" ? "warn" : "block",
          summary:
            dto.operation === "plugin:update"
              ? "No Google Drive folder — rollback will rely on composer.lock snapshot only."
              : `Target (${targetEnv.type}) has no Google Drive folder configured for safety backup.`,
        });
      } else {
        const ageHours = latestBackup?.completed_at
          ? Math.round(
              (Date.now() - new Date(latestBackup.completed_at).getTime()) /
                3_600_000,
            )
          : null;
        checks.push({
          id: "backup",
          title: "Safety backup",
          status: "pass",
          summary: "Google Drive configured; pre-operation safety backup will run.",
          detail:
            ageHours !== null
              ? `Last completed backup: ${ageHours}h ago (${latestBackup?.type}).`
              : "No previous backup recorded yet.",
        });
      }
    } else {
      checks.push({
        id: "backup",
        title: "Safety backup",
        status: "pass",
        summary:
          dto.operation === "sync:updates"
            ? "Plugin/theme updates preserve .env, database, and uploads; automatic Composer snapshot will run."
            : "Files-only operation preserves .env, wp-config.php, and database.",
      });
    }

    // 4. Remote SSH probes (parallel for source & target)
    const [targetProbe, sourceProbe] = await Promise.all([
      this.probeEnvironment(Number(targetEnv.server.id), targetEnv.root_path),
      sourceEnv
        ? this.probeEnvironment(Number(sourceEnv.server.id), sourceEnv.root_path)
        : Promise.resolve(null),
    ]);

    if (!targetProbe.reachable || !targetProbe.dirExists) {
      checks.push({
        id: "ssh-target",
        title: `Target SSH & path (${targetEnv.type})`,
        status: "block",
        summary: !targetProbe.reachable
          ? `Cannot reach server ${targetEnv.server.name} via SSH.`
          : `Target directory ${targetEnv.root_path} does not exist.`,
        detail: targetProbe.error,
      });
    } else if (!targetProbe.dirWritable) {
      checks.push({
        id: "ssh-target",
        title: `Target SSH & path (${targetEnv.type})`,
        status: "block",
        summary: `Target directory ${targetEnv.root_path} is not writable by SSH user.`,
      });
    } else {
      checks.push({
        id: "ssh-target",
        title: `Target SSH & path (${targetEnv.type})`,
        status: "pass",
        summary: `Connected to ${targetEnv.server.name}; ${targetEnv.root_path} is writable.`,
      });
    }

    if (sourceEnv && sourceProbe) {
      if (!sourceProbe.reachable || !sourceProbe.dirExists) {
        checks.push({
          id: "ssh-source",
          title: `Source SSH & path (${sourceEnv.type})`,
          status: "block",
          summary: !sourceProbe.reachable
            ? `Cannot reach source server ${sourceEnv.server.name} via SSH.`
            : `Source directory ${sourceEnv.root_path} does not exist.`,
          detail: sourceProbe.error,
        });
      } else {
        checks.push({
          id: "ssh-source",
          title: `Source SSH & path (${sourceEnv.type})`,
          status: "pass",
          summary: `Connected to ${sourceEnv.server.name}; source size ~${formatBytes(sourceProbe.usedBytes)}.`,
        });
      }
    }

    // 5. Disk headroom on target
    if (targetProbe.reachable && targetProbe.freeBytes > 0) {
      const estimatedNeed =
        sourceProbe && sourceProbe.usedBytes > 0
          ? Math.ceil(sourceProbe.usedBytes * 1.5)
          : 512 * 1024 * 1024; // 512 MB minimum baseline
      const minWarn = Math.max(estimatedNeed, 1024 * 1024 * 1024);
      let diskStatus: PreflightStatus = "pass";
      if (targetProbe.freeBytes < estimatedNeed) {
        diskStatus = "block";
      } else if (targetProbe.freeBytes < minWarn) {
        diskStatus = "warn";
      }
      checks.push({
        id: "disk",
        title: "Target disk space",
        status: diskStatus,
        summary: `${formatBytes(targetProbe.freeBytes)} free on ${targetEnv.server.name} (required ≥ ${formatBytes(estimatedNeed)}).`,
      });
    }

    // 6. Runtime compatibility (PHP / WP versions)
    if (targetProbe.reachable) {
      if (sourceProbe?.reachable && sourceProbe.phpVersion && targetProbe.phpVersion) {
        const srcVer = parseMajorMinor(sourceProbe.phpVersion);
        const tgtVer = parseMajorMinor(targetProbe.phpVersion);
        const mismatch =
          srcVer && tgtVer && (srcVer[0] !== tgtVer[0] || srcVer[1] !== tgtVer[1]);
        checks.push({
          id: "compatibility",
          title: "PHP & WordPress compatibility",
          status: mismatch ? "warn" : "pass",
          summary: mismatch
            ? `PHP version differs: source ${sourceProbe.phpVersion} vs target ${targetProbe.phpVersion}.`
            : `PHP ${targetProbe.phpVersion}${targetProbe.wpVersion ? ` · WP ${targetProbe.wpVersion}` : ""}.`,
          detail:
            sourceProbe.wpVersion && targetProbe.wpVersion && sourceProbe.wpVersion !== targetProbe.wpVersion
              ? `WordPress version: source ${sourceProbe.wpVersion} → target ${targetProbe.wpVersion}`
              : undefined,
        });
      } else if (targetProbe.phpVersion) {
        checks.push({
          id: "compatibility",
          title: "Runtime environment",
          status: "pass",
          summary: `PHP ${targetProbe.phpVersion}${targetProbe.wpVersion ? ` · WP ${targetProbe.wpVersion}` : ""}.`,
        });
      }
    }

    // 6.5 Composer availability & Bedrock manifest check for updates sync
    if (dto.operation === "sync:updates" && targetProbe.reachable) {
      const targetMissingComposer = targetProbe.hasComposer === false;
      const targetMissingJson = targetProbe.hasComposerJson === false;
      const sourceMissingJson =
        sourceProbe?.reachable && sourceProbe.hasComposerJson === false;

      if (targetMissingComposer || targetMissingJson || sourceMissingJson) {
        checks.push({
          id: "composer",
          title: "Bedrock Composer readiness",
          status: "block",
          summary: targetMissingComposer
            ? `Composer binary not found on ${targetEnv.server.name}.`
            : targetMissingJson
              ? `composer.json not found on target (${targetEnv.type}).`
              : `composer.json not found on source (${sourceEnv?.type ?? "source"}).`,
        });
      } else {
        checks.push({
          id: "composer",
          title: "Bedrock Composer readiness",
          status: "pass",
          summary: `Composer and composer.json verified on both ${sourceEnv?.type ?? "source"} and ${targetEnv.type}.`,
        });
      }

      const unreachableHosts = Array.from(
        new Set([
          ...(targetProbe.unreachableRepos ?? []),
          ...(sourceProbe?.unreachableRepos ?? []),
        ]),
      );
      if (unreachableHosts.length > 0) {
        checks.push({
          id: "composer-repos",
          title: "Composer repository reachability",
          status: "warn",
          summary: `Unreachable custom Composer repository host(s): ${unreachableHosts.join(", ")}.`,
          detail:
            "Standard packages (WP Core / WPackagist) will attempt temporary custom-repo bypass, while custom packages from offline repositories will fail until replaced or migrated.",
        });
      }

      const driftDetails: string[] = [];
      for (const drift of targetProbe.diskDrifts ?? []) {
        driftDetails.push(`${targetEnv.type}: ${drift}`);
      }
      for (const drift of sourceProbe?.diskDrifts ?? []) {
        driftDetails.push(`${sourceEnv?.type ?? "source"}: ${drift}`);
      }
      if (driftDetails.length > 0) {
        checks.push({
          id: "disk-drift",
          title: "Lockfile vs disk alignment",
          status: "warn",
          summary: `Disk version differs from composer.lock (${driftDetails.join("; ")}).`,
        });
      }
    }

    // 7. Git working tree cleanliness on target (warns if uncommitted changes would be overwritten)
    if (
      targetProbe.reachable &&
      targetProbe.gitDirtyCount !== null &&
      (dto.operation === "git:deploy" ||
        dto.operation === "sync:clone" ||
        (dto.operation === "sync:push" && scope !== "database"))
    ) {
      checks.push({
        id: "git-tree",
        title: "Target Git working tree",
        status: targetProbe.gitDirtyCount > 0 ? "warn" : "pass",
        summary:
          targetProbe.gitDirtyCount > 0
            ? `${targetProbe.gitDirtyCount} uncommitted file(s) on ${targetEnv.type} may be overwritten.`
            : "Working tree is clean.",
      });
    }

    // 8. Live HTTP health of target
    if (targetEnv.url) {
      const httpCheck = await this.probeHttpHealth(targetEnv.url);
      checks.push({
        id: "http-health",
        title: "Target HTTP health",
        status: httpCheck.healthy ? "pass" : "warn",
        summary: httpCheck.summary,
        detail: httpCheck.detail,
      });
    }

    // 9. Scope & data protection summary
    if (isSync) {
      const protections: string[] = [];
      if (targetEnv.protected_tables.length > 0) {
        protections.push(`${targetEnv.protected_tables.length} protected table(s)`);
      }
      if (targetEnv.protected_post_types.length > 0) {
        protections.push(`${targetEnv.protected_post_types.length} protected CPT(s)`);
      }
      if (targetEnv.sql_protection_queries.length > 0) {
        protections.push(`${targetEnv.sql_protection_queries.length} post-import SQL rule(s)`);
      }
      const isProd = targetEnv.type.toLowerCase() === "production";
      const opSummary =
        dto.operation === "sync:updates"
          ? isProd
            ? `Promoting Composer updates (${dto.updatesMode ?? "selective"}) to PRODUCTION (${targetEnv.url}).`
            : `Promoting Composer updates (${dto.updatesMode ?? "selective"}) from ${sourceEnv?.type ?? "source"} → ${targetEnv.type}.`
          : isProd
            ? `Overwriting PRODUCTION (${targetEnv.url}) with ${scope}.`
            : `Syncing ${scope} from ${sourceEnv?.type ?? "source"} → ${targetEnv.type}.`;
      const opDetail =
        dto.operation === "sync:updates"
          ? "Database tables, uploads, and .env are preserved; pre-update Composer snapshot rollback is enabled."
          : protections.length > 0
            ? `Preserved on target: ${protections.join(", ")}.`
            : "Config files (.env, wp-config.php, .htaccess) are excluded from file sync.";
      checks.push({
        id: "impact",
        title: "Impact & protections",
        status: isProd ? "warn" : "pass",
        summary: opSummary,
        detail: opDetail,
      });
    }

    const overall = this.computeOverall(checks);

    return {
      operation: dto.operation,
      sourceEnvironmentId: dto.sourceEnvironmentId,
      targetEnvironmentId: dto.targetEnvironmentId,
      scope: isSync ? (scope as "database" | "files" | "both") : undefined,
      overall,
      checkedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
      checks,
    };
  }

  private computeOverall(checks: PreflightCheckItem[]): PreflightStatus {
    if (checks.some((c) => c.status === "block")) return "block";
    if (checks.some((c) => c.status === "warn")) return "warn";
    return "pass";
  }

  private async isRedisEnvLockHeld(environmentId: number): Promise<boolean> {
    try {
      const client = (await this.syncQueue.client) as unknown as {
        get?: (key: string) => Promise<string | null>;
      };
      if (typeof client?.get !== "function") return false;
      const val = await client.get(`forge:env-lock:${environmentId}`);
      return val !== null;
    } catch {
      return false;
    }
  }

  protected async probeEnvironment(
    serverId: number,
    rootPath: string,
  ): Promise<RemoteProbeResult> {
    try {
      const sshConfig = await this.servers.getServerSshConfig(serverId);
      const executor = createRemoteExecutor(sshConfig);
      const cleanRoot = rootPath.replace(/\/+$/, "") || "/";
      const qRoot = shellQuote(cleanRoot);
      const composerPreflightPhp = [
        "<?php",
        "$root = $argv[1] ?? ''; $wpVer = trim((string) ($argv[2] ?? ''));",
        "$cdir = file_exists($root . '/composer.json') ? $root : (file_exists(dirname($root) . '/composer.json') ? dirname($root) : '');",
        "if ($cdir === '') exit(0);",
        "$json = @json_decode((string) @file_get_contents($cdir . '/composer.json'), true);",
        "if (is_array($json) && !empty($json['repositories']) && is_array($json['repositories'])) {",
        "  $std = ['repo.packagist.org', 'wpackagist.org', 'packagist.org', 'github.com', 'gitlab.com', 'bitbucket.org', 'codeload.github.com'];",
        "  $bad = [];",
        "  foreach ($json['repositories'] as $repo) {",
        "    if (!is_array($repo) || empty($repo['url']) || !is_string($repo['url'])) continue;",
        "    $host = parse_url($repo['url'], PHP_URL_HOST);",
        "    if (!is_string($host) || $host === '' || in_array(strtolower($host), $std, true)) continue;",
        "    if (filter_var($host, FILTER_VALIDATE_IP)) continue;",
        "    if (@gethostbyname($host) === $host) $bad[] = $host;",
        "  }",
        "  if ($bad) echo 'UNREACHABLE_REPOS=' . implode(',', array_values(array_unique($bad))) . \"\\n\";",
        "}",
        "if ($wpVer !== '' && file_exists($cdir . '/composer.lock')) {",
        "  $lock = @json_decode((string) @file_get_contents($cdir . '/composer.lock'), true);",
        "  if (is_array($lock) && !empty($lock['packages']) && is_array($lock['packages'])) {",
        "    foreach ($lock['packages'] as $pkg) {",
        "      $name = $pkg['name'] ?? '';",
        "      if ($name === 'roots/wordpress' || $name === 'johnpbloch/wordpress-core') {",
        "        $lv = ltrim((string) ($pkg['version'] ?? ''), 'v');",
        "        if ($lv !== '' && $lv !== $wpVer) echo 'DISK_DRIFT=' . $name . ':' . $wpVer . '!=' . $lv . \"\\n\";",
        "        break;",
        "      }",
        "    }",
        "  }",
        "}",
      ].join(" ");
      const composerPreflightB64 = Buffer.from(
        composerPreflightPhp,
        "utf8",
      ).toString("base64");

      const script = [
        `if [ -d ${qRoot} ]; then echo "DIR_EXISTS=1"; else echo "DIR_EXISTS=0"; fi`,
        `if [ -w ${qRoot} ]; then echo "DIR_WRITABLE=1"; else echo "DIR_WRITABLE=0"; fi`,
        `df -Pk ${qRoot} 2>/dev/null | awk 'NR==2 {print "FREE_KB=" $4}'`,
        `du -sk ${qRoot} 2>/dev/null | awk '{print "USED_KB=" $1}'`,
        `SITE_PHP=$(command -v php 2>/dev/null || echo php)`,
        `VHOST_DOM=$(echo ${qRoot} | sed -nE 's#.*/home/([^/]+)/public_html.*#\\1#p')`,
        `if [ -n "$VHOST_DOM" ] && [ -f "/usr/local/lsws/conf/vhosts/$VHOST_DOM/vhost.conf" ]; then VPHP=$(grep -oE '/usr/local/lsws/lsphp[0-9]+/bin/(ls)?php' "/usr/local/lsws/conf/vhosts/$VHOST_DOM/vhost.conf" 2>/dev/null | head -1 | sed 's#/bin/lsphp$#/bin/php#'); [ -x "$VPHP" ] && SITE_PHP="$VPHP"; fi`,
        `if [ "$SITE_PHP" = "/usr/bin/php" ] || [ "$SITE_PHP" = "php" ]; then LSPHP_FB=$(ls /usr/local/lsws/lsphp*/bin/php 2>/dev/null | grep -E 'lsphp(7|8[0-4])' | sort -Vr | head -1); [ -z "$LSPHP_FB" ] && LSPHP_FB=$(ls /usr/local/lsws/lsphp*/bin/php 2>/dev/null | sort -Vr | head -1); [ -x "$LSPHP_FB" ] && SITE_PHP="$LSPHP_FB"; fi`,
        `"$SITE_PHP" -r 'echo "PHP_VER=" . PHP_VERSION . "\\n";' 2>/dev/null || true`,
        `WP_VER_VAL=""; for vf in ${qRoot}/web/wp/wp-includes/version.php ${qRoot}/wp/wp-includes/version.php ${qRoot}/wp-includes/version.php; do if [ -f "$vf" ]; then WP_VER_VAL=$(grep -E "^\\$wp_version\\s*=" "$vf" | head -n1 | sed -E "s/.*['\\"]([^'\\"]+)['\\"].*/\\1/"); echo "WP_VER=$WP_VER_VAL"; break; fi; done`,
        `if [ -d ${qRoot}/.git ]; then echo "GIT_DIRTY=$(git -c safe.directory='*' -C ${qRoot} status --porcelain 2>/dev/null | wc -l | tr -d ' ')"; fi`,
        `command -v composer >/dev/null 2>&1 && echo "HAS_COMPOSER=1" || echo "HAS_COMPOSER=0"`,
        `if [ -f ${qRoot}/composer.json ] || [ -f ${qRoot}/../composer.json ]; then echo "HAS_COMPOSER_JSON=1"; echo ${shellQuote(composerPreflightB64)} | base64 -d | "$SITE_PHP" -- ${qRoot} "$WP_VER_VAL" 2>/dev/null || true; else echo "HAS_COMPOSER_JSON=0"; fi`,
      ].join("; ");

      const res = await executor.execute(script, { timeout: 15_000 });
      const kv = new Map<string, string>();
      for (const line of res.stdout.split(/\r?\n/)) {
        const idx = line.indexOf("=");
        if (idx > 0) {
          kv.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
        }
      }

      const unreachableRaw = kv.get("UNREACHABLE_REPOS") ?? "";
      const unreachableRepos = unreachableRaw
        ? unreachableRaw.split(",").map((s) => s.trim()).filter(Boolean)
        : [];
      const diskDriftRaw = kv.get("DISK_DRIFT") ?? "";
      const diskDrifts = diskDriftRaw
        ? diskDriftRaw.split(",").map((s) => s.trim()).filter(Boolean)
        : [];

      return {
        reachable: res.code === 0 || kv.has("DIR_EXISTS"),
        error: res.code !== 0 ? res.stderr?.trim() || undefined : undefined,
        dirExists: kv.get("DIR_EXISTS") === "1",
        dirWritable: kv.get("DIR_WRITABLE") === "1",
        freeBytes: Number(kv.get("FREE_KB") ?? 0) * 1024,
        usedBytes: Number(kv.get("USED_KB") ?? 0) * 1024,
        phpVersion: kv.get("PHP_VER") ?? "",
        wpVersion: kv.get("WP_VER") ?? "",
        gitDirtyCount: kv.has("GIT_DIRTY") ? Number(kv.get("GIT_DIRTY")) : null,
        hasComposer: kv.get("HAS_COMPOSER") === "1",
        hasComposerJson: kv.get("HAS_COMPOSER_JSON") === "1",
        unreachableRepos,
        diskDrifts,
      };
    } catch (err) {
      this.logger.warn(
        `Preflight SSH probe failed for server ${serverId}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return {
        reachable: false,
        error: err instanceof Error ? err.message : String(err),
        dirExists: false,
        dirWritable: false,
        freeBytes: 0,
        usedBytes: 0,
        phpVersion: "",
        wpVersion: "",
        gitDirtyCount: null,
      };
    }
  }

  protected async probeHttpHealth(rawUrl: string): Promise<{
    healthy: boolean;
    summary: string;
    detail?: string;
  }> {
    const trimmed = rawUrl.trim();
    const url = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    timer.unref?.();
    const t0 = Date.now();

    try {
      const res = await fetch(url, {
        method: "GET",
        redirect: "follow",
        signal: controller.signal,
        headers: {
          "User-Agent": "BedrockForge-Preflight/1.0",
          "Cache-Control": "no-cache",
        },
      });
      const body = (await res.text().catch(() => "")).slice(0, 128 * 1024);
      const ms = Date.now() - t0;

      if (res.status >= 500) {
        return {
          healthy: false,
          summary: `${url} returned HTTP ${res.status} (${ms}ms).`,
          detail: "Site is currently returning a server error prior to sync.",
        };
      }
      const fatal = FATAL_MARKERS.find((m) => body.includes(m));
      if (fatal) {
        return {
          healthy: false,
          summary: `${url} contains a WordPress fatal error marker.`,
          detail: fatal,
        };
      }
      return {
        healthy: true,
        summary: `HTTP ${res.status} in ${ms}ms.`,
      };
    } catch (err) {
      return {
        healthy: false,
        summary: `Could not reach ${url}.`,
        detail: err instanceof Error ? err.message : String(err),
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
