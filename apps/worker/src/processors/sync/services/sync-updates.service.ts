import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Job } from "bullmq";
import { createReadStream } from "fs";
import { mkdtemp, rm, writeFile } from "fs/promises";
import { join, resolve } from "path";
import { tmpdir } from "os";
import {
  ExtensionManagement,
  SAFE_EXTENSION_SLUG_RE,
  SyncUpdatesPayloadSchema,
} from "@bedrock-forge/shared";
import { createRemoteExecutor } from "@bedrock-forge/remote-executor";
import { StepTracker } from "../../../services/step-tracker";
import {
  buildWpCliPrefix,
  fixCyberPanelOwnership,
  pushRemoteScript,
  shellQuote,
  WpCliBuilder,
} from "../../../utils/processor-utils";
import {
  checkSiteHealth,
  describeHealth,
  probeRemoteHealthOverSsh,
  shouldRollbackOnHealthDegradation,
  type HybridHealthResult,
} from "../../../utils/site-health";
import { LayoutDetectorService } from "./layout-detector.service";
import { SyncDbService } from "./sync-db.service";

export interface UpdatesEnvRecord {
  id: bigint;
  type: string;
  url: string;
  root_path: string;
  google_drive_folder_id: string | null;
  server: { name: string; ip_address: string };
}

type Executor = Awaited<ReturnType<typeof createRemoteExecutor>>;

interface ProbeExtension {
  slug: string;
  name: string;
  package_name: string | null;
  management: ExtensionManagement;
  version: string | null;
  constraint: string | null;
  locked_version: string | null;
  locked_ref?: string | null;
}

interface ProbeOutput {
  is_bedrock: boolean;
  composer_dir: string | null;
  content_dir: string | null;
  wp_version: string | null;
  composer_lock_hash: string | null;
  core: {
    package_name: string | null;
    management: ExtensionManagement;
    version: string | null;
    constraint: string | null;
    locked_version: string | null;
    locked_ref?: string | null;
  };
  plugins: ProbeExtension[];
  themes: ProbeExtension[];
  repositories: Array<{ type?: string; url?: string } & Record<string, unknown>>;
  monorepo_sources: Record<string, unknown>;
  validation?: {
    composer_json_found: boolean;
    json_valid: boolean;
    json_error: string | null;
    composer_valid: boolean | null;
    errors: string[];
    warnings: string[];
  };
}

export interface SyncUpdatesExecutionResult {
  mode: "lockfile" | "selective";
  includeCore: boolean;
  updatedPackages: string[];
  updatedCustomPlugins: string[];
  updatedCustomThemes: string[];
  rolledBack: boolean;
}

function sanitizeJobToken(rawId: string | number | undefined): string {
  const token = String(rawId ?? Date.now()).replace(/[^A-Za-z0-9_-]/g, "_");
  return token.length > 0 ? token.slice(0, 48) : String(Date.now());
}

function assertSafeSlug(slug: string): void {
  if (!SAFE_EXTENSION_SLUG_RE.test(slug)) {
    throw new Error(`Unsafe extension slug rejected: ${slug}`);
  }
}

function resolveComposerPin(
  constraint: string | null,
  lockedVersion: string | null,
  lockedRef?: string | null,
): string | null {
  if (lockedVersion) {
    if (lockedVersion.startsWith("dev-") && lockedRef) {
      return `${lockedVersion}#${lockedRef}`;
    }
    return lockedVersion;
  }
  return constraint;
}

@Injectable()
export class SyncUpdatesService {
  private readonly logger = new Logger(SyncUpdatesService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly syncDb: SyncDbService,
    private readonly layoutDetector: LayoutDetectorService,
  ) {}

  private resolveScriptsDir(): string {
    return (
      this.config.get<string>("scriptsPath") ??
      resolve(__dirname, "../../../../scripts")
    );
  }

  async executeUpdatesSync(
    job: Job,
    sourceEnv: UpdatesEnvRecord,
    targetEnv: UpdatesEnvRecord,
    sourceExecutor: Executor,
    targetExecutor: Executor,
    tracker: StepTracker,
  ): Promise<SyncUpdatesExecutionResult> {
    const payload = SyncUpdatesPayloadSchema.parse(job.data);
    const jobToken = sanitizeJobToken(job.id ?? payload.jobExecutionId);
    const snapshotDir = `/tmp/bf_updates_snapshot_${jobToken}`;
    const srcCompareScript = `/tmp/bf_upd_cmp_src_${jobToken}.php`;
    const tgtCompareScript = `/tmp/bf_upd_cmp_tgt_${jobToken}.php`;
    const tgtSyncScript = `/tmp/bf_upd_sync_${jobToken}.php`;
    const localWorkDir = await mkdtemp(join(tmpdir(), "forge-updates-"));

    const scriptsDir = this.resolveScriptsDir();
    const compareScriptLocal = join(scriptsDir, "updates-compare.php");
    const syncScriptLocal = join(scriptsDir, "composer-updates-sync.php");

    let composerSnapshotTaken = false;
    const backedUpCustomDirs: Array<{
      kind: "plugins" | "themes";
      slug: string;
      backupArchive: string;
      existedBefore: boolean;
    }> = [];

    try {
      await tracker.updateProgress({
        value: 10,
        step: "Inspecting Bedrock Composer state on source & target",
      });

      const [srcPrefix, tgtPrefix] = await Promise.all([
        buildWpCliPrefix(sourceExecutor, sourceEnv.root_path),
        buildWpCliPrefix(targetExecutor, targetEnv.root_path),
      ]);
      const srcPhpCmd = srcPrefix.lsphpBin
        ? shellQuote(srcPrefix.lsphpBin)
        : "php";
      const tgtPhpCmd = tgtPrefix.lsphpBin
        ? shellQuote(tgtPrefix.lsphpBin)
        : "php";

      await Promise.all([
        pushRemoteScript(sourceExecutor, compareScriptLocal, srcCompareScript),
        pushRemoteScript(targetExecutor, compareScriptLocal, tgtCompareScript),
        pushRemoteScript(targetExecutor, syncScriptLocal, tgtSyncScript),
      ]);

      const [srcProbeRes, tgtProbeRes] = await Promise.all([
        sourceExecutor.execute(
          `${srcPhpCmd} ${shellQuote(srcCompareScript)} --docroot=${shellQuote(sourceEnv.root_path)}`,
          { timeout: 25_000 },
        ),
        targetExecutor.execute(
          `${tgtPhpCmd} ${shellQuote(tgtCompareScript)} --docroot=${shellQuote(targetEnv.root_path)}`,
          { timeout: 25_000 },
        ),
      ]);

      if (srcProbeRes.code !== 0) {
        throw new Error(
          `Source inspection failed (exit ${srcProbeRes.code}): ${srcProbeRes.stderr}`,
        );
      }
      if (tgtProbeRes.code !== 0) {
        throw new Error(
          `Target inspection failed (exit ${tgtProbeRes.code}): ${tgtProbeRes.stderr}`,
        );
      }

      const sourceProbe = JSON.parse(srcProbeRes.stdout) as ProbeOutput;
      const targetProbe = JSON.parse(tgtProbeRes.stdout) as ProbeOutput;

      for (const [role, envType, probe] of [
        ["Source", sourceEnv.type, sourceProbe],
        ["Target", targetEnv.type, targetProbe],
      ] as const) {
        const v = probe.validation;
        if (v?.json_valid === false) {
          throw new Error(
            `${role} environment (${envType}) composer.json contains invalid JSON: ${v.json_error ?? "Syntax error"}`,
          );
        }
        if (v?.composer_valid === false && v.errors.length > 0) {
          throw new Error(
            `${role} environment (${envType}) composer.json failed validation: ${v.errors[0]}`,
          );
        }
      }

      if (!sourceProbe.is_bedrock || !sourceProbe.composer_dir) {
        throw new Error(
          `Source environment (${sourceEnv.type}) does not have composer.json — Bedrock Composer updates require Bedrock layout.`,
        );
      }
      if (!targetProbe.is_bedrock || !targetProbe.composer_dir) {
        throw new Error(
          `Target environment (${targetEnv.type}) does not have composer.json — Bedrock Composer updates require Bedrock layout.`,
        );
      }

      const baselineHealth = await this.probeHybridHealth(
        targetExecutor,
        targetEnv.root_path,
        targetEnv.url,
        tgtPrefix.lsphpBin,
      );
      if (baselineHealth) {
        await tracker.track({
          step: "Pre-update target site health check",
          level: baselineHealth.healthy ? "info" : "warn",
          detail: `[${baselineHealth.source}] ${describeHealth(baselineHealth)}`,
        });
      }

      const mayRunDbUpdate =
        payload.mode === "lockfile" || payload.includeCore === true;
      if (mayRunDbUpdate && !payload.skipSafetyBackup) {
        const creds = await this.syncDb.resolveCredentials(
          targetExecutor,
          targetEnv.root_path,
          tracker,
          "target (pre-updates)",
          targetEnv.id,
        );
        await this.syncDb.createSafetyBackup(
          job,
          targetEnv,
          targetExecutor,
          creds,
          tracker,
        );
      } else if (mayRunDbUpdate && payload.skipSafetyBackup) {
        await tracker.track({
          step: "DB safety backup skipped by administrator",
          level: "warn",
        });
      }

      await tracker.updateProgress({
        value: 30,
        step: "Creating Target Composer & extension rollback snapshot",
      });

      const snapRes = await targetExecutor.execute(
        `${tgtPhpCmd} ${shellQuote(tgtSyncScript)} --docroot=${shellQuote(targetEnv.root_path)} --action=snapshot --snapshot=${shellQuote(snapshotDir)}`,
        { timeout: 30_000 },
      );
      if (snapRes.code !== 0) {
        throw new Error(
          `Failed to snapshot Target composer state: ${snapRes.stderr || snapRes.stdout}`,
        );
      }
      composerSnapshotTaken = true;

      const updatedPackages: string[] = [];
      const updatedCustomPlugins: string[] = [];
      const updatedCustomThemes: string[] = [];

      const customPluginSlugs: string[] = [];
      const customThemeSlugs: string[] = [];
      let composerMutated = false;

      const runRollback = async (
        reason: string,
        skipComposerInstall: boolean,
      ): Promise<void> => {
        await tracker.track({
          step: "Triggering automatic rollback on Target",
          level: "warn",
          detail: skipComposerInstall
            ? `${reason} (Composer failed before package install — skipping composer install rollback)`
            : reason,
        });
        if (composerSnapshotTaken) {
          const restoreFlags = skipComposerInstall ? " --skip-install=1" : "";
          await targetExecutor
            .execute(
              `${tgtPhpCmd} ${shellQuote(tgtSyncScript)} --docroot=${shellQuote(targetEnv.root_path)} --action=restore --snapshot=${shellQuote(snapshotDir)}${restoreFlags}`,
              { timeout: 10 * 60_000 },
            )
            .catch((rbErr: unknown) => {
              this.logger.error(
                `Composer rollback failed: ${rbErr instanceof Error ? rbErr.message : String(rbErr)}`,
              );
            });
        }
        for (const item of backedUpCustomDirs) {
          const targetParent = `${targetProbe.content_dir ?? `${targetEnv.root_path}/web/app`}/${item.kind}`;
          const targetDir = `${targetParent}/${item.slug}`;
          if (item.existedBefore) {
            await targetExecutor
              .execute(
                `rm -rf ${shellQuote(targetDir)} && mkdir -p ${shellQuote(targetDir)} && tar -xzf ${shellQuote(item.backupArchive)} -C ${shellQuote(targetDir)}`,
                { timeout: 60_000 },
              )
              .catch(() => {});
          } else {
            await targetExecutor
              .execute(`rm -rf ${shellQuote(targetDir)}`, { timeout: 30_000 })
              .catch(() => {});
          }
        }
        await fixCyberPanelOwnership(
          targetExecutor,
          targetEnv.root_path,
          tracker,
        ).catch(() => {});
      };

      try {
        await tracker.updateProgress({
          value: 45,
          step:
            payload.mode === "lockfile"
              ? "Promoting Source Composer lockfile"
              : "Applying selective Composer package updates",
        });

        if (payload.mode === "lockfile") {
          const localSrcJson = join(localWorkDir, "src_composer.json");
          const localSrcLock = join(localWorkDir, "src_composer.lock");
          const remoteSrcJson = `/tmp/bf_src_${jobToken}_composer.json`;
          const remoteSrcLock = `/tmp/bf_src_${jobToken}_composer.lock`;

          await sourceExecutor.pullFileToPath(
            `${sourceProbe.composer_dir}/composer.json`,
            localSrcJson,
          );
          await targetExecutor.pushFileFromStream(
            remoteSrcJson,
            createReadStream(localSrcJson),
          );

          let hasSourceLock = false;
          try {
            await sourceExecutor.pullFileToPath(
              `${sourceProbe.composer_dir}/composer.lock`,
              localSrcLock,
            );
            await targetExecutor.pushFileFromStream(
              remoteSrcLock,
              createReadStream(localSrcLock),
            );
            hasSourceLock = true;
          } catch {
            // Source has no composer.lock; apply-lockfile will run composer update
          }

          const lockArgs =
            `${tgtPhpCmd} ${shellQuote(tgtSyncScript)} --docroot=${shellQuote(targetEnv.root_path)} --action=apply-lockfile` +
            ` --source-json=${shellQuote(remoteSrcJson)}` +
            (hasSourceLock ? ` --source-lock=${shellQuote(remoteSrcLock)}` : "");

          const t0 = Date.now();
          const lockRes = await targetExecutor.execute(lockArgs, {
            timeout: 10 * 60_000,
          });
          await tracker.trackCommand(
            "composer apply-lockfile",
            lockArgs,
            lockRes,
            Date.now() - t0,
          );
          if (lockRes.code !== 0) {
            const parsedLockErr = safeJsonParseObject(lockRes.stdout);
            composerMutated = parsedLockErr?.mutated !== false;
            throw new Error(
              `Composer lockfile install failed: ${lockRes.stderr || lockRes.stdout}`,
            );
          }
          composerMutated = true;

          // Any explicitly requested custom extensions alongside lockfile mode
          for (const slug of payload.pluginSlugs ?? []) {
            const p = sourceProbe.plugins.find((x) => x.slug === slug);
            if (p && p.management === "custom") customPluginSlugs.push(slug);
          }
          for (const slug of payload.themeSlugs ?? []) {
            const t = sourceProbe.themes.find((x) => x.slug === slug);
            if (t && t.management === "custom") customThemeSlugs.push(slug);
          }
        } else {
          const packagesManifest: Record<
            string,
            { constraint: string; repository: Record<string, unknown> | null }
          > = {};
          const monorepoSelected: string[] = [];

          if (payload.includeCore) {
            const rawCorePkg =
              sourceProbe.core.package_name ??
              targetProbe.core.package_name ??
              "roots/wordpress";
            const corePkg =
              rawCorePkg === "roots/wordpress-no-content" ||
              rawCorePkg === "roots/wordpress-core-installer"
                ? "roots/wordpress"
                : rawCorePkg;
            const pin = resolveComposerPin(
              sourceProbe.core.constraint,
              sourceProbe.core.locked_version,
              sourceProbe.core.locked_ref,
            );
            if (pin) {
              packagesManifest[corePkg] = {
                constraint: pin,
                repository: findPackageRepo(corePkg, sourceProbe.repositories),
              };
              updatedPackages.push(corePkg);
            }
          }

          for (const slug of payload.pluginSlugs ?? []) {
            assertSafeSlug(slug);
            const srcExt = sourceProbe.plugins.find((p) => p.slug === slug);
            if (!srcExt) {
              throw new Error(
                `Selected plugin "${slug}" was not found on Source (${sourceEnv.type}).`,
              );
            }
            if (srcExt.management === "composer" && srcExt.package_name) {
              const pin = resolveComposerPin(
                srcExt.constraint,
                srcExt.locked_version,
                srcExt.locked_ref,
              );
              if (pin) {
                packagesManifest[srcExt.package_name] = {
                  constraint: pin,
                  repository: findPackageRepo(
                    srcExt.package_name,
                    sourceProbe.repositories,
                  ),
                };
                updatedPackages.push(srcExt.package_name);
              }
            } else if (srcExt.management === "monorepo") {
              monorepoSelected.push(slug);
              updatedPackages.push(`monorepo:${slug}`);
            } else {
              customPluginSlugs.push(slug);
            }
          }

          for (const slug of payload.themeSlugs ?? []) {
            assertSafeSlug(slug);
            const srcExt = sourceProbe.themes.find((t) => t.slug === slug);
            if (!srcExt) {
              throw new Error(
                `Selected theme "${slug}" was not found on Source (${sourceEnv.type}).`,
              );
            }
            if (srcExt.management === "composer" && srcExt.package_name) {
              const pin = resolveComposerPin(
                srcExt.constraint,
                srcExt.locked_version,
                srcExt.locked_ref,
              );
              if (pin) {
                packagesManifest[srcExt.package_name] = {
                  constraint: pin,
                  repository: findPackageRepo(
                    srcExt.package_name,
                    sourceProbe.repositories,
                  ),
                };
                updatedPackages.push(srcExt.package_name);
              }
            } else if (srcExt.management === "monorepo") {
              monorepoSelected.push(slug);
              updatedPackages.push(`monorepo:${slug}`);
            } else {
              customThemeSlugs.push(slug);
            }
          }

          if (
            Object.keys(packagesManifest).length > 0 ||
            monorepoSelected.length > 0
          ) {
            const hasCustomComposerPkg = Object.keys(packagesManifest).some(
              (pkg) =>
                pkg !== "roots/wordpress" &&
                pkg !== "johnpbloch/wordpress-core" &&
                !pkg.startsWith("wpackagist-plugin/") &&
                !pkg.startsWith("wpackagist-theme/"),
            );
            const extraRepositories = hasCustomComposerPkg
              ? sourceProbe.repositories.filter((r) => {
                  const u =
                    typeof r.url === "string" ? r.url.toLowerCase() : "";
                  return Boolean(u) && !u.includes("wpackagist.org");
                })
              : [];
            const manifestBody = JSON.stringify(
              {
                packages: packagesManifest,
                repositories: extraRepositories,
                monorepo_sources:
                  monorepoSelected.length > 0
                    ? {
                        selected_slugs: monorepoSelected,
                        source_extra: sourceProbe.monorepo_sources,
                      }
                    : null,
              },
              null,
              2,
            );
            const remoteManifest = `/tmp/bf_manifest_${jobToken}.json`;
            await targetExecutor.pushFile({
              remotePath: remoteManifest,
              content: Buffer.from(manifestBody, "utf8"),
            });

            const applyArgs = `${tgtPhpCmd} ${shellQuote(tgtSyncScript)} --docroot=${shellQuote(targetEnv.root_path)} --action=apply-selective --manifest=${shellQuote(remoteManifest)}`;
            const t0 = Date.now();
            const applyRes = await targetExecutor.execute(applyArgs, {
              timeout: 10 * 60_000,
            });
            await tracker.trackCommand(
              "composer apply-selective",
              applyArgs,
              applyRes,
              Date.now() - t0,
            );
            if (applyRes.code !== 0) {
              const parsedApplyErr = safeJsonParseObject(applyRes.stdout);
              composerMutated = parsedApplyErr?.mutated !== false;
              throw new Error(
                `Selective Composer update failed: ${applyRes.stderr || applyRes.stdout}`,
              );
            }
            composerMutated = true;
            const parsedApplyOk = safeJsonParseObject(applyRes.stdout);
            if (
              Array.isArray(parsedApplyOk?.bypassed_repositories) &&
              parsedApplyOk.bypassed_repositories.length > 0
            ) {
              await tracker.track({
                step: "Unreachable custom repository temporarily bypassed",
                level: "warn",
                detail: `Bypassed during standard package update: ${parsedApplyOk.bypassed_repositories.map(String).join(", ")}. Migrate custom packages off dead repositories.`,
              });
            }
          }
        }

        // Transfer selected standalone custom / GitHub plugins & themes per-slug
        const sourceContent =
          sourceProbe.content_dir ?? `${sourceEnv.root_path}/web/app`;
        const targetContent =
          targetProbe.content_dir ?? `${targetEnv.root_path}/web/app`;

        for (const slug of customPluginSlugs) {
          assertSafeSlug(slug);
          await this.transferExtensionDirectory(
            "plugins",
            slug,
            `${sourceContent}/plugins/${slug}`,
            `${targetContent}/plugins/${slug}`,
            snapshotDir,
            localWorkDir,
            jobToken,
            sourceExecutor,
            targetExecutor,
            backedUpCustomDirs,
            tracker,
          );
          updatedCustomPlugins.push(slug);
        }

        for (const slug of customThemeSlugs) {
          assertSafeSlug(slug);
          await this.transferExtensionDirectory(
            "themes",
            slug,
            `${sourceContent}/themes/${slug}`,
            `${targetContent}/themes/${slug}`,
            snapshotDir,
            localWorkDir,
            jobToken,
            sourceExecutor,
            targetExecutor,
            backedUpCustomDirs,
            tracker,
          );
          updatedCustomThemes.push(slug);
        }

        await tracker.updateProgress({
          value: 80,
          step: "Running post-update WordPress database & permission tasks",
        });

        const targetLayout = await this.layoutDetector.detectWpLayout(
          targetExecutor,
          targetEnv.root_path,
          tracker,
          "target (post-updates)",
        );

        const wpCli = await WpCliBuilder.create(
          targetExecutor,
          targetLayout.corePath,
        );

        if (mayRunDbUpdate) {
          const dbUpdCmd = wpCli.buildCommand(
            "core update-db --skip-plugins --skip-themes",
          );
          const dbRes = await targetExecutor.execute(dbUpdCmd, {
            timeout: 60_000,
          });
          await tracker.trackCommand(
            "wp core update-db",
            dbUpdCmd,
            dbRes,
            0,
          );
          if (dbRes.code !== 0) {
            throw new Error(
              `wp core update-db failed (exit ${dbRes.code}): ${dbRes.stderr}`,
            );
          }
        }

        await targetExecutor
          .execute(
            wpCli.buildCommand("cache flush --skip-plugins --skip-themes"),
            {
              timeout: 20_000,
            },
          )
          .catch(() => {});

        await fixCyberPanelOwnership(
          targetExecutor,
          targetEnv.root_path,
          tracker,
        ).catch(async (permErr: unknown) => {
          await tracker
            .track({
              step: "Ownership adjustment skipped or partial",
              level: "warn",
              detail:
                permErr instanceof Error ? permErr.message : String(permErr),
            })
            .catch(() => {});
        });

        await tracker.updateProgress({
          value: 92,
          step: "Verifying post-update site health",
        });

        const postHealth = await this.probeHybridHealth(
          targetExecutor,
          targetLayout.corePath || targetEnv.root_path,
          targetEnv.url,
          tgtPrefix.lsphpBin,
        );
        if (postHealth) {
          await tracker.track({
            step: "Post-update target site health check",
            level: postHealth.healthy ? "info" : "error",
            detail: `[${postHealth.source}] ${describeHealth(postHealth)}`,
          });
          const decision = shouldRollbackOnHealthDegradation(
            baselineHealth,
            postHealth,
          );
          if (decision.rollback) {
            throw new Error(
              `Target site health check failed after updates (${decision.reason ?? describeHealth(postHealth)})`,
            );
          }
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        await runRollback(errMsg, !composerMutated);
        throw new Error(
          `${errMsg} — automatically rolled back Target to pre-update Composer snapshot.`,
        );
      }

      return {
        mode: payload.mode,
        includeCore: payload.includeCore ?? false,
        updatedPackages,
        updatedCustomPlugins,
        updatedCustomThemes,
        rolledBack: false,
      };
    } finally {
      await rm(localWorkDir, { recursive: true, force: true }).catch(() => {});
      await sourceExecutor
        .execute(`rm -f ${shellQuote(srcCompareScript)}`, { timeout: 10_000 })
        .catch(() => {});
      await targetExecutor
        .execute(
          `rm -rf ${shellQuote(snapshotDir)} ${shellQuote(tgtCompareScript)} ${shellQuote(tgtSyncScript)} /tmp/bf_manifest_${jobToken}.json /tmp/bf_src_${jobToken}_composer.json /tmp/bf_src_${jobToken}_composer.lock`,
          { timeout: 15_000 },
        )
        .catch(() => {});
    }
  }

  private async transferExtensionDirectory(
    kind: "plugins" | "themes",
    slug: string,
    sourceDir: string,
    targetDir: string,
    snapshotDir: string,
    localWorkDir: string,
    jobToken: string,
    sourceExecutor: Executor,
    targetExecutor: Executor,
    backedUp: Array<{
      kind: "plugins" | "themes";
      slug: string;
      backupArchive: string;
      existedBefore: boolean;
    }>,
    tracker: StepTracker,
  ): Promise<void> {
    const checkSrc = await sourceExecutor.execute(
      `test -d ${shellQuote(sourceDir)} && echo ok || echo missing`,
      { timeout: 10_000 },
    );
    if (checkSrc.stdout.trim() !== "ok") {
      throw new Error(`Source ${kind} directory not found: ${sourceDir}`);
    }

    const existsTgt = await targetExecutor.execute(
      `test -d ${shellQuote(targetDir)} && echo exists || echo missing`,
      { timeout: 10_000 },
    );
    const existedBefore = existsTgt.stdout.trim() === "exists";
    const backupArchive = `${snapshotDir}/${kind}_${slug}.tar.gz`;
    if (existedBefore) {
      await targetExecutor.execute(
        `tar -czf ${shellQuote(backupArchive)} -C ${shellQuote(targetDir)} .`,
        { timeout: 60_000 },
      );
    }
    backedUp.push({ kind, slug, backupArchive, existedBefore });

    const remoteTar = `/tmp/bf_ext_${kind}_${slug}_${jobToken}.tar.gz`;
    const localTar = join(localWorkDir, `${kind}_${slug}.tar.gz`);
    await tracker.track({
      step: `Transferring custom ${kind.slice(0, -1)}: ${slug}`,
      level: "info",
      detail: `${sourceDir} → ${targetDir}`,
    });

    const tarSrcRes = await sourceExecutor.execute(
      `tar -czf ${shellQuote(remoteTar)} -C ${shellQuote(sourceDir)} .`,
      { timeout: 120_000 },
    );
    if (tarSrcRes.code > 1) {
      throw new Error(
        `Failed to archive ${slug} on Source: ${tarSrcRes.stderr}`,
      );
    }

    await sourceExecutor.pullFileToPath(remoteTar, localTar);
    await sourceExecutor
      .execute(`rm -f ${shellQuote(remoteTar)}`, { timeout: 10_000 })
      .catch(() => {});

    await targetExecutor.pushFileFromStream(
      remoteTar,
      createReadStream(localTar),
    );
    await writeFile(localTar, "").catch(() => {});

    const extractRes = await targetExecutor.execute(
      `rm -rf ${shellQuote(targetDir)} && mkdir -p ${shellQuote(targetDir)} && tar -xzf ${shellQuote(remoteTar)} -C ${shellQuote(targetDir)} --no-same-owner --no-same-permissions && rm -f ${shellQuote(remoteTar)}`,
      { timeout: 120_000 },
    );
    if (extractRes.code > 1) {
      throw new Error(
        `Failed to extract ${slug} on Target: ${extractRes.stderr}`,
      );
    }
  }

  private async probeHybridHealth(
    executor: Executor,
    rootPath: string,
    url: string | null | undefined,
    phpBin?: string | null,
  ): Promise<HybridHealthResult | null> {
    if (!url) return null;
    try {
      const external = await checkSiteHealth(url);
      if (external.failureKind === "network") {
        return await probeRemoteHealthOverSsh(executor, rootPath, url, phpBin);
      }
      if (!external.healthy && external.failureKind !== "invalid_url") {
        const sshProbe = await probeRemoteHealthOverSsh(
          executor,
          rootPath,
          url,
          phpBin,
        );
        if (sshProbe.failureKind === "bootstrap_fatal") {
          return sshProbe;
        }
      }
      return { ...external, source: "external" };
    } catch {
      return null;
    }
  }
}

function findPackageRepo(
  packageName: string,
  repositories: Array<Record<string, unknown>>,
): Record<string, unknown> | null {
  if (
    packageName === "roots/wordpress" ||
    packageName.startsWith("wpackagist-plugin/") ||
    packageName.startsWith("wpackagist-theme/")
  ) {
    return null;
  }
  const slugPart = packageName.split("/")[1] ?? "";
  for (const repo of repositories) {
    const url = typeof repo.url === "string" ? repo.url.toLowerCase() : "";
    if (!url || url.includes("wpackagist.org")) continue;
    if (
      url.includes(packageName.toLowerCase()) ||
      (slugPart && url.includes(slugPart.toLowerCase()))
    ) {
      return repo;
    }
  }
  return null;
}

function safeJsonParseObject(raw: string | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    const lastLine = trimmed.split(/\r?\n/).reverse().find((l) => l.trim().startsWith("{"));
    if (!lastLine) return null;
    try {
      const parsed = JSON.parse(lastLine) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
}
