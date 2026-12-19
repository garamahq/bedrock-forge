import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  Optional,
} from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import { readdir, rm, stat } from "fs/promises";
import { join } from "path";
import { MaintenanceRepository } from "./maintenance.repository";
import { CleanupSchedulesRepository } from "../cleanup-schedules/cleanup-schedules.repository";
import { WpActionsService } from "../wp-actions/wp-actions.service";
import {
  collectSchedulerEntries,
  DEFAULT_JOB_OPTIONS,
  extractSchedulerNumericId,
  JOB_TYPES,
  QUEUES,
  removeBullScheduler,
  syncBullScheduler,
} from "@bedrock-forge/shared";

const STAGING_DIR = "/tmp/forge-backups";
const ORPHAN_TTL_MS = 24 * 60 * 60 * 1_000;

/**
 * MaintenanceService runs background health tasks:
 * - Nightly (02:00 UTC): marks interrupted jobs as failed, purges expired refresh tokens
 * - Weekly (Sunday 03:00 UTC): deletes old audit logs, job executions, notification logs (> 90 days)
 * - Hourly (at :45): audits repeatable BullMQ jobs against DB and removes orphaned jobs
 *
 * Also:
 * - On startup: sweeps crash-orphaned backup staging directories
 * - Hourly: fires wp:cleanup jobs for environments with an active CleanupSchedule
 */
@Injectable()
export class MaintenanceService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MaintenanceService.name);
  private readonly warnedInvalidFrequencies = new Set<string>();

  constructor(
    private readonly repo: MaintenanceRepository,
    private readonly cleanupRepo: CleanupSchedulesRepository,
    private readonly wpActions: WpActionsService,
    @InjectQueue(QUEUES.MONITORS) private readonly monitorsQueue: Queue,
    @InjectQueue(QUEUES.BACKUPS) private readonly backupsQueue: Queue,
    @InjectQueue(QUEUES.PLUGIN_UPDATES)
    private readonly pluginUpdatesQueue: Queue,
    @Optional()
    @InjectQueue(QUEUES.SYSTEM_BACKUPS)
    private readonly systemBackupsQueue?: Queue,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.recoverInterruptedJobs();
    await this.sweepOrphanedStagingDirs();
    await this.rehydrateRepeatableJobs();
    await this.syncOrphanedRepeatableJobs();
  }

  private async recoverInterruptedJobs(): Promise<void> {
    try {
      const recovered = await this.repo.failInterruptedJobs();
      if (recovered.count > 0) {
        this.logger.warn(
          `Startup recovery: marked ${recovered.count} interrupted job(s) as failed`,
        );
      }
    } catch (e) {
      this.logger.error("Startup recovery failed", e);
    }
  }

  /**
   * Delete subdirectories under /tmp/forge-backups that are older than 24 hours.
   * These are left behind when the container crashes mid-backup before the
   * per-job cleanup runs.
   */
  private async sweepOrphanedStagingDirs(): Promise<void> {
    try {
      const cutoff = Date.now() - ORPHAN_TTL_MS;
      const entries = await readdir(STAGING_DIR, { withFileTypes: true }).catch(
        () => [],
      );
      let swept = 0;
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const dirPath = join(STAGING_DIR, entry.name);
        const { mtimeMs } = await stat(dirPath);
        if (mtimeMs < cutoff) {
          await rm(dirPath, { recursive: true, force: true });
          swept++;
        }
      }
      if (swept > 0) {
        this.logger.warn(
          `Startup sweep: removed ${swept} orphaned backup staging dir(s) from ${STAGING_DIR}`,
        );
      }
    } catch (e) {
      this.logger.error("Staging directory sweep failed", e);
    }
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async runCleanup(): Promise<void> {
    this.logger.log("Starting nightly maintenance cleanup");

    const now = new Date();
    const days90 = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1_000);
    const days180 = new Date(now.getTime() - 180 * 24 * 60 * 60 * 1_000);

    const results = await Promise.allSettled([
      // Expired or revoked refresh tokens
      this.repo.deleteExpiredTokens(now),
      // Old notification logs
      this.repo.deleteOldNotificationLogs(days90),
      // Old audit logs
      this.repo.deleteOldAuditLogs(days180),
      // Completed / failed job executions — keep 90 days for debugging
      this.repo.deleteOldJobExecutions(days90),
      // In-app user notifications — unbounded without a TTL
      this.repo.deleteOldUserNotifications(days90),
      // Security scans older than 90 days
      this.repo.deleteOldSecurityScans(days90),
      // Lighthouse audits older than 90 days
      this.repo.deleteOldLighthouseAudits(days90),
    ]);

    const labels = [
      "refresh tokens",
      "notification logs",
      "audit logs",
      "job executions",
      "user notifications",
      "security scans",
      "lighthouse audits",
    ];
    results.forEach((r, i) => {
      if (r.status === "fulfilled") {
        this.logger.log(`Maintenance: deleted ${r.value.count} ${labels[i]}`);
      } else {
        this.logger.error(
          `Maintenance: failed to clean ${labels[i]}`,
          r.reason,
        );
      }
    });

    await this.syncOrphanedRepeatableJobs();
  }

  /**
   * Runs every minute. For each enabled CleanupSchedule whose frequency/hour/minute/day
   * matches the current UTC time (and whose last_run_at is far enough in the past),
   * dispatches a wp:cleanup job and records the run timestamp.
   */
  @Cron(CronExpression.EVERY_MINUTE)
  async runCleanupSchedules(): Promise<void> {
    const schedules = await this.cleanupRepo.findAllEnabled();
    if (schedules.length === 0) return;

    const now = new Date();
    for (const schedule of schedules) {
      if (!this.shouldFire(schedule, now)) continue;
      const envId = Number(schedule.environment_id);
      try {
        await this.wpActions.enqueueCleanup(
          envId,
          false,
          schedule.keep_revisions,
        );
        await this.cleanupRepo.updateLastRun(schedule.environment_id, now);
        this.logger.log(
          `CleanupSchedule: dispatched wp:cleanup for env ${envId} at ${now.toISOString()} UTC (keep_revisions=${schedule.keep_revisions})`,
        );
      } catch (e) {
        this.logger.error(
          `CleanupSchedule: failed to dispatch for env ${envId}`,
          e,
        );
      }
    }
  }

  /**
   * Re-registers all enabled database schedules into BullMQ/Redis on startup.
   * Ensures disaster recovery onto an empty Redis instance restores every
   * active monitor, site backup schedule, system backup schedule, and plugin
   * update schedule automatically.
   */
  async rehydrateRepeatableJobs(): Promise<void> {
    let monitorsCount = 0;
    let backupSchedulesCount = 0;
    let pluginSchedulesCount = 0;
    let systemSchedulesCount = 0;

    if (typeof this.repo.findActiveMonitors === "function") {
      try {
        const monitors = await this.repo.findActiveMonitors();
        for (const m of monitors) {
          await syncBullScheduler({
            queue: this.monitorsQueue,
            schedulerId: `monitor-${m.id}`,
            enabled: true,
            every: m.interval_seconds * 1000,
            jobName: JOB_TYPES.MONITOR_CHECK,
            data: { monitorId: Number(m.id) },
            jobOpts: DEFAULT_JOB_OPTIONS,
          });
          monitorsCount++;
        }
      } catch (err) {
        this.logger.error("Failed to rehydrate monitor schedulers", err);
      }
    }

    if (typeof this.repo.findActiveBackupSchedules === "function") {
      try {
        const schedules = await this.repo.findActiveBackupSchedules();
        for (const s of schedules) {
          const pattern = this.buildScheduleCronPattern(s, false);
          if (!pattern) continue;
          await syncBullScheduler({
            queue: this.backupsQueue,
            schedulerId: `backup-schedule-${s.id}`,
            enabled: true,
            pattern,
            jobName: JOB_TYPES.BACKUP_SCHEDULED,
            data: {
              scheduleId: Number(s.id),
              environmentId: Number(s.environment_id),
              type: s.type,
            },
            jobOpts: {
              removeOnComplete: 10,
              removeOnFail: 5,
            },
          });
          backupSchedulesCount++;
        }
      } catch (err) {
        this.logger.error("Failed to rehydrate backup schedulers", err);
      }
    }

    if (typeof this.repo.findActivePluginUpdateSchedules === "function") {
      try {
        const schedules = await this.repo.findActivePluginUpdateSchedules();
        for (const s of schedules) {
          const pattern = this.buildScheduleCronPattern(s, false);
          if (!pattern) continue;
          await syncBullScheduler({
            queue: this.pluginUpdatesQueue,
            schedulerId: `plugin-update-schedule-${s.id}`,
            enabled: true,
            pattern,
            jobName: JOB_TYPES.PLUGIN_SCHEDULED_UPDATE,
            data: {
              scheduleId: Number(s.id),
              environmentId: Number(s.environment_id),
            },
            jobOpts: {
              removeOnComplete: 10,
              removeOnFail: 5,
            },
          });
          pluginSchedulesCount++;
        }
      } catch (err) {
        this.logger.error("Failed to rehydrate plugin update schedulers", err);
      }
    }

    if (
      this.systemBackupsQueue &&
      typeof this.repo.findActiveSystemBackupSchedules === "function"
    ) {
      try {
        const schedules = await this.repo.findActiveSystemBackupSchedules();
        for (const s of schedules) {
          const pattern = this.buildScheduleCronPattern(s, true);
          if (!pattern) continue;
          await syncBullScheduler({
            queue: this.systemBackupsQueue,
            schedulerId: `system-backup-schedule-${s.id}`,
            enabled: true,
            pattern,
            jobName: JOB_TYPES.SYSTEM_BACKUP_SCHEDULED,
            data: { scheduleId: Number(s.id) },
            jobOpts: {
              removeOnComplete: 10,
              removeOnFail: 5,
            },
          });
          systemSchedulesCount++;
        }
      } catch (err) {
        this.logger.error("Failed to rehydrate system backup schedulers", err);
      }
    }

    if (
      monitorsCount +
        backupSchedulesCount +
        pluginSchedulesCount +
        systemSchedulesCount >
      0
    ) {
      this.logger.log(
        `Rehydrated repeatable schedulers (monitors=${monitorsCount}, backups=${backupSchedulesCount}, pluginUpdates=${pluginSchedulesCount}, systemBackups=${systemSchedulesCount})`,
      );
    }
  }

  private buildScheduleCronPattern(
    schedule: {
      frequency: string;
      hour: number;
      minute: number;
      day_of_week: number | null;
      day_of_month: number | null;
    },
    allowHourly: boolean,
  ): string | null {
    switch (schedule.frequency) {
      case "hourly":
        return allowHourly ? `${schedule.minute} * * * *` : null;
      case "daily":
        return `${schedule.minute} ${schedule.hour} * * *`;
      case "weekly":
        return `${schedule.minute} ${schedule.hour} * * ${schedule.day_of_week ?? 0}`;
      case "monthly":
        return `${schedule.minute} ${schedule.hour} ${schedule.day_of_month ?? 1} * *`;
      default:
        return null;
    }
  }

  /**
   * Audit/cleanup utility that identifies and removes repeatable jobs and BullMQ
   * v5 job schedulers that do not exist, are disabled, or belong to archived projects.
   */
  async syncOrphanedRepeatableJobs(): Promise<void> {
    this.logger.log("Starting audit/cleanup of repeatable jobs");

    await this.auditQueueRepeatables({
      queue: this.monitorsQueue,
      prefix: "monitor-",
      label: "monitor",
      findRecord: (id) => this.repo.findMonitor(id),
    });

    await this.auditQueueRepeatables({
      queue: this.backupsQueue,
      prefix: "backup-schedule-",
      label: "backup schedule",
      findRecord: (id) => this.repo.findBackupSchedule(id),
    });

    await this.auditQueueRepeatables({
      queue: this.pluginUpdatesQueue,
      prefix: "plugin-update-schedule-",
      label: "plugin update schedule",
      findRecord: (id) => this.repo.findPluginUpdateSchedule(id),
    });

    if (
      this.systemBackupsQueue &&
      typeof this.repo.findSystemBackupSchedule === "function"
    ) {
      await this.auditQueueRepeatables({
        queue: this.systemBackupsQueue,
        prefix: "system-backup-schedule-",
        label: "system backup schedule",
        findRecord: (id) => this.repo.findSystemBackupSchedule(id),
      });
    }

    this.logger.log("Completed audit/cleanup of repeatable jobs");
  }

  private async auditQueueRepeatables(opts: {
    queue: Queue;
    prefix: string;
    label: string;
    findRecord: (id: bigint) => Promise<{
      id: bigint;
      enabled: boolean;
      environment?: { project?: { status: string } | null } | null;
    } | null>;
  }): Promise<void> {
    const { queue, prefix, label, findRecord } = opts;
    try {
      const entries = await collectSchedulerEntries(queue);
      const checkedIds = new Set<string>();

      for (const entry of entries) {
        const resourceId = extractSchedulerNumericId(entry, prefix);
        if (resourceId === null) continue;

        const idKey = resourceId.toString();
        if (checkedIds.has(idKey)) continue;
        checkedIds.add(idKey);

        const record = await findRecord(resourceId);
        const isArchived = record?.environment?.project?.status === "archived";

        if (!record || !record.enabled || isArchived) {
          const reason = !record
            ? "missing"
            : isArchived
              ? "archived project"
              : "disabled";
          this.logger.warn(
            `Orphaned repeatable job found for ${label} ${resourceId} (db: ${reason}). Removing scheduler ${prefix}${resourceId}`,
          );
          await removeBullScheduler(queue, `${prefix}${resourceId}`);
        }
      }
    } catch (err) {
      this.logger.error(`Failed to audit repeatable ${label}s`, err);
    }
  }

  private shouldFire(
    schedule: {
      environment_id?: bigint;
      frequency: string;
      hour: number;
      minute: number;
      day_of_week: number | null;
      day_of_month: number | null;
      last_run_at: Date | null;
    },
    now: Date,
  ): boolean {
    if (
      schedule.frequency !== "daily" &&
      schedule.frequency !== "weekly" &&
      schedule.frequency !== "monthly"
    ) {
      const key = `${schedule.environment_id ?? "unknown"}:${schedule.frequency}`;
      if (!this.warnedInvalidFrequencies.has(key)) {
        this.warnedInvalidFrequencies.add(key);
        this.logger.warn(
          `CleanupSchedule for env ${schedule.environment_id ?? "unknown"} has unsupported frequency "${schedule.frequency}" and will not run`,
        );
      }
      return false;
    }

    if (schedule.hour !== now.getUTCHours()) return false;
    if (schedule.minute !== now.getUTCMinutes()) return false;

    const elapsed = schedule.last_run_at
      ? now.getTime() - schedule.last_run_at.getTime()
      : Infinity;

    switch (schedule.frequency) {
      case "daily":
        return elapsed >= 20 * 60 * 60 * 1_000;
      case "weekly":
        if (
          schedule.day_of_week !== null &&
          schedule.day_of_week !== now.getUTCDay()
        )
          return false;
        return elapsed >= 6 * 24 * 60 * 60 * 1_000;
      case "monthly":
        if (
          schedule.day_of_month !== null &&
          schedule.day_of_month !== now.getUTCDate()
        )
          return false;
        return elapsed >= 28 * 24 * 60 * 60 * 1_000;
      default:
        return false;
    }
  }
}
