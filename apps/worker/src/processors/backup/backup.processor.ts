import { Processor, WorkerHost, InjectQueue } from "@nestjs/bullmq";
import { Logger, Optional } from "@nestjs/common";
import { DelayedError, Job, Queue, UnrecoverableError } from "bullmq";
import { mkdir, open, rm, readFile, stat, statfs } from "fs/promises";
import { randomBytes } from "crypto";
import { StepTracker } from "../../services/step-tracker";
import { join, dirname } from "path";
import { PrismaService } from "../../prisma/prisma.service";
import { RcloneService } from "../../services/rclone.service";
import { SshKeyService } from "../../services/ssh-key.service";
import { EncryptionService } from "../../encryption/encryption.service";
import {
  createRemoteExecutor,
  type ExecuteResult,
} from "@bedrock-forge/remote-executor";
import { escapeMysql } from "../../utils/cyberpanel-http";
import {
  QUEUES,
  JOB_TYPES,
  DEFAULT_JOB_OPTIONS,
  BackupDeleteFilePayloadSchema,
  BackupScheduledPayloadSchema,
  BackupRestorePayloadSchema,
  BackupCreatePayloadSchema,
  classifyRestorableBackupFormat,
  removeBullScheduler,
} from "@bedrock-forge/shared";
import { ConfigService } from "@nestjs/config";
import { acquireEnvLock, isEnvLockHeld } from "../../utils/env-lock";
import {
  fixCyberPanelOwnership,
  shellQuote,
  pushRemoteScript,
  createRemoteMyCnf,
  cleanupRemoteMyCnf,
  buildMysqlCliCommand,
  WpCliBuilder,
  resolveSitePhpBinary,
  resolveWpCorePath,
} from "../../utils/processor-utils";
import {
  detectContentDirectory,
  replaceLiteralUrlInFiles,
  runSerializedDbSearchReplace,
} from "../../utils/url-replace.utils";

const STAGING_DIR = "/tmp/forge-backups";
const DEFAULT_BACKUP_EXEC_IDLE_TIMEOUT_MS = 15 * 60 * 1_000;
const DEFAULT_BACKUP_EXEC_MAX_TIMEOUT_MS = 2 * 60 * 60 * 1_000;

/** Lower-case, replace non-alphanumeric runs with hyphens, strip leading/trailing hyphens. */
function slugify(s: string, fallback = "env"): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || fallback
  );
}

function sanitizeJobToken(rawId: string | number | undefined): string {
  const token = String(rawId ?? randomBytes(4).toString("hex")).replace(
    /[^a-zA-Z0-9_-]/g,
    "",
  );
  return token || randomBytes(4).toString("hex");
}

function resolveSafeRemoteStagingDir(
  candidate: string | null | undefined,
  docroot: string,
): string | null {
  if (!candidate) return null;
  const trimmed = candidate.trim().replace(/\/+$/, "");
  const cleanRoot = docroot.trim().replace(/\/+$/, "");
  if (!trimmed.startsWith("/") || trimmed.length < 2) return null;
  if (trimmed === cleanRoot || trimmed.startsWith(`${cleanRoot}/`)) {
    return null;
  }
  return trimmed;
}

interface BackupScriptOutput {
  size: number;
  filename: string;
  archive_verified?: boolean;
  consistent?: boolean;
}

function parseJsonObjectFromOutput<T extends Record<string, unknown>>(
  rawStdout: string,
): T {
  const trimmed = rawStdout.trim();
  if (!trimmed) {
    throw new Error("Script produced empty stdout");
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const lines = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].startsWith("{") && lines[i].endsWith("}")) {
        return JSON.parse(lines[i]) as T;
      }
    }
    throw new Error(`No valid JSON payload found in stdout: ${trimmed.slice(0, 200)}`);
  }
}

function parseBackupScriptOutput(rawStdout: string): BackupScriptOutput {
  const parsed = parseJsonObjectFromOutput<Partial<BackupScriptOutput>>(rawStdout);
  if (
    typeof parsed.filename !== "string" ||
    parsed.filename.trim() === "" ||
    typeof parsed.size !== "number" ||
    !Number.isFinite(parsed.size) ||
    parsed.size <= 0
  ) {
    throw new Error(
      `Invalid backup script JSON payload: ${JSON.stringify(parsed)}`,
    );
  }
  if (parsed.archive_verified === false) {
    throw new Error("Remote backup archive failed structural verification");
  }
  return {
    filename: parsed.filename,
    size: parsed.size,
    archive_verified: parsed.archive_verified,
    consistent: parsed.consistent,
  };
}

async function verifyRemoteAvailableSpace(
  executor: ReturnType<typeof createRemoteExecutor>,
  remotePath: string,
  requiredBytes: number,
  label: string,
): Promise<void> {
  if (requiredBytes <= 0) return;
  const dfRes = await executor
    .execute(`df -Pk ${shellQuote(remotePath)} 2>/dev/null`)
    .catch(() => ({ code: 1, stdout: "", stderr: "" }));
  if (dfRes.code !== 0) return;
  const lines = dfRes.stdout
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const lastLine = lines[lines.length - 1] ?? "";
  const cols = lastLine.split(/\s+/);
  const availKb = cols.length >= 4 ? parseInt(cols[3], 10) : NaN;
  if (!Number.isFinite(availKb) || availKb < 0) return;
  const availBytes = availKb * 1024;
  if (availBytes < requiredBytes) {
    const availGb = (availBytes / 1_073_741_824).toFixed(2);
    const reqGb = (requiredBytes / 1_073_741_824).toFixed(2);
    throw new Error(
      `Insufficient remote disk space (${label}): ${availGb} GB available, ${reqGb} GB required.`,
    );
  }
}

/** Format a Date as YYYY-MM-DD_HH-mm-ss for use in filenames. */
function formatTimestamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

/**
 * BackupProcessor
 *
 * Handles all jobs on the BACKUPS queue:
 *   - backup:create      — remote execute → SFTP pull → GDrive upload → cleanup
 *   - backup:restore     — GDrive download → SFTP push → remote restore → cleanup
 *   - backup:delete-file — delete orphaned file from GDrive (fire-and-forget)
 */
// concurrency=1: backup jobs do SSH+SFTP+tar+rclone — one at a time prevents
// concurrent disk/network saturation on the VPS.
// lockDuration: 60s with 15s stalled check interval. BullMQ auto-renews at lockDuration/2
// while worker is alive. If worker crashes or restarts, stalled check frees the lock in <= 60s.
@Processor(QUEUES.BACKUPS, {
  concurrency: 1,
  lockDuration: 60_000,
  stalledInterval: 15_000,
  maxStalledCount: 1,
})
export class BackupProcessor extends WorkerHost {
  private readonly logger = new Logger(BackupProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rclone: RcloneService,
    private readonly config: ConfigService,
    private readonly sshKey: SshKeyService,
    private readonly encryption: EncryptionService,
    @InjectQueue(QUEUES.BACKUPS) private readonly backupsQueue: Queue,
    @Optional()
    @InjectQueue(QUEUES.NOTIFICATIONS)
    private readonly notificationsQueue?: Queue,
  ) {
    super();
  }

  async process(job: Job) {
    // Retryable cloud file cleanup — DB row is removed only after remote deletion succeeds
    if (job.name === JOB_TYPES.BACKUP_DELETE_FILE) {
      const { filePath, backupId } = BackupDeleteFilePayloadSchema.parse(job.data);
      return backupId !== undefined
        ? this.handleDelete(filePath, backupId, job)
        : this.handleDelete(filePath);
    }

    // Scheduled backup: create Backup + JobExecution rows, then run create flow
    if (job.name === JOB_TYPES.BACKUP_SCHEDULED) {
      const { scheduleId, environmentId, type } =
        BackupScheduledPayloadSchema.parse(job.data);
      return this.handleScheduled(job, scheduleId, environmentId, type);
    }

    const isRestore = job.name === JOB_TYPES.BACKUP_RESTORE;
    let backupId: number | undefined;

    try {
      if (isRestore) {
        const {
          backupId: bid,
          environmentId,
          jobExecutionId,
        } = BackupRestorePayloadSchema.parse(job.data);
        backupId = bid;
        await this.handleRestore(job, backupId, environmentId, jobExecutionId);
      } else {
        const {
          environmentId,
          type,
          jobExecutionId,
          backupId: bid,
        } = BackupCreatePayloadSchema.parse(job.data);
        backupId = bid;
        await this.handleCreate(
          job,
          environmentId,
          type,
          jobExecutionId,
          backupId,
        );
      }
    } catch (err: unknown) {
      if (err instanceof DelayedError) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Backup job ${job.id} failed: ${msg}`);
      // Mark the pre-created Backup row as failed so the UI reflects it
      if (backupId && !isRestore) {
        await this.prisma.backup
          .update({
            where: { id: BigInt(backupId) },
            data: {
              status: "failed",
              error_message: msg,
              completed_at: new Date(),
            },
          })
          .catch(() => undefined); // non-fatal if row already gone
      }
      throw err;
    }
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private getExecTimeoutOptions(): {
    idleTimeoutMs: number;
    maxTimeoutMs: number;
  } {
    const rawIdle = this.config.get<unknown>("backup.execIdleTimeoutMs");
    const rawMax = this.config.get<unknown>("backup.execMaxTimeoutMs");
    return {
      idleTimeoutMs:
        typeof rawIdle === "number" && Number.isFinite(rawIdle) && rawIdle > 0
          ? rawIdle
          : DEFAULT_BACKUP_EXEC_IDLE_TIMEOUT_MS,
      maxTimeoutMs:
        typeof rawMax === "number" && Number.isFinite(rawMax) && rawMax > 0
          ? rawMax
          : DEFAULT_BACKUP_EXEC_MAX_TIMEOUT_MS,
    };
  }

  private async checkCancelledOrThrow(tracker: StepTracker): Promise<void> {
    if (await tracker.isCancelled(this.backupsQueue)) {
      throw new UnrecoverableError("Cancelled by user");
    }
  }

  private async emitNotification(
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    if (!this.notificationsQueue) return;
    await this.notificationsQueue
      .add(
        JOB_TYPES.NOTIFICATION_SEND,
        { eventType, payload },
        { attempts: 3, removeOnComplete: 100, removeOnFail: 100 },
      )
      .catch((err) => {
        this.logger.warn(
          `Failed to enqueue ${eventType} notification: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
  }

  private async deferJob(job: Job, delayMs: number, reason: string): Promise<never> {
    this.logger.warn(`[${job.id}] ${reason}`);
    await job.moveToDelayed(Date.now() + delayMs, job.token);
    throw new DelayedError();
  }

  /**
   * Clean up remote temporary files safely. When a remote script was
   * interrupted by timeout or indeterminate SSH close, verify via `pgrep`
   * whether backup.php is still running before deleting files it may be
   * actively writing.
   */
  private async safeCleanupRemoteFiles(
    executor: ReturnType<typeof createRemoteExecutor>,
    jobId: string | number | undefined,
    remoteScript: string,
    remotePaths: string[],
    scriptMayBeRunning: boolean,
  ): Promise<void> {
    if (scriptMayBeRunning) {
      const probe = await executor
        .execute(
          `pgrep -f ${shellQuote(remoteScript)} >/dev/null 2>&1 && echo running || echo stopped`,
          { timeout: 10_000 },
        )
        .catch(() => ({ code: 1, stdout: "unknown", stderr: "" }));
      const state = probe.stdout.trim();
      if (state === "running" || state === "unknown") {
        this.logger.warn(
          `[${jobId}] Remote script ${remoteScript} state is '${state}' after interruption — skipping temp file deletion to avoid racing active writes`,
        );
        return;
      }
    }

    const rmArgs = remotePaths.map((p) => shellQuote(p)).join(" ");
    await executor
      .execute(`rm -f ${rmArgs}`)
      .catch((e) =>
        this.logger.warn(`[${jobId}] Remote cleanup on failure failed: ${e}`),
      );
  }

  // ── Create ────────────────────────────────────────────────────────────────

  private async handleCreate(
    job: Job,
    environmentId: number,
    type: string,
    jobExecutionId: number,
    backupId: number,
  ) {
    // ── Redis environment lock (NX) ─────────────────────────────────────────
    // Coordinates per-environment access across all backup/restore/sync workers.
    const lockHandle = await acquireEnvLock(
      this.backupsQueue,
      environmentId,
      String(job.id ?? jobExecutionId),
    );
    if (!lockHandle) {
      return this.deferJob(
        job,
        30 * 1_000,
        `Deferring backup:create — env lock already held (env=${environmentId})`,
      );
    }

    try {
      await this._runCreate(
        job,
        environmentId,
        type,
        jobExecutionId,
        backupId,
      );
    } finally {
      await lockHandle.release();
    }
  }

  private async _runCreate(
    job: Job,
    environmentId: number,
    type: string,
    jobExecutionId: number,
    backupId: number,
  ) {
    const tracker = await StepTracker.start(
      this.prisma,
      jobExecutionId,
      this.logger,
      job,
    );

    let env: Awaited<ReturnType<typeof this.prisma.environment.findUniqueOrThrow>> & {
      server: NonNullable<unknown>;
      project: { name: string };
    };
    let projectId: number | undefined;
    let executor!: ReturnType<typeof createRemoteExecutor>;
    let backupFilename = "";
    const scriptsPath = this.config.get<string>("scriptsPath")!;
    const jobToken = sanitizeJobToken(job.id);
    const remoteWorkDir = `/tmp/forge_backup_${jobToken}`;
    const remoteScript = `${remoteWorkDir}/backup.php`;
    let remoteOutput = `${remoteWorkDir}/forge_backup_${jobToken}.tar.gz`;
    const localStagingDir = `${STAGING_DIR}/${jobToken}`;
    const localFile = `${localStagingDir}/forge_backup_${jobToken}.tar.gz`;
    let output: BackupScriptOutput | null = null;

    let scriptMayBeRunning = false;
    const execTimeoutOpts = this.getExecTimeoutOptions();

    try {
      const foundEnv = await this.prisma.environment.findUniqueOrThrow({
        where: { id: BigInt(environmentId) },
        include: { server: true, project: true },
      });
      env = foundEnv;
      projectId = Number(foundEnv.project_id);

      if (!env.google_drive_folder_id) {
        throw new Error(
          `Environment ${environmentId} has no google_drive_folder_id configured — backup aborted.`,
        );
      }

      const safeStagingDir = resolveSafeRemoteStagingDir(
        foundEnv.backup_path,
        foundEnv.root_path,
      );
      remoteOutput = `${safeStagingDir ?? remoteWorkDir}/forge_backup_${jobToken}.tar.gz`;
      backupFilename = `${slugify(foundEnv.project.name, `project-${foundEnv.project_id}`)}_${slugify(foundEnv.type)}_env${environmentId}_${formatTimestamp(new Date())}_${jobToken}-${randomBytes(3).toString("hex")}.tar.gz`;

      executor = createRemoteExecutor(
        await this.sshKey.getSshConfig(foundEnv.server),
      );

      await tracker.track({
        step: "Backup started",
        level: "info",
        detail: `env=${environmentId} type=${type} server=${foundEnv.server.ip_address}`,
      });

      // Mark the pre-created Backup row as running (clear any stale error_message on retry)
      await this.prisma.backup.update({
        where: { id: BigInt(backupId) },
        data: { status: "running", started_at: new Date(), error_message: null },
      });

      await executor.execute(`mkdir -p -m 700 ${shellQuote(remoteWorkDir)}`);
      if (safeStagingDir) {
        await executor.execute(`mkdir -p -m 700 ${shellQuote(safeStagingDir)}`);
      }
      await this.checkCancelledOrThrow(tracker);
      // ── Step A: Push backup.php to remote server ────────────────────────
      const pushStart = Date.now();
      await pushRemoteScript(
        executor,
        join(scriptsPath, "backup.php"),
        remoteScript,
      );
      await tracker.track({
        step: "Backup script uploaded",
        level: "info",
        durationMs: Date.now() - pushStart,
      });

      const phpBin = await resolveSitePhpBinary(executor, env.root_path, [
        "json",
      ]);
      await this.checkCancelledOrThrow(tracker);

      // ── Step B: Execute backup.php ──────────────────────────────────────
      // Attempt to retrieve stored DB credentials to pass as fallback CLI args.
      // backup.php will prefer on-disk credentials (wp-config.php / .env) and
      // only use these when filesystem parsing is incomplete.
      let myCnfPath: string | null = null;
      let storedCredsArgs = "";
      try {
        const storedCreds = await this.prisma.wpDbCredentials.findUnique({
          where: { environment_id: BigInt(environmentId) },
        });
        if (storedCreds) {
          const dbName = this.encryption.decrypt(storedCreds.db_name_encrypted);
          const dbUser = this.encryption.decrypt(storedCreds.db_user_encrypted);
          const dbPass = this.encryption.decrypt(
            storedCreds.db_password_encrypted,
          );
          const dbHost = this.encryption.decrypt(storedCreds.db_host_encrypted);

          myCnfPath = await createRemoteMyCnf(
            executor,
            { dbUser, dbPassword: dbPass, dbHost, dbName },
            job.id ?? "default",
            "forge_backup",
          );
          storedCredsArgs = ` --mycnf=${shellQuote(myCnfPath)}`;
        }
      } catch (err) {
        this.logger.warn(
          `Could not load stored DB credentials for env ${environmentId}: ${err}`,
        );
      }

      try {
        const stagingArg = safeStagingDir
          ? ` --staging-dir=${shellQuote(safeStagingDir)}`
          : "";
        const phpCmd = `${shellQuote(phpBin)} ${shellQuote(remoteScript)} --docroot=${shellQuote(env.root_path)} --type=${shellQuote(type)} --output=${shellQuote(remoteOutput)}${stagingArg}${storedCredsArgs}`;
        const maskedCmd = myCnfPath
          ? phpCmd.replace(myCnfPath, "/tmp/forge_backup_mycnf_***.cnf")
          : phpCmd;
        await tracker.track({
          step: "Executing backup script",
          level: "info",
          command: maskedCmd,
        });
        const execStart = Date.now();
        let result: ExecuteResult;
        try {
          result = await executor.execute(phpCmd, execTimeoutOpts);
        } catch (execErr) {
          // Activity/max timeout or channel drop: remote php/tar may still be writing.
          scriptMayBeRunning = true;
          throw execErr;
        }
        await tracker.trackCommand(
          "backup.php execution",
          maskedCmd,
          result,
          Date.now() - execStart,
        );

        if (result.indeterminate) {
          scriptMayBeRunning = true;
          throw new Error(
            `backup.php terminated by signal (${result.signal ?? "unknown"}) — remote outcome indeterminate`,
          );
        }

        if (result.code !== 0) {
          if (/Missing or empty credential/i.test(result.stderr)) {
            throw new UnrecoverableError(
              `Backup type "${type}" requires WordPress database credentials, ` +
                `but none were found on disk (.env, wp-config.php, config/application.php) or in Forge DB credentials. ` +
                `Use a "files_only" backup for non-database sites, or configure database credentials before retrying. ` +
                `(${result.stderr.trim()})`,
            );
          }
          throw new Error(
            `backup.php failed (exit ${result.code}): ${result.stderr}`,
          );
        }

        output = parseBackupScriptOutput(result.stdout);
      } finally {
        if (myCnfPath) {
          await cleanupRemoteMyCnf(executor, myCnfPath);
        }
      }

      await job.updateProgress({
        value: 30,
        step: "Backup script executed on server",
      });

      await this.checkCancelledOrThrow(tracker);

      // ── Step C: Pull backup via SFTP to local staging ───────────────────
      await tracker.track({
        step: "Pulling backup via SFTP",
        level: "info",
        detail: remoteOutput,
      });

      // Pre-flight disk space check: get remote file size via stat and compare
      // against available /tmp space before committing to the SFTP download.
      try {
        const statResult = await executor.execute(`stat -c%s ${shellQuote(remoteOutput)}`, {
          timeout: 10_000,
        });
        const remoteFileBytes = parseInt(statResult.stdout.trim(), 10);
        if (!isNaN(remoteFileBytes) && remoteFileBytes > 0) {
          const fsInfo = await statfs("/tmp");
          const availableBytes = fsInfo.bavail * fsInfo.bsize;
          // Require 10% buffer above file size
          const requiredBytes = Math.ceil(remoteFileBytes * 1.1);
          if (availableBytes < requiredBytes) {
            const availGb = (availableBytes / 1_073_741_824).toFixed(2);
            const requiredGb = (requiredBytes / 1_073_741_824).toFixed(2);
            throw new Error(
              `Insufficient local disk space: ${availGb} GB available, ${requiredGb} GB required (file + 10% buffer). Free up space on the host and retry.`,
            );
          }
          await tracker.track({
            step: "Disk space check passed",
            level: "info",
            detail: `remote=${(remoteFileBytes / 1_048_576).toFixed(0)} MB, available=${(availableBytes / 1_073_741_824).toFixed(2)} GB`,
          });
        }
      } catch (diskErr) {
        // Re-throw space errors directly; log and continue for other stat failures
        if (
          diskErr instanceof Error &&
          diskErr.message.startsWith("Insufficient local disk space")
        ) {
          throw diskErr;
        }
        this.logger.warn(
          `[${job.id}] Disk space pre-flight check failed (non-fatal): ${diskErr}`,
        );
      }

      // Wipe any stale staging dir before creating fresh (covers BullMQ retries
      // with the same job ID and leftover files from a previous failed attempt).
      await rm(localStagingDir, { recursive: true, force: true }).catch(
        () => undefined,
      );
      await mkdir(localStagingDir, { recursive: true, mode: 0o700 });
      const pullStart = Date.now();
      let lastLoggedMb = 0;
      let lastPullCancelCheckMb = 0;
      await executor.pullFileToPath(
        remoteOutput,
        localFile,
        undefined,
        async (bytes) => {
          const mb = Math.floor(bytes / (1024 * 1024));
          if (mb >= lastPullCancelCheckMb + 10) {
            lastPullCancelCheckMb = mb;
            await this.checkCancelledOrThrow(tracker);
          }
          if (mb >= lastLoggedMb + 50) {
            lastLoggedMb = mb;
            this.logger.log(
              `[${job.id}] SFTP pull progress: ${mb} MB received`,
            );
          }
        },
      );
      const { size: pulledBytes } = await stat(localFile);
      if (pulledBytes !== output.size) {
        throw new Error(
          `Archive size mismatch after SFTP pull: pulled ${pulledBytes} bytes, expected ${output.size} bytes`,
        );
      }
      const headerBuf = Buffer.alloc(2);
      const fh = await open(localFile, "r");
      let bytesRead = 0;
      try {
        ({ bytesRead } = await fh.read(headerBuf, 0, 2, 0));
      } finally {
        await fh.close().catch(() => undefined);
      }
      if (bytesRead < 2 || headerBuf[0] !== 0x1f || headerBuf[1] !== 0x8b) {
        throw new Error(
          "Pulled backup archive failed gzip magic header validation",
        );
      }
      await tracker.track({
        step: "Backup pulled via SFTP",
        level: "info",
        detail: `${localFile} (${pulledBytes} bytes)`,
        durationMs: Date.now() - pullStart,
      });
      await job.updateProgress({
        value: 60,
        step: "Backup file pulled via SFTP",
      });

      // ── Step D: Upload to Google Drive ────────────────────────────────────
      // Check for user cancellation before committing to the GDrive upload.
      await this.checkCancelledOrThrow(tracker);

      const configWritten = await this.rclone.writeConfig();
      if (!configWritten) {
        throw new Error(
          "Google Drive not configured — cannot upload backup. Set up rclone in Settings.",
        );
      }
      await tracker.track({
        step: "Uploading to Google Drive",
        level: "info",
        detail: `${env.google_drive_folder_id}/${backupFilename}`,
      });
      const uploadStart = Date.now();
      const finalFilePath = await this.rclone.upload(
        localFile,
        env.google_drive_folder_id,
        backupFilename,
      );

      // If cancellation was requested while upload was already in flight, clean
      // up the uploaded object asynchronously and abort before marking complete.
      if (await tracker.isCancelled(this.backupsQueue)) {
        await this.backupsQueue
          .add(
            JOB_TYPES.BACKUP_DELETE_FILE,
            { filePath: finalFilePath },
            { ...DEFAULT_JOB_OPTIONS, attempts: 5 },
          )
          .catch(() => undefined);
        throw new UnrecoverableError("Cancelled by user");
      }

      await tracker.track({
        step: "Google Drive upload complete",
        level: "info",
        detail: finalFilePath,
        durationMs: Date.now() - uploadStart,
      });
      await job.updateProgress({ value: 85, step: "Uploaded to Google Drive" });

      // ── Step E: Remote cleanup ──────────────────────────────────────────
      const cleanCmd = `rm -rf ${shellQuote(remoteWorkDir)} ${shellQuote(remoteOutput)}`;
      const cleanStart = Date.now();
      const cleanResult = await executor.execute(cleanCmd);
      await tracker.trackCommand(
        "Remote temp file cleanup",
        cleanCmd,
        cleanResult,
        Date.now() - cleanStart,
      );

      await rm(localFile, { force: true });
      await rm(localStagingDir, { recursive: true, force: true });

      await tracker.track({
        step: "Backup complete",
        level: "info",
        detail: `file_path=${finalFilePath} size=${output.size}`,
      });

      // ── Step F: Update the pre-created Backup row to completed ───────────
      try {
        await this.prisma.backup.update({
          where: { id: BigInt(backupId) },
          data: {
            status: "completed",
            file_path: finalFilePath,
            size_bytes: BigInt(output!.size),
            completed_at: new Date(),
            error_message: null,
          },
        });
      } catch (updateErr: unknown) {
        // Belt-and-suspenders guard (#49): if the Backup record vanished externally
        // after GDrive upload, clean up the unreferenced remote archive.
        const errCode =
          updateErr && typeof updateErr === "object" && "code" in updateErr
            ? (updateErr as { code?: unknown }).code
            : undefined;
        if (errCode === "P2025") {
          await this.backupsQueue
            .add(
              JOB_TYPES.BACKUP_DELETE_FILE,
              { filePath: finalFilePath },
              { ...DEFAULT_JOB_OPTIONS, attempts: 5 },
            )
            .catch(() => undefined);
        }
        throw updateErr;
      }

      await tracker.complete();
      await this.emitNotification("backup.completed", {
        environmentId,
        projectId,
        backupId,
        backupType: type,
        sizeBytes: output?.size,
      });

      await job.updateProgress({ value: 100, step: "Backup complete" });
    } catch (err) {
      // Produce a clean, actionable message for ENOSPC errors
      const isEnospc =
        err instanceof Error &&
        (err.message.includes("ENOSPC") ||
          err.message.includes("no space left on device"));
      if (isEnospc) {
        (err as Error).message =
          "Backup failed: no space left on device on the Forge host. Free up disk space under /tmp and retry.";
      }
      // Attempt remote cleanup only once remote backup.php is not still active
      await this.safeCleanupRemoteFiles(
        executor,
        job.id,
        remoteScript,
        [remoteWorkDir, remoteOutput],
        scriptMayBeRunning,
      );
      // Always remove local staging dir — prevents large .tar.gz files
      // accumulating in /tmp/forge-backups/ across failed or retried jobs.
      await rm(localFile, { force: true }).catch(() => undefined);
      await rm(localStagingDir, { recursive: true, force: true }).catch(
        () => undefined,
      );
      await tracker.fail(err, "Backup create");
      await this.emitNotification("backup.failed", {
        environmentId,
        projectId,
        backupId,
        backupType: type,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }

  // ── Restore ───────────────────────────────────────────────────────────────

  private async handleRestore(
    job: Job,
    backupId: number,
    environmentId: number,
    jobExecutionId: number,
  ) {
    const lockHandle = await acquireEnvLock(
      this.backupsQueue,
      environmentId,
      String(job.id ?? jobExecutionId),
    );
    if (!lockHandle) {
      return this.deferJob(
        job,
        30 * 1_000,
        `Deferring backup:restore — env lock already held (env=${environmentId})`,
      );
    }

    try {
      await this._runRestore(job, backupId, environmentId, jobExecutionId);
    } finally {
      await lockHandle.release();
    }
  }

  private async _runRestore(
    job: Job,
    backupId: number,
    environmentId: number,
    jobExecutionId: number,
  ) {
    const tracker = await StepTracker.start(
      this.prisma,
      jobExecutionId,
      this.logger,
      job,
    );

    const backup = await this.prisma.backup.findUniqueOrThrow({
      where: { id: BigInt(backupId) },
      include: { environment: true },
    });

    if (backup.status !== "completed") {
      const err = new UnrecoverableError(
        `Backup ${backupId} cannot be restored because it is not in completed state (status: ${backup.status}).`,
      );
      await tracker.fail(err, "Restore validation");
      throw err;
    }

    let backupFormat: "gdrive_tar_gz" | "gdrive_sql";
    try {
      backupFormat = classifyRestorableBackupFormat(backup.file_path);
    } catch (formatErr) {
      const err = new UnrecoverableError(
        formatErr instanceof Error
          ? formatErr.message
          : "Backup has invalid or unsupported file_path — cannot restore.",
      );
      await tracker.fail(err, "Restore validation");
      throw err;
    }

    const env = await this.prisma.environment.findUniqueOrThrow({
      where: { id: BigInt(environmentId) },
      include: { server: true },
    });

    const executor = createRemoteExecutor(
      await this.sshKey.getSshConfig(env.server),
    );

    if (backupFormat === "gdrive_sql") {
      return this.handleRestoreSqlDump(
        job,
        tracker,
        executor,
        backup,
        environmentId,
      );
    }

    const scriptsPath = this.config.get<string>("scriptsPath")!;
    const restoreToken = sanitizeJobToken(job.id);
    const remoteWorkDir = `/tmp/forge_restore_${restoreToken}`;
    const remoteScript = `${remoteWorkDir}/backup.php`;
    const remoteBackupPath = `${remoteWorkDir}/archive.tar.gz`;

    await tracker.track({
      step: "Restore started",
      level: "info",
      detail: `backupId=${backupId} file_path=${backup.file_path} env=${environmentId}`,
    });

    // ── Retrieve stored DB credentials (required for cross-env restore; fallback otherwise) ──
    const isCrossRestore = backup.environment_id !== BigInt(environmentId);
    let myCnfPath: string | null = null;
    let storedCredsArgs = "";
    try {
      const storedCreds = await this.prisma.wpDbCredentials.findUnique({
        where: { environment_id: BigInt(environmentId) },
      });
      if (isCrossRestore && backup.type !== "files_only" && !storedCreds) {
        throw new UnrecoverableError(
          `Cross-environment restore aborted: target environment ${environmentId} has no stored DB credentials.`,
        );
      }
      if (storedCreds) {
        const dbName = this.encryption.decrypt(storedCreds.db_name_encrypted);
        const dbUser = this.encryption.decrypt(storedCreds.db_user_encrypted);
        const dbPass = this.encryption.decrypt(
          storedCreds.db_password_encrypted,
        );
        const dbHost = this.encryption.decrypt(storedCreds.db_host_encrypted);

        myCnfPath = await createRemoteMyCnf(
          executor,
          { dbUser, dbPassword: dbPass, dbHost, dbName },
          job.id ?? "default",
          "forge_restore",
        );
        storedCredsArgs = ` --mycnf=${shellQuote(myCnfPath)}`;
      }
    } catch (err) {
      if (err instanceof UnrecoverableError || isCrossRestore) {
        const msg = err instanceof Error ? err.message : String(err);
        const fatal = err instanceof UnrecoverableError
          ? err
          : new UnrecoverableError(
              `Cross-environment restore aborted: failed to load target DB credentials for env ${environmentId}: ${msg}`,
            );
        await tracker.fail(fatal, "Restore credential check");
        throw fatal;
      }
      this.logger.warn(
        `Could not load stored DB credentials for env ${environmentId}: ${err}`,
      );
    }

    let scriptMayBeRunning = false;
    const execTimeoutOpts = this.getExecTimeoutOptions();

    try {
      await this.checkCancelledOrThrow(tracker);
      await executor.execute(`mkdir -p -m 700 ${shellQuote(remoteWorkDir)}`);

      // ── Step A: Configure rclone ────────────────────────────────────────
      const configWritten = await this.rclone.writeConfig();
      if (!configWritten) {
        throw new Error(
          "Google Drive not configured — cannot restore a cloud backup.",
        );
      }

      // ── Step B: Push restore script via SFTP ────────────────────────────
      const pushStart = Date.now();
      await pushRemoteScript(
        executor,
        join(scriptsPath, "backup.php"),
        remoteScript,
      );
      await tracker.track({
        step: "Restore script uploaded",
        level: "info",
        durationMs: Date.now() - pushStart,
      });

      await this.checkCancelledOrThrow(tracker);

      // ── Step C: Stream archive directly from Google Drive → server ──────
      // Zero local temp files — rclone stdout is piped directly into SFTP.
      const totalBytes = backup.size_bytes ? Number(backup.size_bytes) : 0;
      if (totalBytes > 0) {
        await verifyRemoteAvailableSpace(
          executor,
          remoteWorkDir,
          Math.ceil(totalBytes * 1.1),
          "restore archive staging",
        );
      }
      let lastLoggedMb = 0;
      let lastCancelCheckMb = 0;
      let actualTransferredBytes = 0;

      await tracker.track({
        step: "Streaming archive from Google Drive to server",
        level: "info",
        detail: `${backup.file_path}${totalBytes > 0 ? ` (${Math.round(totalBytes / 1024 / 1024)} MB)` : ""}`,
      });
      await job.updateProgress({ value: 5, step: "Download stream started" });

      const { child: rcloneChild, stream: downloadStream } =
        this.rclone.downloadStream(backup.file_path!);

      // Attach all process + stream lifecycle listeners synchronously from start
      // so immediate spawn errors, signal kills (where exitCode stays null),
      // and early close events can never be missed or leak orphan processes.
      const rcloneStderrChunks: string[] = [];
      const onRcloneStderr = (chunk: Buffer) => {
        rcloneStderrChunks.push(chunk.toString());
      };
      rcloneChild.stderr?.on("data", onRcloneStderr);

      // Guard downloadStream against ERR_UNHANDLED_ERROR if rclone fails or
      // destroys the stream before sftpPutFromStream binds its own listener.
      const onDownloadStreamError = () => undefined;
      downloadStream.on("error", onDownloadStreamError);

      let rcloneClosed = false;
      let rejectRcloneFailure!: (err: Error) => void;
      const rcloneFailurePromise = new Promise<never>((_, rej) => {
        rejectRcloneFailure = rej;
      });
      rcloneFailurePromise.catch(() => undefined);

      const destroyDownloadStream = (err?: Error) => {
        const readable = downloadStream as { destroy?: (e?: Error) => void };
        if (typeof readable.destroy === "function") {
          try {
            readable.destroy(err);
          } catch (_) {
            // ignore
          }
        }
      };

      const rcloneExitPromise = new Promise<void>((resolve, reject) => {
        if (rcloneChild.exitCode !== null || rcloneChild.signalCode) {
          rcloneClosed = true;
          if (rcloneChild.signalCode || (rcloneChild.exitCode !== null && rcloneChild.exitCode !== 0)) {
            const earlyErr = new Error(
              rcloneChild.signalCode
                ? `rclone cat terminated by signal ${rcloneChild.signalCode}: ${rcloneStderrChunks.join("")}`
                : `rclone cat failed (exit ${rcloneChild.exitCode}): ${rcloneStderrChunks.join("")}`,
            );
            destroyDownloadStream(earlyErr);
            rejectRcloneFailure(earlyErr);
            reject(earlyErr);
          } else {
            resolve();
          }
          return;
        }

        const onError = (err: Error) => {
          rcloneClosed = true;
          rcloneChild.removeListener("close", onClose);
          destroyDownloadStream(err);
          rejectRcloneFailure(err);
          reject(err);
        };

        const onClose = (code: number | null, signal: NodeJS.Signals | null) => {
          rcloneClosed = true;
          rcloneChild.removeListener("error", onError);
          const finalSignal = signal ?? rcloneChild.signalCode ?? null;
          if (finalSignal || code !== 0) {
            const failErr = new Error(
              finalSignal
                ? `rclone cat terminated by signal ${finalSignal}: ${rcloneStderrChunks.join("")}`
                : `rclone cat failed (exit ${code}): ${rcloneStderrChunks.join("")}`,
            );
            destroyDownloadStream(failErr);
            rejectRcloneFailure(failErr);
            reject(failErr);
          } else {
            resolve();
          }
        };

        rcloneChild.once("error", onError);
        rcloneChild.once("close", onClose);
      });
      rcloneExitPromise.catch(() => undefined);

      const streamStart = Date.now();
      try {
        await Promise.race([
          executor.pushFileFromStream(
            remoteBackupPath,
            downloadStream,
            45 * 60 * 1000,
            async (bytesTransferred) => {
              actualTransferredBytes = bytesTransferred;
              const mb = Math.floor(bytesTransferred / (1024 * 1024));

              // Check for user cancellation every ~10 MB — responsive but
              // avoids a Redis round-trip on every SFTP chunk event.
              if (mb >= lastCancelCheckMb + 10) {
                lastCancelCheckMb = mb;
                if (await tracker.isCancelled(this.backupsQueue)) {
                  rcloneChild.kill("SIGTERM");
                  throw new UnrecoverableError("Cancelled by user");
                }
              }

              if (mb >= lastLoggedMb + 50) {
                lastLoggedMb = mb;
                const totalMb =
                  totalBytes > 0 ? Math.round(totalBytes / 1024 / 1024) : 0;
                const pct =
                  totalBytes > 0
                    ? Math.min(
                        75,
                        Math.floor(5 + (bytesTransferred / totalBytes) * 70),
                      )
                    : Math.min(75, 5 + Math.floor(mb / 10));

                await tracker.track({
                  step: "Streaming archive to server",
                  level: "info",
                  detail: `${mb} MB transferred${totalMb > 0 ? ` / ${totalMb} MB` : ""}`,
                  durationMs: Date.now() - streamStart,
                });
                await job.updateProgress({
                  value: pct,
                  step: `Streaming: ${mb} MB${totalMb > 0 ? ` / ${totalMb} MB` : ""}`,
                });
              }
            },
            0o600,
          ),
          rcloneFailurePromise,
        ]);

        // Ensure rclone itself exited cleanly (no late signal/non-zero after EOF)
        await rcloneExitPromise;
      } finally {
        rcloneChild.stderr?.removeListener("data", onRcloneStderr);
        if (!rcloneClosed && !rcloneChild.killed && rcloneChild.exitCode === null) {
          try {
            rcloneChild.kill("SIGTERM");
          } catch (_) {
            // ignore
          }
          destroyDownloadStream();
        }
        downloadStream.removeListener("error", onDownloadStreamError);
      }

      const remoteStatRes = await executor.execute(
        `stat -c%s ${shellQuote(remoteBackupPath)}`,
        { timeout: 15_000 },
      );
      if (remoteStatRes.code !== 0) {
        throw new Error(
          `Failed to stat uploaded restore archive on remote server: ${remoteStatRes.stderr}`,
        );
      }
      const remoteBytes = parseInt(remoteStatRes.stdout.trim(), 10);
      if (!Number.isFinite(remoteBytes) || remoteBytes <= 0) {
        throw new Error(
          "Uploaded restore archive is empty or unreadable on remote server",
        );
      }
      if (
        totalBytes > 0 &&
        (remoteBytes !== totalBytes ||
          (actualTransferredBytes > 0 && actualTransferredBytes !== totalBytes))
      ) {
        throw new Error(
          `Restore archive size mismatch: transferred ${remoteBytes} bytes (streamed ${actualTransferredBytes}), expected ${totalBytes} bytes`,
        );
      }

      const verifyTarRes = await executor.execute(
        `tar -tzf ${shellQuote(remoteBackupPath)} >/dev/null 2>&1`,
        { timeout: 120_000 },
      );
      if (verifyTarRes.code !== 0) {
        throw new Error(
          `Restore archive failed gzip/tar integrity verification before extract (exit ${verifyTarRes.code})`,
        );
      }

      await tracker.track({
        step: "Archive transferred & verified on server",
        level: "info",
        detail: `${remoteBytes} bytes — ${remoteBackupPath}`,
        durationMs: Date.now() - streamStart,
      });
      await job.updateProgress({
        value: 78,
        step: "Archive verified on server, starting restore",
      });

      // ── Step D: Execute restore script ──────────────────────────────────
      await this.checkCancelledOrThrow(tracker);

      const restorePhpBin = await resolveSitePhpBinary(executor, env.root_path, [
        "json",
      ]);

      // Ensure parent directory exists without mutating live docroot before staging succeeds (#14, #44)
      await executor
        .execute(`mkdir -p ${shellQuote(dirname(env.root_path))} 2>/dev/null || true`)
        .catch(() => {});

      const crossEnvArg = isCrossRestore ? " --cross-env" : "";
      const siteUrlArg = isCrossRestore ? ` --site-url=${shellQuote(env.url)}` : "";
      const restoreCmd = `${shellQuote(restorePhpBin)} ${shellQuote(remoteScript)} --restore${crossEnvArg} --type=${shellQuote(backup.type ?? "full")} --file=${shellQuote(remoteBackupPath)} --docroot=${shellQuote(env.root_path)} --staging-dir=${shellQuote(remoteWorkDir)}${storedCredsArgs}${siteUrlArg}`;
      const maskedCmd = myCnfPath
        ? restoreCmd.replace(myCnfPath, "/tmp/forge_restore_mycnf_***.cnf")
        : restoreCmd;

      await tracker.track({
        step: "Executing restore script",
        level: "info",
        command: maskedCmd,
        detail: `docroot=${env.root_path}`,
      });
      const execStart = Date.now();
      let result: ExecuteResult;
      try {
        result = await executor.execute(restoreCmd, execTimeoutOpts);
      } catch (execErr) {
        // SSH channel timeout or disconnect after restore started: the remote
        // script may still be extracting or importing. Never retry blindly or
        // delete the archive out from under a running restore process.
        scriptMayBeRunning = true;
        const msg = execErr instanceof Error ? execErr.message : String(execErr);
        throw new UnrecoverableError(
          `Restore script interrupted (${msg}) — state is indeterminate, manual verification required`,
        );
      }
      await tracker.trackCommand(
        "backup.php restore execution",
        maskedCmd,
        result,
        Date.now() - execStart,
      );

      if (result.indeterminate) {
        // Channel closed with a signal (missing numeric exit code) — outcome unknown.
        scriptMayBeRunning = true;
        throw new UnrecoverableError(
          `Restore script terminated by signal (${result.signal ?? "unknown"}) — state is indeterminate, manual verification required`,
        );
      }

      if (result.code !== 0) {
        throw new Error(
          `Restore failed (exit ${result.code}): ${result.stderr}`,
        );
      }

      // Require a valid structured JSON result from backup.php --restore (#59)
      // before proceeding to post-restore actions or reporting success.
      let parsedRestore: { status?: unknown; db_imported?: unknown } | null = null;
      try {
        parsedRestore = parseJsonObjectFromOutput<{
          status?: unknown;
          db_imported?: unknown;
        }>(result.stdout);
      } catch {
        parsedRestore = null;
      }
      if (
        !parsedRestore ||
        typeof parsedRestore !== "object" ||
        parsedRestore.status !== "restored" ||
        typeof parsedRestore.db_imported !== "boolean"
      ) {
        throw new UnrecoverableError(
          `Restore script exited 0 without a valid structured result (stdout: ${result.stdout.slice(0, 200) || "<empty>"}) — restore outcome unverified`,
        );
      }

      await tracker.track({
        step: parsedRestore.db_imported
          ? "Files + database restored"
          : "Files restored (no DB dump found)",
        level: "info",
        detail: `db_imported=${String(parsedRestore.db_imported)}`,
      });

      // ── Step D+: Post-mutation adaptation (never retry wipe+import if late stage fails, #20) ──
      try {
        if (backup.type !== "db_only") {
          await fixCyberPanelOwnership(executor, env.root_path, tracker, {
            preserveExecutable: true,
            preservePrivateFiles: true,
          });
        }

        // ── Step D++: Run URL search-replace if Cross-Environment Restore ──
        if (isCrossRestore) {
          const srcUrl = backup.environment?.url;
          const tgtUrl = env.url;

          if (srcUrl && tgtUrl && srcUrl !== tgtUrl) {
            await tracker.track({
              step: "Running cross-environment URL search-replace",
              level: "info",
              detail: `${srcUrl} → ${tgtUrl}`,
            });

            // Fetch target DB credentials
            const targetCreds = await this.prisma.wpDbCredentials.findUnique({
              where: { environment_id: BigInt(environmentId) },
            });

            if (
              targetCreds &&
              backup.type !== "files_only" &&
              parsedRestore.db_imported === true
            ) {
              const dbName = this.encryption.decrypt(targetCreds.db_name_encrypted);
              const dbUser = this.encryption.decrypt(targetCreds.db_user_encrypted);
              const dbPass = this.encryption.decrypt(targetCreds.db_password_encrypted);
              const dbHost = this.encryption.decrypt(targetCreds.db_host_encrypted);

              await runSerializedDbSearchReplace({
                executor,
                creds: { dbUser, dbPassword: dbPass, dbHost },
                dbName,
                sourceUrl: srcUrl,
                targetUrl: tgtUrl,
                jobId: job.id ?? "default",
                tmpTag: "restore",
                scriptsDir: scriptsPath,
                onLog: (entry) => tracker.track(entry),
              });
            }

            if (backup.type !== "db_only") {
              const contentPath = await detectContentDirectory(
                executor,
                env.root_path,
              );
              await replaceLiteralUrlInFiles(
                executor,
                contentPath,
                srcUrl,
                tgtUrl,
                (entry) => tracker.track(entry),
              );

              // Flush caches (isolate core commands from third-party plugins/themes)
              const wpCorePath = await resolveWpCorePath(
                executor,
                env.root_path,
              );
              const wpCli = await WpCliBuilder.create(executor, wpCorePath);
              await executor
                .execute(
                  wpCli.buildCommand("cache flush --skip-themes --skip-plugins"),
                )
                .catch(() => {});
              await executor
                .execute(
                  wpCli.buildCommand(
                    "rewrite flush --skip-themes --skip-plugins",
                  ),
                )
                .catch(() => {});
              const elementorActive = await executor
                .execute(
                  wpCli.buildCommand(
                    "plugin is-active elementor --skip-themes --skip-plugins",
                  ),
                )
                .catch(() => ({ code: 1, stdout: "", stderr: "" }));
              if (elementorActive.code === 0) {
                await executor
                  .execute(wpCli.buildCommand("elementor flush-css"))
                  .catch(() => {});
              }

              // Purge all builder and performance disk caches
              const restoreCacheDirs = [
                shellQuote(`${contentPath}/cache`),
                shellQuote(`${contentPath}/et-cache`),
                shellQuote(`${contentPath}/litespeed`),
                shellQuote(`${contentPath}/uploads/et-cache`),
                shellQuote(`${contentPath}/uploads/et_temp`),
                shellQuote(`${contentPath}/uploads/elementor/css`),
                shellQuote(`${contentPath}/uploads/bb-plugin/cache`),
                shellQuote(`${contentPath}/uploads/oxygen/css`),
                shellQuote(`${contentPath}/uploads/bricks/css`),
                shellQuote(`${contentPath}/uploads/fusion-styles`),
                shellQuote(`${contentPath}/uploads/cache`),
              ];
              await executor
                .execute(`rm -rf ${restoreCacheDirs.join(" ")} 2>/dev/null; true`)
                .catch(() => {});
            }
          }
        }
      } catch (postErr) {
        const msg = postErr instanceof Error ? postErr.message : String(postErr);
        throw new UnrecoverableError(
          `Post-restore adaptation failed after target mutation (not retrying to avoid re-wiping): ${msg}`,
        );
      }

      await job.updateProgress({
        value: 95,
        step: "Cleaning up remote temp files",
      });

      // ── Step E: Remote cleanup ──────────────────────────────────────────
      const cleanCmd = `rm -rf ${shellQuote(remoteWorkDir)}`;
      const cleanResult = await executor.execute(cleanCmd);
      await tracker.trackCommand(
        "Remote temp file cleanup",
        cleanCmd,
        cleanResult,
        0,
      );

      await tracker.track({ step: "Restore complete", level: "info" });
      await tracker.complete();
      await job.updateProgress({ value: 100, step: "Restore complete" });
    } catch (err) {
      await tracker.fail(err, "Backup restore");
      throw err;
    } finally {
      if (myCnfPath) {
        await cleanupRemoteMyCnf(executor, myCnfPath).catch(() => {});
      }
      await this.safeCleanupRemoteFiles(
        executor,
        job.id,
        remoteScript,
        [remoteWorkDir],
        scriptMayBeRunning,
      );
    }
  }

  // ── Scheduled backup ──────────────────────────────────────────────────────

  private async handleScheduled(
    job: Job,
    scheduleId: number,
    environmentId: number,
    type: string,
  ) {
    this.logger.log(
      `[${job.id}] Scheduled backup triggered: scheduleId=${scheduleId} env=${environmentId} type=${type}`,
    );

    // Guard: if the schedule was deleted from the DB or disabled, self-clean the orphaned scheduler
    const scheduleRecord = await this.prisma.backupSchedule.findUnique({
      where: { id: BigInt(scheduleId) },
    });
    if (!scheduleRecord || !scheduleRecord.enabled) {
      this.logger.warn(
        `[${job.id}] Schedule ${scheduleId} is disabled or no longer exists in DB — removing orphaned repeatable job and skipping`,
      );
      const orphanKey = `backup-schedule-${scheduleId}`;
      try {
        const removed = await removeBullScheduler(this.backupsQueue, orphanKey);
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

    // Guard: defer BEFORE creating Backup/JobExecution rows if another job or
    // Redis environment lock is already active on this environment.
    const activeJobCheck = await this.prisma.jobExecution.findFirst({
      where: {
        environment_id: BigInt(environmentId),
        queue_name: { in: [QUEUES.BACKUPS, QUEUES.SYNC] },
        status: { in: ["queued", "active"] },
      },
      select: { id: true, queue_name: true },
    });
    if (activeJobCheck || (await isEnvLockHeld(this.backupsQueue, environmentId))) {
      return this.deferJob(
        job,
        5 * 60 * 1_000,
        activeJobCheck
          ? `Deferring scheduled backup: active job found (execId=${activeJobCheck.id}, queue=${activeJobCheck.queue_name})`
          : `Deferring scheduled backup: env lock held (env=${environmentId})`,
      );
    }

    const lockHandle = await acquireEnvLock(
      this.backupsQueue,
      environmentId,
      String(job.id ?? scheduleId),
    );
    if (!lockHandle) {
      return this.deferJob(
        job,
        5 * 60 * 1_000,
        `Deferring scheduled backup: env lock already held (env=${environmentId})`,
      );
    }

    // Create the Backup and JobExecution rows while holding envLock
    const bullJobId = job.id ?? String(scheduleId);
    let backupId = 0;

    try {
      const exec = await this.prisma.jobExecution.create({
        data: {
          queue_name: QUEUES.BACKUPS,
          job_type: JOB_TYPES.BACKUP_SCHEDULED,
          bull_job_id: bullJobId,
          environment_id: BigInt(environmentId),
          status: "queued",
          payload: { scheduleId, environmentId, type } as object,
        },
      });

      const env = await this.prisma.environment.findUniqueOrThrow({
        where: { id: BigInt(environmentId) },
      });

      if (!env.google_drive_folder_id) {
        const tracker = await StepTracker.start(
          this.prisma,
          exec.id,
          this.logger,
          job,
        );
        const missingErr = new UnrecoverableError(
          `Environment ${environmentId} has no google_drive_folder_id configured`,
        );
        await tracker.fail(missingErr, "Scheduled backup pre-flight");
        await this.emitNotification("backup.failed", {
          environmentId,
          projectId: Number(env.project_id),
          backupType: type,
          error: missingErr.message,
        });
        this.logger.error(
          `[${job.id}] Scheduled backup aborted: no google_drive_folder_id on env ${environmentId}`,
        );
        throw missingErr;
      }

      const backup = await this.prisma.backup.create({
        data: {
          environment_id: BigInt(environmentId),
          job_execution_id: exec.id,
          type: type as "full" | "db_only" | "files_only",
          status: "pending",
        },
      });
      backupId = Number(backup.id);

      // Update schedule's last_run_at
      await this.prisma.backupSchedule
        .update({
          where: { id: BigInt(scheduleId) },
          data: { last_run_at: new Date() },
        })
        .catch((e) =>
          this.logger.warn(`Could not update schedule last_run_at: ${e}`),
        );

      const jobExecutionId = Number(exec.id);
      await this._runCreate(
        job,
        environmentId,
        type,
        jobExecutionId,
        backupId,
      );

      // Run retention cleanup after a successful scheduled backup (non-fatal)
      await this.cleanupRetention(
        environmentId,
        backupId,
        scheduleRecord.retention_count ?? null,
        scheduleRecord.retention_days ?? null,
      ).catch((err) =>
        this.logger.warn(
          `[${job.id}] Retention cleanup failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
    } catch (err) {
      if (!(err instanceof DelayedError) && backupId) {
        const msg = err instanceof Error ? err.message : String(err);
        await this.prisma.backup
          .update({
            where: { id: BigInt(backupId) },
            data: {
              status: "failed",
              error_message: msg,
              completed_at: new Date(),
            },
          })
          .catch(() => undefined);
      }
      throw err;
    } finally {
      await lockHandle.release();
    }
  }

  /**
   * Restore a Sync database safety dump (`*.sql` on Google Drive) directly via MySQL
   * without running backup.php's full docroot wipe and tar extraction.
   */
  private async handleRestoreSqlDump(
    job: Job,
    tracker: StepTracker,
    executor: ReturnType<typeof createRemoteExecutor>,
    backup: { id: bigint; file_path: string | null },
    environmentId: number,
  ): Promise<void> {
    const token = sanitizeJobToken(job.id);
    const remoteStageDir = `/tmp/forge_sql_restore_${token}`;
    const remoteSqlPath = `${remoteStageDir}/restore.sql`;
    let myCnfPath: string | null = null;

    try {
      await this.checkCancelledOrThrow(tracker);
      await executor.execute(`mkdir -p -m 700 ${shellQuote(remoteStageDir)}`);

      const configWritten = await this.rclone.writeConfig();
      if (!configWritten) {
        throw new Error(
          "Google Drive not configured — cannot restore a cloud SQL safety backup.",
        );
      }

      const storedCreds = await this.prisma.wpDbCredentials.findUnique({
        where: { environment_id: BigInt(environmentId) },
      });
      if (!storedCreds) {
        throw new Error(
          `Environment ${environmentId} has no stored DB credentials to restore SQL dump.`,
        );
      }
      const dbName = this.encryption.decrypt(storedCreds.db_name_encrypted);
      const dbUser = this.encryption.decrypt(storedCreds.db_user_encrypted);
      const dbPassword = this.encryption.decrypt(storedCreds.db_password_encrypted);
      const dbHost = this.encryption.decrypt(storedCreds.db_host_encrypted);

      await tracker.track({
        step: "Streaming SQL safety backup from Google Drive",
        level: "info",
        detail: backup.file_path ?? undefined,
      });

      const { child: rcloneChild, stream: downloadStream } =
        this.rclone.downloadStream(backup.file_path!);
      const rcloneStderrChunks: string[] = [];
      rcloneChild.stderr?.on("data", (chunk: Buffer) => {
        rcloneStderrChunks.push(chunk.toString());
      });
      const onDownloadError = () => undefined;
      downloadStream.on("error", onDownloadError);

      let rcloneClosed = false;
      let rejectRcloneFailure!: (err: Error) => void;
      const rcloneFailurePromise = new Promise<never>((_, rej) => {
        rejectRcloneFailure = rej;
      });
      rcloneFailurePromise.catch(() => undefined);

      const rcloneExitPromise = new Promise<void>((resolve, reject) => {
        if (rcloneChild.exitCode !== null || rcloneChild.signalCode) {
          rcloneClosed = true;
          if (rcloneChild.signalCode || (rcloneChild.exitCode !== null && rcloneChild.exitCode !== 0)) {
            const err = new Error(`rclone cat failed: ${rcloneStderrChunks.join("")}`);
            rejectRcloneFailure(err);
            reject(err);
          } else {
            resolve();
          }
          return;
        }
        rcloneChild.once("error", (err) => {
          rcloneClosed = true;
          rejectRcloneFailure(err);
          reject(err);
        });
        rcloneChild.once("close", (code, signal) => {
          rcloneClosed = true;
          if (signal || code !== 0) {
            const err = new Error(`rclone cat failed (exit ${code ?? signal}): ${rcloneStderrChunks.join("")}`);
            rejectRcloneFailure(err);
            reject(err);
          } else {
            resolve();
          }
        });
      });
      rcloneExitPromise.catch(() => undefined);

      try {
        await Promise.race([
          executor.pushFileFromStream(
            remoteSqlPath,
            downloadStream,
            45 * 60 * 1000,
            undefined,
            0o600,
          ),
          rcloneFailurePromise,
        ]);
        await rcloneExitPromise;
      } finally {
        if (!rcloneClosed && !rcloneChild.killed && rcloneChild.exitCode === null) {
          try {
            rcloneChild.kill("SIGTERM");
          } catch {
            // ignore
          }
        }
        downloadStream.removeListener("error", onDownloadError);
      }

      await this.checkCancelledOrThrow(tracker);

      myCnfPath = await createRemoteMyCnf(
        executor,
        { dbUser, dbPassword, dbHost },
        job.id ?? "restore",
        "forge_sql_restore",
      );

      const importCmd = buildMysqlCliCommand(
        "mysql",
        myCnfPath,
        `${shellQuote(dbName)} < ${shellQuote(remoteSqlPath)}`,
      );
      const importRes = await executor.execute(importCmd, { timeout: 20 * 60 * 1000 });
      if (importRes.code !== 0) {
        throw new Error(`mysql import failed (exit ${importRes.code}): ${importRes.stderr}`);
      }

      await tracker.track({
        step: "SQL safety backup restored",
        level: "info",
        detail: `database=${dbName}`,
      });
      await tracker.complete();
      await job.updateProgress({ value: 100, step: "Restore complete" });
    } catch (err) {
      await tracker.fail(err, "SQL backup restore");
      throw err;
    } finally {
      if (myCnfPath) await cleanupRemoteMyCnf(executor, myCnfPath).catch(() => undefined);
      await executor.execute(`rm -rf ${shellQuote(remoteStageDir)}`).catch(() => undefined);
    }
  }

  // ── Retention cleanup ─────────────────────────────────────────────────────

  /**
   * After a successful scheduled backup, prune older scheduled backups that
   * exceed the environment's retention policy. Only scheduled backups
   * (job_type = 'backup:scheduled') are considered — manual backups are never
   * auto-deleted. Runs non-fatally: failures are logged but do not fail the job.
   */
  private async cleanupRetention(
    environmentId: number,
    justCreatedBackupId: number,
    retentionCount: number | null,
    retentionDays: number | null,
  ): Promise<void> {
    if (!retentionCount && !retentionDays) return;

    // Fetch scheduled backups (including legacy records where job_type was omitted
    // but payload.scheduleId proves scheduled origin); never select manual backups.
    const rawCandidates = await this.prisma.backup.findMany({
      where: {
        environment_id: BigInt(environmentId),
        status: "completed",
        id: { not: BigInt(justCreatedBackupId) },
        jobExecution: {
          OR: [{ job_type: JOB_TYPES.BACKUP_SCHEDULED }, { job_type: null }],
        },
      },
      orderBy: { created_at: "desc" },
      select: {
        id: true,
        file_path: true,
        created_at: true,
        jobExecution: { select: { job_type: true, payload: true } },
      },
    });

    const scheduledBackups = rawCandidates.filter((b) => {
      const je = (b as { jobExecution?: { job_type: string | null; payload: unknown } | null }).jobExecution;
      if (je === undefined) return true;
      if (!je) return false;
      if (je.job_type === JOB_TYPES.BACKUP_SCHEDULED) return true;
      if (je.job_type == null && je.payload && typeof je.payload === "object") {
        return (je.payload as Record<string, unknown>).scheduleId != null;
      }
      return false;
    });

    const toDelete = new Set<bigint>();

    // Count limit: justCreated counts as 1. Keep (retentionCount - 1) from
    // the sorted list and mark the remainder for deletion.
    if (retentionCount && scheduledBackups.length >= retentionCount) {
      for (const b of scheduledBackups.slice(retentionCount - 1)) {
        toDelete.add(b.id);
      }
    }

    // Age limit: mark anything older than retentionDays for deletion.
    if (retentionDays) {
      const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
      for (const b of scheduledBackups) {
        if (b.created_at < cutoff) toDelete.add(b.id);
      }
    }

    if (toDelete.size === 0) return;

    this.logger.log(
      `[env ${environmentId}] Retention cleanup: removing ${toDelete.size} stale scheduled backup(s)`,
    );

    const fileBackedIds: bigint[] = [];
    const dbOnlyIds: bigint[] = [];
    for (const id of toDelete) {
      const b = scheduledBackups.find((sb) => sb.id === id);
      if (b?.file_path) {
        fileBackedIds.push(id);
      } else {
        dbOnlyIds.push(id);
      }
    }

    // Mark file-backed backups as 'deleting' BEFORE enqueueing so DB references remain
    // retryable until Drive confirms deletion (or confirms file already missing).
    if (fileBackedIds.length > 0) {
      await this.prisma.backup.updateMany({
        where: { id: { in: fileBackedIds } },
        data: { status: "deleting", error_message: null },
      });

      for (const id of fileBackedIds) {
        const b = scheduledBackups.find((sb) => sb.id === id);
        if (b?.file_path) {
          await this.backupsQueue.add(
            JOB_TYPES.BACKUP_DELETE_FILE,
            { filePath: b.file_path, backupId: Number(id) },
            { ...DEFAULT_JOB_OPTIONS, attempts: 5 },
          );
        }
      }
    }

    if (dbOnlyIds.length > 0) {
      await this.prisma.backup.deleteMany({
        where: { id: { in: dbOnlyIds } },
      });
    }
  }

  // ── Delete file ───────────────────────────────────────────────────────────

  private async handleDelete(filePath: string, backupId?: number, job?: Job) {
    if (!filePath) return;

    this.logger.log(`Deleting GDrive backup file: ${filePath}`);
    const configWritten = await this.rclone.writeConfig();

    if (!configWritten) {
      const msg = `No valid rclone config — cannot delete GDrive file: ${filePath}`;
      this.logger.error(msg);
      if (backupId) {
        const isFinalAttempt =
          job !== undefined &&
          typeof job.opts?.attempts === "number" &&
          job.attemptsMade + 1 >= job.opts.attempts;
        await this.prisma.backup
          .update({
            where: { id: BigInt(backupId) },
            data: {
              ...(isFinalAttempt ? { status: "failed" } : {}),
              error_message: msg,
            },
          })
          .catch(() => undefined);
      }
      throw new Error(msg);
    }

    try {
      await this.rclone.deleteFile(filePath);
      this.logger.log(`Deleted GDrive file: ${filePath}`);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Failed to delete GDrive file ${filePath}: ${errMsg}`);
      if (backupId) {
        const isFinalAttempt =
          job !== undefined &&
          typeof job.opts?.attempts === "number" &&
          job.attemptsMade + 1 >= job.opts.attempts;
        await this.prisma.backup
          .update({
            where: { id: BigInt(backupId) },
            data: {
              ...(isFinalAttempt ? { status: "failed" } : {}),
              error_message: `Google Drive deletion failed: ${errMsg}`,
            },
          })
          .catch(() => undefined);
      }
      throw err;
    }

    // Confirmed deleted (or verified already missing) — safe to remove DB reference
    if (backupId) {
      await this.prisma.backup
        .delete?.({ where: { id: BigInt(backupId) } })
        ?.catch(() => undefined);
    } else {
      await this.prisma.backup
        .deleteMany?.({ where: { file_path: filePath, status: "deleting" } })
        ?.catch(() => undefined);
    }
  }
}
