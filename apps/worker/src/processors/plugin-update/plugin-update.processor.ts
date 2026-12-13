import { Processor, WorkerHost, InjectQueue } from "@nestjs/bullmq";
import { Logger, Optional } from "@nestjs/common";
import { Job, Queue } from "bullmq";
import { join } from "path";
import { PrismaService } from "../../prisma/prisma.service";
import { SshKeyService } from "../../services/ssh-key.service";
import { StepTracker } from "../../services/step-tracker";
import { createRemoteExecutor } from "@bedrock-forge/remote-executor";
import {
  QUEUES,
  JOB_TYPES,
  PluginScheduledUpdatePayload,
  removeBullScheduler,
} from "@bedrock-forge/shared";
import { ConfigService } from "@nestjs/config";
import {
  shellQuote,
  pushRemoteScript,
  resolveSitePhpBinary,
  didComposerMutatePackages,
  fixCyberPanelOwnership,
} from "../../utils/processor-utils";
import { runPreflightSafetyBackup } from "../../utils/preflight-backup";
import { acquireEnvLock, type EnvLockHandle } from "../../utils/env-lock";
import {
  checkSiteHealth,
  describeHealth,
  type SiteHealthResult,
} from "../../utils/site-health";

const HEALTH_RETRY_DELAY_MS = 5_000;

@Processor(QUEUES.PLUGIN_UPDATES, { concurrency: 1, lockDuration: 15 * 60_000 })
export class PluginUpdateProcessor extends WorkerHost {
  private readonly logger = new Logger(PluginUpdateProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly sshKey: SshKeyService,
    @InjectQueue(QUEUES.PLUGIN_UPDATES)
    private readonly pluginUpdatesQueue: Queue,
    @InjectQueue(QUEUES.PLUGIN_SCANS)
    private readonly pluginScansQueue: Queue,
    @InjectQueue(QUEUES.NOTIFICATIONS)
    private readonly notificationsQueue: Queue,
    @Optional()
    @InjectQueue(QUEUES.BACKUPS)
    private readonly backupsQueue?: Queue,
  ) {
    super();
  }

  async process(job: Job) {
    const payload = job.data as PluginScheduledUpdatePayload;
    const { scheduleId, environmentId } = payload;

    // Guard: if schedule no longer exists, is disabled, or belongs to an archived project, self-clean and skip
    const scheduleRecord = await this.prisma.pluginUpdateSchedule.findUnique({
      where: { id: BigInt(scheduleId) },
      include: {
        environment: { select: { project: { select: { status: true } } } },
      },
    });
    const isProjectArchived =
      scheduleRecord?.environment?.project?.status === "archived";
    if (!scheduleRecord || !scheduleRecord.enabled || isProjectArchived) {
      this.logger.warn(
        `[${job.id}] Plugin update schedule ${scheduleId} is disabled, archived (${isProjectArchived}), or no longer exists in DB — removing orphaned repeatable job and skipping`,
      );
      try {
        const orphanKey = `plugin-update-schedule-${scheduleId}`;
        const removed = await removeBullScheduler(
          this.pluginUpdatesQueue,
          orphanKey,
        );
        if (removed > 0) {
          this.logger.log(
            `[${job.id}] Removed ${removed} orphaned scheduler/repeatable entry(ies) for ${orphanKey}`,
          );
        }
      } catch (cleanupErr) {
        this.logger.warn(
          `[${job.id}] Could not remove orphaned repeatable job: ${cleanupErr}`,
        );
      }
      return;
    }

    const execution = await this.prisma.jobExecution.create({
      data: {
        queue_name: QUEUES.PLUGIN_UPDATES,
        bull_job_id: String(job.id),
        job_type: JOB_TYPES.PLUGIN_SCHEDULED_UPDATE,
        environment_id: BigInt(environmentId),
        status: "active",
        started_at: new Date(),
        payload: { scheduleId, environmentId },
      },
    });

    const tracker = new StepTracker(
      this.prisma,
      execution.id,
      this.logger,
      job.id ?? "",
    );

    let envLock: EnvLockHandle | null | undefined;
    try {
      await tracker.track({
        step: "Plugin auto-update started",
        level: "info",
        detail: `scheduleId=${scheduleId} env=${environmentId}`,
      });

      const env = await this.prisma.environment.findUniqueOrThrow({
        where: { id: BigInt(environmentId) },
        include: { server: true },
      });

      // Verify this is a Bedrock environment by checking the latest plugin scan
      const latestScan = await this.prisma.pluginScan.findFirst({
        where: { environment_id: BigInt(environmentId) },
        orderBy: { scanned_at: "desc" },
      });

      const isBedrock =
        latestScan &&
        typeof latestScan.plugins === "object" &&
        latestScan.plugins !== null &&
        !Array.isArray(latestScan.plugins) &&
        (latestScan.plugins as Record<string, unknown>).is_bedrock === true;

      if (!isBedrock) {
        await tracker.track({
          step: "Skipping — not a Bedrock environment",
          level: "warn",
          detail: "Plugin auto-updates require Bedrock / Composer",
        });
        await this.prisma.jobExecution.update({
          where: { id: execution.id },
          data: {
            status: "failed",
            last_error: "Not a Bedrock environment",
            completed_at: new Date(),
          },
        });
        return;
      }

      // PRE-FLIGHT BACKUP LOGIC
      // A composer.json/lock snapshot is always taken below, so a missing Drive
      // folder no longer means "no rollback point" — only no full DB backup.
      if (!env.google_drive_folder_id) {
        await tracker.track({
          step: "Skipping pre-flight database backup",
          level: "warn",
          detail:
            "Google Drive not configured for this environment. Rollback will rely on the composer.lock snapshot only.",
        });
      } else {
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

      // Lock the environment for the mutating part of the job. Acquired after the
      // safety backup because the backup processor takes the same lock.
      envLock = await this.tryAcquireEnvLock(environmentId, String(job.id));
      if (envLock === null) {
        throw new Error(
          "Environment is busy with another sync/backup/update operation — skipped to avoid conflicting changes",
        );
      }

      const healthUrl = env.url;
      const baseline = healthUrl ? await this.checkHealth(healthUrl) : null;
      if (baseline) {
        await tracker.track({
          step: "Pre-update site health check",
          level: baseline.healthy ? "info" : "warn",
          detail: describeHealth(baseline),
        });
      }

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
      const remoteScript = `/tmp/bf_composer_update_${job.id}.php`;

      await tracker.track({
        step: "Uploading composer-manager script",
        level: "info",
        detail: `${join(scriptsPath, "composer-manager.php")} → ${remoteScript}`,
      });

      await pushRemoteScript(
        executor,
        join(scriptsPath, "composer-manager.php"),
        remoteScript,
      );

      await job.updateProgress(20);

      const phpBin = await resolveSitePhpBinary(executor, env.root_path, [
        "json",
        "curl",
        "zip",
      ]);

      const snapshotDir = `/tmp/bf_composer_snapshot_${String(job.id).replace(/[^A-Za-z0-9_-]/g, "_")}`;
      const runManager = (args: string, timeoutMs: number) =>
        executor.execute(
          `${shellQuote(phpBin)} ${shellQuote(remoteScript)} ${args} --docroot=${shellQuote(env.root_path)}`,
          { timeout: timeoutMs },
        );

      const snapshotResult = await runManager(
        `--action=snapshot --snapshot=${shellQuote(snapshotDir)}`,
        60_000,
      );
      if (snapshotResult.code !== 0) {
        throw new Error(
          `Could not snapshot composer state before update: ${snapshotResult.stderr?.trim() || snapshotResult.stdout.trim()}`,
        );
      }
      await tracker.track({
        step: "Composer state snapshot taken (rollback point)",
        level: "info",
        detail: snapshotDir,
      });

      const rollback = async (
        reason: string,
        skipComposerInstall = false,
      ): Promise<void> => {
        await tracker.track({
          step: "Rolling back plugin update",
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

      const cleanupRemote = () =>
        executor
          .execute(
            `rm -rf ${shellQuote(snapshotDir)} && rm -f ${shellQuote(remoteScript)}`,
          )
          .catch(() => undefined);

      await tracker.track({
        step: "Running composer update",
        level: "info",
        detail: `docroot=${env.root_path}`,
      });

      const composerCmd =
        `${shellQuote(phpBin)} ${shellQuote(remoteScript)} --action=update-all` +
        ` --docroot=${shellQuote(env.root_path)}`;
      const composerStart = Date.now();
      const result = await executor.execute(
        composerCmd,
        { timeout: 10 * 60 * 1000 }, // 10-minute timeout for composer
      );

      await tracker.trackCommand(
        "composer-manager.php --action=update-all",
        composerCmd,
        result,
        Date.now() - composerStart,
      );

      await job.updateProgress(70);

      if (result.code !== 0) {
        const mutated = didComposerMutatePackages(
          `${result.stdout}\n${result.stderr}`,
        );
        await rollback("composer update-all failed", !mutated);
        await cleanupRemote();
        throw new Error(
          `composer update-all failed: ${result.stderr?.trim() || result.stdout.trim() || "unknown error"}`,
        );
      }

      await fixCyberPanelOwnership(executor, env.root_path, tracker, {
        preserveExecutable: true,
        preservePrivateFiles: true,
      }).catch(() => undefined);

      if (healthUrl) {
        const post = await this.checkHealthWithRetry(healthUrl);
        await tracker.track({
          step: "Post-update site health check",
          level: post.healthy ? "info" : "error",
          detail: describeHealth(post),
        });

        if (!post.healthy && baseline?.healthy) {
          await rollback(`Site became unhealthy after update: ${post.reason}`);
          const afterRollback = await this.checkHealthWithRetry(healthUrl);
          await tracker.track({
            step: "Post-rollback site health check",
            level: afterRollback.healthy ? "info" : "error",
            detail: describeHealth(afterRollback),
          });
          await cleanupRemote();
          throw new Error(
            `Plugin update broke the site (${post.reason}) and was rolled back`,
          );
        }

        if (!post.healthy) {
          await tracker.track({
            step: "Site was already unhealthy before update — not rolling back",
            level: "warn",
            detail: baseline ? describeHealth(baseline) : "no baseline",
          });
        }
      }

      await cleanupRemote();

      await job.updateProgress(80);

      // Update last_run_at on the schedule
      await this.prisma.pluginUpdateSchedule.update({
        where: { id: BigInt(scheduleId) },
        data: { last_run_at: new Date() },
      });

      // Trigger a fresh plugin scan so the UI reflects updated versions
      await tracker.track({
        step: "Queueing post-update plugin scan",
        level: "info",
        detail: "",
      });

      const scanExecution = await this.prisma.jobExecution.create({
        data: {
          queue_name: QUEUES.PLUGIN_SCANS,
          bull_job_id: "",
          job_type: JOB_TYPES.PLUGIN_SCAN_RUN,
          environment_id: BigInt(environmentId),
          status: "queued",
          started_at: new Date(),
          payload: { environmentId },
        },
      });

      const scanJob = await this.pluginScansQueue.add(
        JOB_TYPES.PLUGIN_SCAN_RUN,
        { environmentId, jobExecutionId: Number(scanExecution.id) },
        { attempts: 2, removeOnComplete: 10, removeOnFail: 5 },
      );

      await this.prisma.jobExecution.update({
        where: { id: scanExecution.id },
        data: { bull_job_id: String(scanJob.id) },
      });

      await job.updateProgress(100);

      await this.prisma.jobExecution.update({
        where: { id: execution.id },
        data: { status: "completed", progress: 100, completed_at: new Date() },
      });

      await this.notificationsQueue.add(
        JOB_TYPES.NOTIFICATION_SEND,
        {
          eventType: "plugin-update.completed",
          payload: { scheduleId, environmentId },
        },
        { attempts: 3, removeOnComplete: 100, removeOnFail: 1000 },
      );

      await tracker.track({
        step: "Plugin auto-update completed successfully",
        level: "info",
        detail: "",
      });
    } catch (err) {
      this.logger.error(
        `Plugin auto-update failed for env ${environmentId}: ${err}`,
      );
      await this.prisma.jobExecution.update({
        where: { id: execution.id },
        data: {
          status: "failed",
          last_error: String(err),
          completed_at: new Date(),
        },
      });
      await this.notificationsQueue
        .add(
          JOB_TYPES.NOTIFICATION_SEND,
          {
            eventType: "plugin-update.failed",
            payload: { scheduleId, environmentId, error: String(err) },
          },
          { attempts: 3, removeOnComplete: 100, removeOnFail: 1000 },
        )
        .catch(() => {});
      throw err;
    } finally {
      if (envLock) {
        await envLock.release();
      }
    }
  }

  /**
   * Returns `undefined` when locking is unavailable (no Redis client, e.g. in
   * unit tests), `null` when another job holds the lock, or the lock handle.
   */
  private async tryAcquireEnvLock(
    environmentId: number,
    owner: string,
  ): Promise<EnvLockHandle | null | undefined> {
    const client = (await this.pluginUpdatesQueue.client) as unknown as
      | { set?: unknown }
      | undefined;
    if (typeof client?.set !== "function") return undefined;
    return acquireEnvLock(this.pluginUpdatesQueue, environmentId, owner);
  }

  protected checkHealth(url: string): Promise<SiteHealthResult> {
    return checkSiteHealth(url);
  }

  protected sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** Retries once after a short delay to ride out cache warm-up / opcache resets. */
  private async checkHealthWithRetry(url: string): Promise<SiteHealthResult> {
    const first = await this.checkHealth(url);
    if (first.healthy) return first;
    await this.sleep(HEALTH_RETRY_DELAY_MS);
    return this.checkHealth(url);
  }
}

export { didComposerMutatePackages };
