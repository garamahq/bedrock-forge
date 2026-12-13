import { Processor, WorkerHost, InjectQueue } from "@nestjs/bullmq";
import { Logger, Optional } from "@nestjs/common";
import { DelayedError, Job, Queue } from "bullmq";
import { join, dirname } from "path";
import { PrismaService } from "../../prisma/prisma.service";
import { SshKeyService } from "../../services/ssh-key.service";
import { StepTracker } from "../../services/step-tracker";
import { createRemoteExecutor } from "@bedrock-forge/remote-executor";
import {
  QUEUES,
  JOB_TYPES,
  PluginInfoSchema,
  PluginScanOutputSchema,
  type PluginInfo,
  type PluginScanOutput,
  PluginManagePayload,
} from "@bedrock-forge/shared";
import { ConfigService } from "@nestjs/config";
import {
  buildWpCliPrefix,
  resolveWpCorePath,
  resolveSitePhpBinary,
  fixCyberPanelOwnership,
  didComposerMutatePackages,
  shellQuote,
  pushRemoteScript,
  WpCliBuilder,
} from "../../utils/processor-utils";
import { runPreflightSafetyBackup } from "../../utils/preflight-backup";
import { acquireEnvLockOrDefer, type EnvLockHandle } from "../../utils/env-lock";
import {
  checkSiteHealth,
  probeRemoteHealthOverSsh,
  probeWpBootstrap,
  shouldRollbackOnHealthDegradation,
  describeHealth,
  type SiteHealthResult,
  type HybridHealthResult,
} from "../../utils/site-health";

const HEALTH_RETRY_DELAY_MS = 5_000;

function parsePluginScanOutput(value: unknown): PluginScanOutput {
  const output = PluginScanOutputSchema.safeParse(value);
  if (output.success) return output.data;

  const legacyPlugins = PluginInfoSchema.array().safeParse(value);
  if (legacyPlugins.success) {
    return { is_bedrock: false, plugins: legacyPlugins.data };
  }
  throw new Error("Plugin scan returned an invalid response");
}

function normalizeGithubRepoUrl(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  const ssh = trimmed.match(/^git@github\.com:([^/]+)\/(.+?)(?:\.git)?$/i);
  if (ssh) return `${ssh[1].toLowerCase()}/${ssh[2].toLowerCase()}`;
  const https = trimmed.match(
    /^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/(.+?)(?:\.git)?\/?$/i,
  );
  if (https) return `${https[1].toLowerCase()}/${https[2].toLowerCase()}`;
  return trimmed.replace(/\.git$/i, "").toLowerCase();
}

function parseVersion(value: string | null | undefined): number[] | null {
  if (!value) return null;
  const match = value.trim().match(/^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/i);
  if (!match) return null;
  return [Number(match[1] ?? 0), Number(match[2] ?? 0), Number(match[3] ?? 0)];
}

function compareVersions(
  a: string | null | undefined,
  b: string | null | undefined,
): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return 0;
  for (let i = 0; i < 3; i++) {
    if (left[i] > right[i]) return 1;
    if (left[i] < right[i]) return -1;
  }
  return 0;
}

function caretConstraintFor(version: string): string | null {
  const parsed = parseVersion(version);
  if (!parsed) return null;
  return `^${parsed[0]}.${parsed[1]}`;
}

function constraintAllowsVersion(
  constraint: string | null | undefined,
  version: string | null | undefined,
): boolean {
  const parsed = parseVersion(version);
  if (!constraint || !parsed) return false;
  const normalized = constraint.trim();
  const exact = parseVersion(normalized);

  if (/^\^/.test(normalized)) {
    const base = parseVersion(normalized.slice(1));
    if (!base) return false;
    if (base[0] === 0) {
      return parsed[0] === base[0] && parsed[1] === base[1];
    }
    return (
      parsed[0] === base[0] &&
      compareVersions(version, normalized.slice(1)) >= 0
    );
  }

  if (/^~/.test(normalized)) {
    const base = parseVersion(normalized.slice(1));
    if (!base) return false;
    return parsed[0] === base[0] && parsed[1] === base[1];
  }

  if (exact) {
    return compareVersions(version, normalized) === 0;
  }

  return false;
}

// concurrency=2: plugin scans are SSH+PHP — moderate I/O, two at a time is safe.
@Processor(QUEUES.PLUGIN_SCANS, { concurrency: 2, lockDuration: 15 * 60_000 })
export class PluginScanProcessor extends WorkerHost {
  private readonly logger = new Logger(PluginScanProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly sshKey: SshKeyService,
    @Optional()
    @InjectQueue(QUEUES.BACKUPS)
    private readonly backupsQueue?: Queue,
    @Optional()
    @InjectQueue(QUEUES.PLUGIN_SCANS)
    private readonly pluginScansQueue?: Queue,
    @Optional()
    @InjectQueue(QUEUES.NOTIFICATIONS)
    private readonly notificationsQueue?: Queue,
  ) {
    super();
  }

  async process(job: Job) {
    if (job.name === JOB_TYPES.PLUGIN_MANAGE) {
      return this.processManage(job);
    }
    return this.processScan(job);
  }

  protected checkHealth(url: string): Promise<SiteHealthResult> {
    return checkSiteHealth(url);
  }

  protected sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async checkHealthWithRetry(url: string): Promise<SiteHealthResult> {
    const first = await this.checkHealth(url);
    if (first.healthy) return first;
    await this.sleep(HEALTH_RETRY_DELAY_MS);
    return this.checkHealth(url);
  }

  private async recordPostRollbackHealth(
    executor: ReturnType<typeof createRemoteExecutor>,
    wpPath: string,
    wpCli: WpCliBuilder,
    url: string | null | undefined,
    tracker: StepTracker,
  ): Promise<void> {
    const afterRollbackBootstrap = await probeWpBootstrap(
      executor,
      wpPath,
      30_000,
      wpCli,
    );
    const afterRollbackHttp = url ? await this.checkHealthWithRetry(url) : null;
    await tracker.track({
      step: "Post-rollback site health check",
      level:
        afterRollbackBootstrap.healthy &&
        (afterRollbackHttp ? afterRollbackHttp.healthy : true)
          ? "info"
          : "error",
      detail: [
        `WP bootstrap: ${afterRollbackBootstrap.healthy ? "OK" : (afterRollbackBootstrap.reason ?? "failed")}`,
        afterRollbackHttp ? describeHealth(afterRollbackHttp) : null,
      ]
        .filter(Boolean)
        .join(" | "),
    });
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Plugin scan (existing logic, updated to parse new PHP output format)
  // ─────────────────────────────────────────────────────────────────────────

  private async processScan(job: Job) {
    const { environmentId, jobExecutionId } = job.data as {
      environmentId: number;
      jobExecutionId: number;
    };

    const tracker = await StepTracker.start(
      this.prisma,
      jobExecutionId,
      this.logger,
      job,
    );

    try {
      await tracker.track({
        step: "Plugin scan started",
        level: "info",
        detail: `env=${environmentId}`,
      });

      const env = await this.prisma.environment.findUniqueOrThrow({
        where: { id: BigInt(environmentId) },
        include: { server: true },
      });

      const server = env.server;
      await tracker.track({
        step: "Connecting to server",
        level: "info",
        detail: server.ip_address,
      });
      const executor = createRemoteExecutor(
        await this.sshKey.getSshConfig(server),
      );

      await job.updateProgress(10);

      const scriptsPath = this.config.get<string>("scriptsPath")!;
      const remoteScript = `/tmp/plugin_scan_${job.id}.php`;
      await tracker.track({
        step: "Uploading plugin-scan script",
        level: "info",
        detail: `${join(scriptsPath, "plugin-scan.php")} → ${remoteScript}`,
      });
      await pushRemoteScript(
        executor,
        join(scriptsPath, "plugin-scan.php"),
        remoteScript,
      );

      await job.updateProgress(30);

      // Detect layout and WP path to resolve correct php binary version
      const wpPath = await resolveWpCorePath(executor, env.root_path);

      const { lsphpBin } = await buildWpCliPrefix(executor, wpPath);
      const phpCmd = lsphpBin ? lsphpBin : "php";

      await tracker.track({
        step: "Executing plugin scan",
        level: "info",
        detail: `docroot=${env.root_path} php=${phpCmd}`,
      });
      const scanStart = Date.now();
      const result = await executor.execute(
        `${phpCmd} ${shellQuote(remoteScript)} --docroot=${shellQuote(env.root_path)}`,
        { timeout: 5 * 60 * 1000 },
      );
      await tracker.trackCommand(
        "plugin-scan.php",
        `${phpCmd} ${shellQuote(remoteScript)} --docroot=${shellQuote(env.root_path)}`,
        result,
        Date.now() - scanStart,
      );

      if (result.code !== 0) {
        throw new Error(
          `plugin-scan.php failed (exit ${result.code}): ${result.stderr}`,
        );
      }

      await tracker.track({ step: "Parsing plugin results", level: "info" });
      // Handle both legacy array output and new { is_bedrock, plugins } format
      const scanOutput = parsePluginScanOutput(
        JSON.parse(result.stdout) as unknown,
      );
      const plugins = scanOutput.plugins;

      await job.updateProgress(80);

      await this.prisma.pluginScan.create({
        data: {
          environment_id: env.id,
          plugins: scanOutput as never,
          scanned_at: new Date(),
        },
      });

      await this.reconcileCustomPluginCatalog(env.id, plugins);

      await tracker.track({
        step: "Storing scan results",
        level: "info",
        detail: `${plugins.length} plugins found`,
      });
      await executor.execute(`rm -f ${shellQuote(remoteScript)}`);
      await job.updateProgress(100);

      await tracker.track({
        step: "Plugin scan complete",
        level: "info",
        detail: `${plugins.length} plugins`,
      });

      await tracker.complete();
      if (this.notificationsQueue) {
        await this.notificationsQueue
          .add(
            JOB_TYPES.NOTIFICATION_SEND,
            {
              eventType: "plugin-scan.completed",
              payload: {
                environmentId,
                projectId: Number(env.project_id),
                pluginCount: plugins.length,
              },
            },
            { attempts: 3, removeOnComplete: 100, removeOnFail: 100 },
          )
          .catch((err) => {
            this.logger.warn(
              `Failed to enqueue plugin-scan.completed notification: ${err instanceof Error ? err.message : String(err)}`,
            );
          });
      }

      this.logger.log(
        `[${job.id}] Plugin scan complete. ${plugins.length} plugins found.`,
      );
    } catch (err: unknown) {
      this.logger.error(
        `Plugin scan job ${job.id} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      await tracker.fail(err, "Plugin scan");
      throw err;
    }
  }

  private async reconcileCustomPluginCatalog(
    environmentId: bigint,
    plugins: PluginInfo[],
  ) {
    const catalog = await this.prisma.customPlugin.findMany({
      where: { type: "plugin" },
      select: { id: true, slug: true, repo_url: true },
    });
    if (catalog.length === 0) return;

    const catalogBySlug = new Map(
      catalog.map((plugin) => [plugin.slug, plugin]),
    );
    const detectedCatalogIds = new Set<bigint>();
    for (const plugin of plugins) {
      if (plugin.is_mu_plugin) continue;
      if (!plugin.managed_by_monorepo) continue;
      const catalogPlugin = catalogBySlug.get(plugin.slug);
      if (!catalogPlugin) continue;

      const scannedRepo = normalizeGithubRepoUrl(plugin.monorepo_repo_url);
      const catalogRepo = normalizeGithubRepoUrl(catalogPlugin.repo_url);
      if (scannedRepo && catalogRepo && scannedRepo !== catalogRepo) continue;

      detectedCatalogIds.add(catalogPlugin.id);
      await this.prisma.environmentCustomPlugin.upsert({
        where: {
          environment_id_custom_plugin_id: {
            environment_id: environmentId,
            custom_plugin_id: catalogPlugin.id,
          },
        },
        update: {
          installed_version: plugin.version || null,
        },
        create: {
          environment_id: environmentId,
          custom_plugin_id: catalogPlugin.id,
          installed_version: plugin.version || null,
        },
      });
    }

    const staleCatalogIds = catalog
      .map((plugin) => plugin.id)
      .filter((id) => !detectedCatalogIds.has(id));
    if (staleCatalogIds.length > 0) {
      await this.prisma.environmentCustomPlugin.deleteMany({
        where: {
          environment_id: environmentId,
          custom_plugin_id: { in: staleCatalogIds },
        },
      });
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Plugin manage (add / remove / update / update-all via composer)
  // ─────────────────────────────────────────────────────────────────────────

  private async processManage(job: Job) {
    const payload = job.data as PluginManagePayload & {
      workflow?: "composer" | "manual";
    };
    const {
      environmentId,
      jobExecutionId,
      action,
      slug,
      version,
      skipSafetyBackup,
    } = payload;

    const tracker = await StepTracker.start(
      this.prisma,
      jobExecutionId,
      this.logger,
      job,
    );

    let envLock: EnvLockHandle | null = null;
    try {
      const env = await this.prisma.environment.findUniqueOrThrow({
        where: { id: BigInt(environmentId) },
        include: { server: true },
      });

      // PRE-FLIGHT BACKUP LOGIC
      if (action !== "read" && !skipSafetyBackup) {
        if (!env.google_drive_folder_id) {
          throw new Error(
            'Google Drive not configured for this environment. Cannot perform safety backup. Please configure Google Drive or check "Skip safety backup".',
          );
        }

        await tracker.track({
          step: "Queueing pre-flight backup",
          level: "info",
        });

        const transientQueue = this.backupsQueue
          ? null
          : new Queue(QUEUES.BACKUPS, {
              connection: { url: this.config.get<string>("redis.url")! },
            });
        const queueToUse = this.backupsQueue ?? transientQueue!;
        try {
          await runPreflightSafetyBackup({
            prisma: this.prisma,
            backupQueue: queueToUse,
            environmentId,
            tracker,
            logger: this.logger,
          });
        } finally {
          if (transientQueue) {
            await transientQueue.close().catch(() => undefined);
          }
        }

        await tracker.track({
          step: "Pre-flight backup completed successfully",
          level: "info",
        });
        await job.updateProgress(5);
      }

      if (action !== "read") {
        envLock = await acquireEnvLockOrDefer({
          queue: this.pluginScansQueue ?? this.backupsQueue,
          job,
          environmentId,
          logger: this.logger,
        });
      }

      await tracker.track({
        step: "Connecting to server",
        level: "info",
        detail: env.server.ip_address,
      });

      const executor = createRemoteExecutor(
        await this.sshKey.getSshConfig(env.server),
      );

      await job.updateProgress(10);

      const wpPath = await resolveWpCorePath(executor, env.root_path);
      const isBedrockLayout = wpPath !== env.root_path.replace(/\/+$/, "");

      await tracker.track({
        step: "Detected WP layout",
        level: "info",
        detail: `${isBedrockLayout ? "Bedrock" : "Standard"} at ${wpPath}`,
      });

      const wpCli = await WpCliBuilder.create(executor, wpPath);
      const buildWpCmd = (args: string): string => wpCli.buildCommand(args);

      let baselineHealth: HybridHealthResult | null = null;
      let baselineBootstrap: HybridHealthResult | null = null;
      if (action !== "read") {
        if (env.url) {
          const rawBaseline = await this.checkHealth(env.url);
          baselineHealth = { ...rawBaseline, source: "external" };
          if (!baselineHealth.healthy && baselineHealth.failureKind === "network") {
            baselineHealth = await probeRemoteHealthOverSsh(
              executor,
              env.root_path,
              env.url,
              wpCli.lsphpBin,
            );
          }
          await tracker.track({
            step: "Pre-action site health check",
            level: baselineHealth.healthy ? "info" : "warn",
            detail: describeHealth(baselineHealth),
          });
        }

        baselineBootstrap = await probeWpBootstrap(executor, wpPath, 30_000, wpCli);
        await tracker.track({
          step: "Pre-action WP bootstrap check",
          level: baselineBootstrap.healthy ? "info" : "warn",
          detail: baselineBootstrap.healthy
            ? "WP_BOOTSTRAP_OK"
            : (baselineBootstrap.reason ?? "WP bootstrap unhealthy before action"),
        });
      }

      // Fetch the latest scan to check plugin attributes (like managed_by_composer)
      const latestScan = await this.prisma.pluginScan.findFirst({
        where: { environment_id: BigInt(environmentId) },
        orderBy: { scanned_at: "desc" },
      });
      let isComposerManaged = false;
      let isPublicDomain = false;
      let matchedPlugin: PluginInfo | undefined;
      if (latestScan && latestScan.plugins) {
        const storedOutput = parsePluginScanOutput(latestScan.plugins);
        matchedPlugin = storedOutput.plugins.find((plugin) => plugin.slug === slug);
        if (matchedPlugin) {
          if (matchedPlugin.managed_by_composer) {
            isComposerManaged = true;
          }
          if (
            matchedPlugin.latest_version !== null &&
            matchedPlugin.latest_version !== undefined
          ) {
            isPublicDomain = true;
          }
        }
      }

      let useComposer = false;
      if (
        action === "update-all" ||
        action === "change-constraint" ||
        action === "read"
      ) {
        useComposer = true;
      } else if (action === "update") {
        useComposer = isBedrockLayout && isComposerManaged;
      } else if (action === "remove") {
        useComposer = true;
      } else if (action === "add") {
        useComposer =
          isBedrockLayout &&
          (!payload.workflow || payload.workflow === "composer");
      } else if (action === "delete") {
        useComposer = isBedrockLayout && isComposerManaged;
      } else if (action === "migrate-to-composer") {
        useComposer = true;
      }

      let manageResult!: { code: number; stdout: string; stderr: string };
      const manageStart = Date.now();
      const safeJobId = String(job.id ?? "job").replace(/[^A-Za-z0-9_-]/g, "_");
      const remoteScript = `/tmp/composer_mgr_${safeJobId}.php`;
      const snapshotDir =
        useComposer && action !== "read"
          ? `/tmp/bf_composer_snapshot_${safeJobId}`
          : null;
      let cleanupRemoteComposer: (() => Promise<void>) | null = null;
      let rollbackComposer:
        | ((reason: string, skipComposerInstall?: boolean) => Promise<void>)
        | null = null;

      try {
        if (useComposer) {
          const scriptsPath = this.config.get<string>("scriptsPath")!;
          const composerPhpBin =
            action === "read"
              ? (wpCli.lsphpBin ?? "php")
              : await resolveSitePhpBinary(executor, env.root_path, [
                  "json",
                  "curl",
                  "zip",
                ]);
          const composerPhpCmd = shellQuote(composerPhpBin);

          cleanupRemoteComposer = () =>
            executor
              .execute(
                snapshotDir
                  ? `rm -rf ${shellQuote(snapshotDir)} && rm -f ${shellQuote(remoteScript)}`
                  : `rm -f ${shellQuote(remoteScript)}`,
              )
              .then(() => undefined)
              .catch(() => undefined);

          await tracker.track({
            step: "Uploading composer-manager script",
            level: "info",
          });
          await pushRemoteScript(
            executor,
            join(scriptsPath, "composer-manager.php"),
            remoteScript,
          );

          const runManager = (args: string, timeoutMs: number) =>
            executor.execute(
              `${composerPhpCmd} ${shellQuote(remoteScript)} ${args} --docroot=${shellQuote(env.root_path)}`,
              { timeout: timeoutMs },
            );

          if (snapshotDir) {
            const snapshotResult = await runManager(
              `--action=snapshot --snapshot=${shellQuote(snapshotDir)}`,
              60_000,
            );
            if (snapshotResult.code !== 0) {
              throw new Error(
                `Could not snapshot composer state before plugin ${action}: ${snapshotResult.stderr?.trim() || snapshotResult.stdout.trim()}`,
              );
            }
            await tracker.track({
              step: "Composer state snapshot taken (rollback point)",
              level: "info",
              detail: snapshotDir,
            });

            rollbackComposer = async (
              reason: string,
              skipComposerInstall = false,
            ): Promise<void> => {
              await tracker.track({
                step: `Rolling back plugin ${action}`,
                level: "warn",
                detail: skipComposerInstall
                  ? `${reason} (Composer failed before mutating packages — skipping composer install)`
                  : reason,
              });
              const skipFlag = skipComposerInstall ? " --skip-install=1" : "";
              const restore = await runManager(
                `--action=restore --snapshot=${shellQuote(snapshotDir)}${skipFlag}`,
                10 * 60 * 1000,
              );
              await fixCyberPanelOwnership(executor, env.root_path, tracker, {
                preserveExecutable: true,
                preservePrivateFiles: true,
              }).catch(() => undefined);
              await tracker.track({
                step:
                  restore.code === 0
                    ? "Rollback completed — previous plugin versions restored"
                    : "Rollback FAILED — manual intervention required",
                level: restore.code === 0 ? "info" : "error",
                detail:
                  restore.code === 0
                    ? snapshotDir
                    : restore.stderr?.trim() || restore.stdout.trim(),
              });
            };
          }

          await job.updateProgress(20);

          if (action === "migrate-to-composer") {
            if (!isBedrockLayout) {
              throw new Error(
                "Migration to Composer is only supported in Bedrock environments.",
              );
            }
            if (!slug) {
              throw new Error("Plugin slug is required for migration.");
            }
            if (!isPublicDomain) {
              throw new Error(
                `Plugin ${slug} is not available in the public WordPress repository and cannot be migrated to Composer.`,
              );
            }

            await tracker.track({
              step: "Renaming manual plugin directory for backup",
              level: "info",
              detail: slug,
            });

            const pluginsBaseDir = `${dirname(wpPath)}/app/plugins`;
            const backupDirCmd = `mv ${shellQuote(`${pluginsBaseDir}/${slug}`)} ${shellQuote(`${pluginsBaseDir}/${slug}_backup`)}`;
            await executor.execute(backupDirCmd);

            const composerCmd = `${composerPhpCmd} ${shellQuote(remoteScript)} --docroot=${shellQuote(env.root_path)} --action=add --package=${shellQuote("wpackagist-plugin/" + slug)}`;
            await tracker.track({
              step: "Requiring package via composer",
              level: "info",
              detail: `wpackagist-plugin/${slug}`,
            });

            manageResult = await executor.execute(composerCmd, {
              timeout: 10 * 60 * 1000,
            });
            await tracker.trackCommand(
              `composer add wpackagist-plugin/${slug}`,
              composerCmd,
              manageResult,
              Date.now() - manageStart,
            );

            if (manageResult.code === 0) {
              await tracker.track({
                step: "Cleaning up manual backup",
                level: "info",
              });
              await executor.execute(
                `rm -rf ${shellQuote(`${pluginsBaseDir}/${slug}_backup`)}`,
              );
            } else {
              await tracker.track({
                step: "Composer failed. Restoring manual plugin backup",
                level: "warn",
                detail: manageResult.stderr,
              });
              if (rollbackComposer) {
                const mutated = didComposerMutatePackages(
                  `${manageResult.stdout}\n${manageResult.stderr}`,
                );
                await rollbackComposer("composer migration failed", !mutated);
              }
              await executor.execute(
                `mv ${shellQuote(`${pluginsBaseDir}/${slug}_backup`)} ${shellQuote(`${pluginsBaseDir}/${slug}`)}`,
              );
              throw new Error(
                `composer migration failed: ${manageResult.stderr}`,
              );
            }
          } else {
            const pkgArg = slug
              ? ` --package=${shellQuote(`wpackagist-plugin/${slug}`)}`
              : "";
            const versionArg = version
              ? ` --version=${shellQuote(version)}`
              : "";
            let composerAction = action === "delete" ? "remove" : action;
            let nextConstraint = payload.constraint;
            if (
              action === "update" &&
              slug &&
              matchedPlugin?.latest_version &&
              matchedPlugin?.version &&
              compareVersions(
                matchedPlugin.latest_version,
                matchedPlugin.version,
              ) > 0 &&
              !constraintAllowsVersion(
                matchedPlugin.composer_constraint,
                matchedPlugin.latest_version,
              )
            ) {
              nextConstraint =
                caretConstraintFor(matchedPlugin.latest_version) ?? undefined;
              if (nextConstraint) {
                composerAction = "change-constraint";
                await tracker.track({
                  step: "Widening composer constraint",
                  level: "info",
                  detail: `${slug}: ${matchedPlugin.composer_constraint ?? "(none)"} → ${nextConstraint}`,
                });
              }
            }
            const constraintArg = nextConstraint
              ? ` --constraint=${shellQuote(nextConstraint)}`
              : "";
            const cmd =
              `${composerPhpCmd} ${shellQuote(remoteScript)} --docroot=${shellQuote(env.root_path)}` +
              ` --action=${shellQuote(composerAction)}${pkgArg}${versionArg}${constraintArg}`;

            await tracker.track({
              step: `Running composer ${composerAction}`,
              level: "info",
              detail: slug ?? "all packages",
            });

            manageResult = await executor.execute(cmd, {
              timeout: 10 * 60 * 1000,
            });
            await tracker.trackCommand(
              `composer ${composerAction}`,
              cmd,
              manageResult,
              Date.now() - manageStart,
            );
          }
        } else {
          // WP-CLI Action
          let cliArgs = "";
          if (action === "add") {
            if (!slug) throw new Error("Plugin slug is required to install.");
            const wpVer = version ? ` --version=${shellQuote(version)}` : "";
            cliArgs = `plugin install ${shellQuote(slug)}${wpVer}`;
          } else if (action === "update") {
            if (!slug) throw new Error("Plugin slug is required to update.");
            cliArgs = `plugin update ${shellQuote(slug)}`;
          } else if (action === "delete") {
            if (!slug) throw new Error("Plugin slug is required to delete.");
            cliArgs = `plugin delete ${shellQuote(slug)}`;
          } else if (action === "activate") {
            if (!slug) throw new Error("Plugin slug is required to activate.");
            cliArgs = `plugin activate ${shellQuote(slug)}`;
          } else if (action === "deactivate") {
            if (!slug) throw new Error("Plugin slug is required to deactivate.");
            cliArgs = `plugin deactivate ${shellQuote(slug)}`;
          } else {
            throw new Error(`Unsupported WP-CLI action: ${action}`);
          }

          const cmd = buildWpCmd(
            `${cliArgs} --skip-plugins --path=${shellQuote(wpPath)}`,
          );

          await tracker.track({
            step: `Running wp-cli ${action}`,
            level: "info",
            detail: slug,
          });

          manageResult = await executor.execute(cmd, { timeout: 2 * 60 * 1000 });
          await tracker.trackCommand(
            `wp-cli ${action}`,
            cmd,
            manageResult,
            Date.now() - manageStart,
          );
        }

        if (manageResult.code !== 0) {
          if (useComposer && rollbackComposer) {
            const mutated = didComposerMutatePackages(
              `${manageResult.stdout}\n${manageResult.stderr}`,
            );
            await rollbackComposer(
              `composer ${action} failed (exit ${manageResult.code})`,
              !mutated,
            );
          }
          throw new Error(
            `Action ${action} failed (exit ${manageResult.code}): ${manageResult.stderr?.trim() || manageResult.stdout.trim() || "unknown error"}`,
          );
        }

        if (useComposer && action !== "read") {
          await fixCyberPanelOwnership(executor, env.root_path, tracker, {
            preserveExecutable: true,
            preservePrivateFiles: true,
          }).catch(() => undefined);
        }

        if (
          action === "update" &&
          slug &&
          matchedPlugin?.latest_version &&
          compareVersions(matchedPlugin.latest_version, matchedPlugin.version) > 0
        ) {
          const verifyCmd = buildWpCmd(
            `plugin get ${shellQuote(slug)} --field=version --skip-plugins --path=${shellQuote(wpPath)}`,
          );
          const verifyStart = Date.now();
          const verifyResult = await executor.execute(verifyCmd, {
            timeout: 60_000,
          });
          await tracker.trackCommand(
            `wp-cli verify ${slug} version`,
            verifyCmd,
            verifyResult,
            Date.now() - verifyStart,
          );
          if (verifyResult.code !== 0) {
            throw new Error(
              `Could not verify ${slug} after update: ${verifyResult.stderr || verifyResult.stdout}`,
            );
          }

          const installedVersion = verifyResult.stdout.trim();
          if (
            installedVersion &&
            compareVersions(installedVersion, matchedPlugin.latest_version) < 0
          ) {
            throw new Error(
              `${useComposer ? "Composer" : "WP-CLI"} finished without updating ${slug}. Installed ${installedVersion}, latest ${matchedPlugin.latest_version}. Check ${useComposer ? "composer constraints and lockfile output" : "the wp-cli output and WordPress.org availability"}.`,
            );
          }
        }

        if (action !== "read") {
          const postBootstrap = await probeWpBootstrap(
            executor,
            wpPath,
            30_000,
            wpCli,
          );
          await tracker.track({
            step: "Post-action WP bootstrap check",
            level: postBootstrap.healthy ? "info" : "error",
            detail: postBootstrap.healthy
              ? "WP_BOOTSTRAP_OK"
              : (postBootstrap.reason ?? "WP bootstrap check failed"),
          });

          let postHealth: HybridHealthResult | null = null;
          if (env.url) {
            const rawPost = await this.checkHealthWithRetry(env.url);
            postHealth = { ...rawPost, source: "external" };
            if (
              !postHealth.healthy &&
              postHealth.failureKind === "network" &&
              baselineHealth?.source === "ssh_loopback"
            ) {
              postHealth = await probeRemoteHealthOverSsh(
                executor,
                env.root_path,
                env.url,
                wpCli.lsphpBin,
              );
            }
            await tracker.track({
              step: "Post-action site health check",
              level: postHealth.healthy ? "info" : "error",
              detail: describeHealth(postHealth),
            });
          }

          const bootstrapDegraded =
            baselineBootstrap !== null &&
            baselineBootstrap.healthy &&
            !postBootstrap.healthy &&
            postBootstrap.failureKind === "bootstrap_fatal";

          const baselineAlreadyAutoloadFatal =
            baselineHealth !== null &&
            !baselineHealth.healthy &&
            baselineHealth.failureKind === "bootstrap_fatal";

          const httpDecision =
            baselineAlreadyAutoloadFatal &&
            postHealth?.failureKind === "bootstrap_fatal"
              ? { rollback: false }
              : shouldRollbackOnHealthDegradation(baselineHealth, postHealth);
          const httpDegraded = httpDecision.rollback;

          if (bootstrapDegraded || httpDegraded) {
            const reason = bootstrapDegraded
              ? (postBootstrap.reason ?? "WP bootstrap fatal error")
              : (httpDecision.reason ??
                postHealth?.reason ??
                "Site became unhealthy");

            if (useComposer && rollbackComposer) {
              await rollbackComposer(
                `Site degraded after plugin ${action}: ${reason}`,
              );
              await this.recordPostRollbackHealth(
                executor,
                wpPath,
                wpCli,
                env.url,
                tracker,
              );
              throw new Error(
                `Plugin ${action} broke the site (${reason}) and was rolled back`,
              );
            }

            if (action === "activate" && slug) {
              await tracker.track({
                step: `Rolling back plugin ${action}`,
                level: "warn",
                detail: `Deactivating ${slug} via WP-CLI --skip-plugins: ${reason}`,
              });
              const deactivateCmd = buildWpCmd(
                `plugin deactivate ${shellQuote(slug)} --skip-plugins --path=${shellQuote(wpPath)}`,
              );
              await executor
                .execute(deactivateCmd, { timeout: 60_000 })
                .catch(() => undefined);
              await this.recordPostRollbackHealth(
                executor,
                wpPath,
                wpCli,
                env.url,
                tracker,
              );
              throw new Error(
                `Plugin ${action} broke the site (${reason}) and was rolled back`,
              );
            }

            await tracker.track({
              step: `Plugin ${action} broke the site — manual restore required`,
              level: "error",
              detail: `${reason}. Automatic rollback is unavailable for non-Composer ${action}; restore from the pre-flight safety backup.`,
            });
            throw new Error(
              `Plugin ${action} broke the site (${reason}); automatic rollback is unavailable for non-Composer operations — restore from the pre-flight safety backup`,
            );
          }
        }
      } finally {
        if (cleanupRemoteComposer) {
          await cleanupRemoteComposer();
        }
      }

      await job.updateProgress(70);

      if (action === "read") {
        // Store the full JSON response as a retrievable log entry.
        await tracker.track({
          step: "composer-read-result",
          level: "info",
          detail: manageResult.stdout,
        });
      } else {
        // Always trigger a fresh plugin scan after any mutation so the stored
        // plugin list reflects the updated state.
        await tracker.track({
          step: "Triggering fresh plugin scan",
          level: "info",
        });

        const { randomUUID } = await import("crypto");
        const scanBullJobId = randomUUID();
        const scanExec = await this.prisma.jobExecution.create({
          data: {
            environment_id: BigInt(environmentId),
            queue_name: QUEUES.PLUGIN_SCANS,
            job_type: JOB_TYPES.PLUGIN_SCAN_RUN,
            bull_job_id: scanBullJobId,
          },
        });

        if (this.pluginScansQueue) {
          await this.pluginScansQueue.add(
            JOB_TYPES.PLUGIN_SCAN_RUN,
            { environmentId, jobExecutionId: Number(scanExec.id) },
            { jobId: scanBullJobId },
          );
        } else {
          const redisUrl = this.config.get<string>("redis.url")!;
          const scanQueue = new Queue(QUEUES.PLUGIN_SCANS, {
            connection: { url: redisUrl },
          });
          try {
            await scanQueue.add(
              JOB_TYPES.PLUGIN_SCAN_RUN,
              { environmentId, jobExecutionId: Number(scanExec.id) },
              { jobId: scanBullJobId },
            );
          } finally {
            await scanQueue.close().catch(() => undefined);
          }
        }
      }

      await job.updateProgress(100);

      await tracker.track({
        step: `Action ${action} complete`,
        level: "info",
      });

      await tracker.complete();
    } catch (err: unknown) {
      if (err instanceof DelayedError) {
        throw err;
      }
      this.logger.error(
        `Plugin manage job ${job.id} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      await tracker.fail(err, `plugin ${action}`);
      throw err;
    } finally {
      if (envLock) {
        await envLock.release();
      }
    }
  }
}
