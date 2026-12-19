import { Processor, WorkerHost, InjectQueue } from "@nestjs/bullmq";
import { Logger, Optional } from "@nestjs/common";
import { Job, Queue, UnrecoverableError } from "bullmq";
import { execFile } from "child_process";
import { createHash, randomUUID } from "crypto";
import { promisify } from "util";
import { mkdir, readFile, stat, rm, writeFile } from "fs/promises";
import { join } from "path";
import {
  QUEUES,
  JOB_TYPES,
  normalizeGoogleDriveFolderId,
  removeBullScheduler,
} from "@bedrock-forge/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { RcloneService } from "../../services/rclone.service";
import { EncryptionService } from "../../encryption/encryption.service";
import { buildPgDumpConnection } from "../../utils/pg-dump.utils";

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
    @Optional()
    private readonly encryption?: EncryptionService,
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
        if (this.systemBackupsQueue) {
          await removeBullScheduler(this.systemBackupsQueue, orphanKey);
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
   * Runs pg_dump + encrypted rclone.conf + key fingerprint manifest, packages
   * them into a compressed tar.gz bundle, and uploads via rclone.
   * `onTmpPath` is called with the local bundle path so callers can clean up.
   * Returns the remote path (gdrive:{folderId}/{filename}).
   */
  private async runBackup(
    startedAt: Date,
    folderId: string,
    onTmpPath: (p: string) => void,
  ): Promise<string> {
    const dbUrl = process.env.DATABASE_URL;
    if (!dbUrl) throw new Error("DATABASE_URL is not set in environment");

    const conn = buildPgDumpConnection(dbUrl);

    await mkdir(STAGING_DIR, { recursive: true, mode: 0o700 });
    const timestamp = formatTimestamp(startedAt);
    const baseName = `forge-system-${timestamp}_${randomUUID().slice(0, 8)}`;
    const bundleDir = join(STAGING_DIR, `${baseName}_work`);
    const dumpPath = join(bundleDir, "db.dump");
    const bundleFilename = `${baseName}.tar.gz`;
    const bundlePath = join(STAGING_DIR, bundleFilename);
    onTmpPath(bundlePath);

    await mkdir(bundleDir, { recursive: true, mode: 0o700 });

    this.logger.log(`Running pg_dump → ${dumpPath}`);

    const pgpassFilename = `.${baseName}.pgpass`;
    const pgpassPath = join(STAGING_DIR, pgpassFilename);
    await writeFile(pgpassPath, conn.pgpassLine, { mode: 0o600 });

    try {
      await execFileAsync(
        "pg_dump",
        ["-d", conn.connectionUri, "-Fc", "-f", dumpPath],
        { env: { ...process.env, PGPASSFILE: pgpassPath } },
      );

      const normalizedFolderId = normalizeGoogleDriveFolderId(folderId);
      this.logger.log(`Uploading to GDrive folder ${normalizedFolderId}`);
      const configWritten = await this.rclone.writeConfig();
      if (!configWritten) {
        throw new Error(
          "Google Drive is not configured or rclone config could not be prepared",
        );
      }

      const rawKey = process.env.ENCRYPTION_KEY;
      const keyFingerprint = rawKey
        ? createHash("sha256").update(rawKey).digest("hex").slice(0, 16)
        : null;

      let includesRcloneConfig = false;
      const rcloneConfigPath =
        typeof this.rclone.getConfigPath === "function"
          ? this.rclone.getConfigPath()
          : (process.env.RCLONE_CONFIG_PATH ??
            "/home/node/.config/rclone/rclone.conf");

      if (this.encryption && rcloneConfigPath) {
        try {
          const rcloneContent = await readFile(rcloneConfigPath, "utf-8");
          if (rcloneContent.trim().length > 0) {
            const encryptedRclone = this.encryption.encrypt(rcloneContent);
            await writeFile(
              join(bundleDir, "rclone.conf.enc"),
              encryptedRclone,
              { mode: 0o600 },
            );
            includesRcloneConfig = true;
          }
        } catch (err) {
          this.logger.warn(
            `Could not bundle encrypted rclone.conf: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      const manifest = {
        format: "forge-system-bundle-v1",
        createdAt: startedAt.toISOString(),
        imageTag: process.env.IMAGE_TAG ?? null,
        encryptionKeyFingerprint: keyFingerprint,
        includesRcloneConfig,
      };
      await writeFile(
        join(bundleDir, "manifest.json"),
        JSON.stringify(manifest, null, 2),
        { mode: 0o600 },
      );

      await execFileAsync("tar", ["-czf", bundlePath, "-C", bundleDir, "."]);

      return await this.rclone.upload(
        bundlePath,
        normalizedFolderId,
        bundleFilename,
      );
    } finally {
      await rm(pgpassPath, { force: true }).catch(() => undefined);
      await rm(bundleDir, { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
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
