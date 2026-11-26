import { Processor, WorkerHost, InjectQueue } from "@nestjs/bullmq";
import { Logger, Optional } from "@nestjs/common";
import { Job, Queue, UnrecoverableError } from "bullmq";
import { execFile } from "child_process";
import { promisify } from "util";
import { mkdir, stat, rm, writeFile } from "fs/promises";
import { join } from "path";
import { QUEUES, JOB_TYPES, normalizeGoogleDriveFolderId } from "@bedrock-forge/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { RcloneService } from "../../services/rclone.service";

const execFileAsync = promisify(execFile);

const STAGING_DIR = "/tmp/forge-system-backups";

/** Format a Date as YYYY-MM-DD_HH-mm-ss for use in filenames. */
function formatTimestamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

/**
 * SystemBackupProcessor
 *
 * Handles:
 *   - system-backup:create  — manual trigger (folderId provided in job data)
 *   - system-backup:scheduled — repeatable scheduled backup (fetches folderId + applies retention)
 */
@Processor(QUEUES.SYSTEM_BACKUPS, {
  concurrency: 1,
  lockDuration: 60_000,
  stalledInterval: 15_000,
  maxStalledCount: 1,
})
export class SystemBackupProcessor extends WorkerHost {
  private readonly logger = new Logger(SystemBackupProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rclone: RcloneService,
    @Optional()
    @InjectQueue(QUEUES.SYSTEM_BACKUPS)
    private readonly systemBackupsQueue?: Queue,
  ) {
    super();
  }

  async process(job: Job) {
    switch (job.name) {
      case JOB_TYPES.SYSTEM_BACKUP_CREATE:
        return this.processCreate(job);
      case JOB_TYPES.SYSTEM_BACKUP_SCHEDULED:
        return this.processScheduled(job);
      default:
        this.logger.warn(`Unknown job type: ${job.name}`);
    }
  }

  // ── Manual backup (pre-created SystemBackup + JobExecution in service) ────

  private async processCreate(job: Job) {
    const { systemBackupId, jobExecutionId, folderId } = job.data as {
      systemBackupId: number;
      jobExecutionId: number;
      folderId: string;
    };

    const startedAt = new Date();

    await Promise.all([
      this.prisma.systemBackup.update({
        where: { id: BigInt(systemBackupId) },
        data: { status: "running", started_at: startedAt },
      }),
      this.prisma.jobExecution.update({
        where: { id: BigInt(jobExecutionId) },
        data: { status: "active", started_at: startedAt },
      }),
    ]);

    let tmpPath: string | null = null;

    try {
      const remotePath = await this.runBackup(startedAt, folderId, (p) => {
        tmpPath = p;
      });

      const sizeBytes = tmpPath ? await this.getFileSize(tmpPath) : undefined;
      const completedAt = new Date();

      await Promise.all([
        this.prisma.systemBackup.update({
          where: { id: BigInt(systemBackupId) },
          data: {
            status: "completed",
            file_path: remotePath,
            size_bytes: sizeBytes,
            completed_at: completedAt,
          },
        }),
        this.prisma.jobExecution.update({
          where: { id: BigInt(jobExecutionId) },
          data: {
            status: "completed",
            progress: 100,
            completed_at: completedAt,
          },
        }),
      ]);

      this.logger.log(
        `[SystemBackup #${systemBackupId}] ✓ Completed → ${remotePath}`,
      );
    } catch (err) {
      await this.markFailed(
        BigInt(systemBackupId),
        BigInt(jobExecutionId),
        err,
      );
      throw err;
    } finally {
      if (tmpPath) await rm(tmpPath, { force: true }).catch(() => undefined);
    }
  }

  // ── Scheduled backup (self-contained: creates own records) ──────────────

  private async processScheduled(job: Job) {
    const { scheduleId } = job.data as { scheduleId: number };

    // Match the exact schedule ID and skip cleanly if disabled or deleted
    const schedule = await this.prisma.systemBackupSchedule.findUnique({
      where: { id: BigInt(scheduleId) },
    });
    if (!schedule || !schedule.enabled) {
      this.logger.warn(
        `[SystemBackupSchedule #${scheduleId}] Schedule is disabled or deleted — removing orphaned scheduler and skipping`,
      );
      const orphanKey = `system-backup-schedule-${scheduleId}`;
      try {
        await this.systemBackupsQueue?.removeJobScheduler?.(orphanKey);
        const repeatables =
          (await this.systemBackupsQueue?.getRepeatableJobs?.()) ?? [];
        for (const rj of repeatables) {
          if (rj.id === orphanKey || rj.key?.includes(orphanKey)) {
            await this.systemBackupsQueue?.removeRepeatableByKey?.(rj.key);
          }
        }
      } catch (cleanupErr) {
        this.logger.warn(
          `[SystemBackupSchedule #${scheduleId}] Failed cleaning orphaned scheduler: ${cleanupErr}`,
        );
      }
      return;
    }

    // Look up the Google Drive folder ID from app settings
    const setting = await this.prisma.appSetting.findUnique({
      where: { key: "forge_system_backup_folder_id" },
    });
    const folderId = setting?.value;
    if (!folderId) {
      const msg =
        "Google Drive system backup folder ID is not configured";
      this.logger.error(`[SystemBackupSchedule #${scheduleId}] ${msg}`);
      const failedAt = new Date();
      await this.prisma.jobExecution
        .create({
          data: {
            queue_name: QUEUES.SYSTEM_BACKUPS,
            job_type: JOB_TYPES.SYSTEM_BACKUP_SCHEDULED,
            bull_job_id: job.id ?? "",
            payload: { scheduleId } as Record<string, string | number>,
            status: "failed",
            last_error: msg,
            started_at: failedAt,
            completed_at: failedAt,
          },
        })
        .catch(() => undefined);
      throw new UnrecoverableError(msg);
    }

    const startedAt = new Date();

    // Create job execution + backup records
    const exec = await this.prisma.jobExecution.create({
      data: {
        queue_name: QUEUES.SYSTEM_BACKUPS,
        job_type: JOB_TYPES.SYSTEM_BACKUP_SCHEDULED,
        bull_job_id: job.id ?? "",
        payload: { scheduleId } as Record<string, string | number>,
        status: "active",
        started_at: startedAt,
      },
    });

    const backup = await this.prisma.systemBackup.create({
      data: {
        job_execution_id: exec.id,
        status: "running",
        started_at: startedAt,
      },
    });

    let tmpPath: string | null = null;

    try {
      const remotePath = await this.runBackup(startedAt, folderId, (p) => {
        tmpPath = p;
      });

      const sizeBytes = tmpPath ? await this.getFileSize(tmpPath) : undefined;
      const completedAt = new Date();

      await Promise.all([
        this.prisma.systemBackup.update({
          where: { id: backup.id },
          data: {
            status: "completed",
            file_path: remotePath,
            size_bytes: sizeBytes,
            completed_at: completedAt,
          },
        }),
        this.prisma.jobExecution.update({
          where: { id: exec.id },
          data: {
            status: "completed",
            progress: 100,
            completed_at: completedAt,
          },
        }),
      ]);

      this.logger.log(
        `[SystemBackupSchedule #${scheduleId}] ✓ Completed → ${remotePath}`,
      );

      // Schedule maintenance (last_run_at + retention) is isolated from backup outcome
      // so a post-upload maintenance failure does not flip a valid completed backup to failed (#41).
      if (schedule) {
        try {
          await this.prisma.systemBackupSchedule.update({
            where: { id: schedule.id },
            data: { last_run_at: completedAt },
          });
          await this.applyRetention(
            schedule.retention_count,
            schedule.retention_days,
            backup.id,
          );
        } catch (maintErr) {
          const maintMsg =
            maintErr instanceof Error ? maintErr.message : String(maintErr);
          this.logger.error(
            `[SystemBackupSchedule #${scheduleId}] Post-backup maintenance warning (backup preserved): ${maintMsg}`,
          );
        }
      }
    } catch (err) {
      await this.markFailed(backup.id, exec.id, err);
      throw err;
    } finally {
      if (tmpPath) await rm(tmpPath, { force: true }).catch(() => undefined);
    }
  }

  // ── Shared backup logic ────────────────────────────────────────────────────

  /**
   * Runs pg_dump + rclone upload.
   * `onTmpPath` is called with the local path so callers can clean up.
   * Returns the remote path (gdrive:{folderId}/{filename}).
   */
  private async runBackup(
    startedAt: Date,
    folderId: string,
    onTmpPath: (p: string) => void,
  ): Promise<string> {
    const dbUrl = process.env.DATABASE_URL;
    if (!dbUrl) throw new Error("DATABASE_URL is not set in environment");

    const parsed = new URL(dbUrl);
    const dbHost = parsed.hostname;
    const dbPort = parsed.port || "5432";
    const dbName = parsed.pathname.slice(1);
    const dbUser = parsed.username;
    const dbPassword = decodeURIComponent(parsed.password);

    await mkdir(STAGING_DIR, { recursive: true });
    const timestamp = formatTimestamp(startedAt);
    const filename = `forge-system-${timestamp}.dump`;
    const tmpPath = join(STAGING_DIR, filename);
    onTmpPath(tmpPath);

    this.logger.log(`Running pg_dump → ${tmpPath}`);

    const pgpassFilename = `.${filename}.pgpass`;
    const pgpassPath = join(STAGING_DIR, pgpassFilename);
    const pgpassContent = `${dbHost}:${dbPort}:${dbName}:${dbUser}:${dbPassword}\n`;
    await writeFile(pgpassPath, pgpassContent, { mode: 0o600 });

    try {
      await execFileAsync(
        "pg_dump",
        [
          "-h",
          dbHost,
          "-p",
          dbPort,
          "-U",
          dbUser,
          "-d",
          dbName,
          "-Fc",
          "-f",
          tmpPath,
        ],
        { env: { ...process.env, PGPASSFILE: pgpassPath } },
      );
    } finally {
      await rm(pgpassPath, { force: true }).catch(() => undefined);
    }

    const normalizedFolderId = normalizeGoogleDriveFolderId(folderId);
    this.logger.log(`Uploading to GDrive folder ${normalizedFolderId}`);
    const configWritten = await this.rclone.writeConfig();
    if (!configWritten) {
      throw new Error(
        "Google Drive is not configured or rclone config could not be prepared",
      );
    }
    return this.rclone.upload(tmpPath, normalizedFolderId, filename);
  }

  private async getFileSize(tmpPath: string): Promise<bigint | undefined> {
    try {
      const s = await stat(tmpPath);
      return BigInt(s.size);
    } catch {
      return undefined;
    }
  }

  private async markFailed(backupId: bigint, execId: bigint, err: unknown) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    this.logger.error(`System backup failed: ${errorMessage}`);
    const completedAt = new Date();
    await Promise.allSettled([
      this.prisma.systemBackup.update({
        where: { id: backupId },
        data: {
          status: "failed",
          error_message: errorMessage,
          completed_at: completedAt,
        },
      }),
      this.prisma.jobExecution.update({
        where: { id: execId },
        data: {
          status: "failed",
          last_error: errorMessage,
          completed_at: completedAt,
        },
      }),
    ]);
  }

  private async applyRetention(
    retentionCount: number | null,
    retentionDays: number | null,
    justCreatedBackupId?: bigint,
  ) {
    if (!retentionCount && !retentionDays) return;

    const scheduledBackups = await this.prisma.systemBackup.findMany({
      where: {
        status: "completed",
        jobExecution: { is: { job_type: JOB_TYPES.SYSTEM_BACKUP_SCHEDULED } },
      },
      orderBy: { created_at: "desc" },
      select: { id: true, file_path: true, created_at: true },
    });

    const candidates = new Map<bigint, string | null>();
    if (retentionCount && scheduledBackups.length > retentionCount) {
      for (const b of scheduledBackups.slice(retentionCount)) {
        candidates.set(b.id, b.file_path ?? null);
      }
    }

    if (retentionDays) {
      const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
      for (const b of scheduledBackups) {
        if (b.created_at < cutoff) {
          candidates.set(b.id, b.file_path ?? null);
        }
      }
    }

    if (justCreatedBackupId !== undefined) {
      candidates.delete(justCreatedBackupId);
    }

    if (candidates.size === 0) return;

    const needsDriveDelete = Array.from(candidates.values()).some((fp) => Boolean(fp));
    if (needsDriveDelete) {
      const configReady = await this.rclone.writeConfig();
      if (!configReady) {
        this.logger.error(
          "Retention: cannot delete stale system backups because rclone config is unavailable",
        );
        return;
      }
    }

    const deletedIds: bigint[] = [];
    for (const [id, filePath] of candidates.entries()) {
      if (filePath) {
        try {
          await this.rclone.deleteFile(filePath);
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          this.logger.error(
            `Retention: failed to delete Drive file ${filePath} for system backup #${id}: ${errMsg}`,
          );
          await this.prisma.systemBackup
            .update({
              where: { id },
              data: { error_message: `Retention Drive delete failed: ${errMsg}` },
            })
            .catch(() => undefined);
          continue;
        }
      }
      deletedIds.push(id);
    }

    if (deletedIds.length > 0) {
      await this.prisma.systemBackup.deleteMany({
        where: { id: { in: deletedIds } },
      });
      this.logger.log(
        `Retention: deleted ${deletedIds.length} stale scheduled system backup(s)`,
      );
    }
  }
}
