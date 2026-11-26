import { Processor, WorkerHost, InjectQueue } from "@nestjs/bullmq";
import { Logger } from "@nestjs/common";
import { Job, Queue, UnrecoverableError } from "bullmq";
import { mkdir, rm, readFile, stat, statfs } from "fs/promises";
import { randomBytes } from "crypto";
import { StepTracker } from "../../services/step-tracker";
import { join, dirname } from "path";
import { PrismaService } from "../../prisma/prisma.service";
import { RcloneService } from "../../services/rclone.service";
import { SshKeyService } from "../../services/ssh-key.service";
import { EncryptionService } from "../../encryption/encryption.service";
import { createRemoteExecutor } from "@bedrock-forge/remote-executor";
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
} from "@bedrock-forge/shared";
import { ConfigService } from "@nestjs/config";
import {
  fixCyberPanelOwnership,
  shellQuote,
  pushRemoteScript,
  createRemoteMyCnf,
  cleanupRemoteMyCnf,
  WpCliBuilder,
  resolveSitePhpBinary,
} from "../../utils/processor-utils";
import {
  detectContentDirectory,
  replaceLiteralUrlInFiles,
  runSerializedDbSearchReplace,
} from "../../utils/url-replace.utils";

const STAGING_DIR = "/tmp/forge-backups";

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

  // ── Create ────────────────────────────────────────────────────────────────

  private async handleCreate(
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

    try {
      const foundEnv = await this.prisma.environment.findUniqueOrThrow({
        where: { id: BigInt(environmentId) },
        include: { server: true, project: true },
      });
      env = foundEnv;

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

      // Mark the pre-created Backup row as running
      await this.prisma.backup.update({
        where: { id: BigInt(backupId) },
        data: { status: "running", started_at: new Date() },
      });

      await executor.execute(`mkdir -p -m 700 ${shellQuote(remoteWorkDir)}`);
      if (safeStagingDir) {
        await executor.execute(`mkdir -p -m 700 ${shellQuote(safeStagingDir)}`);
      }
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
        const result = await executor.execute(phpCmd, {
          timeout: 20 * 60 * 1000,
        });
        await tracker.trackCommand(
          "backup.php execution",
          maskedCmd,
          result,
          Date.now() - execStart,
        );

        if (result.code !== 0) {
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
      await executor.pullFileToPath(
        remoteOutput,
        localFile,
        undefined,
        (bytes) => {
          const mb = Math.floor(bytes / (1024 * 1024));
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
      const headerBuf = await readFile(localFile);
      if (headerBuf.length < 2 || headerBuf[0] !== 0x1f || headerBuf[1] !== 0x8b) {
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
      // Attempt remote cleanup even on failure so temp files do not accumulate
      await executor
        .execute(`rm -rf ${shellQuote(remoteWorkDir)} ${shellQuote(remoteOutput)}`)
        .catch((e) =>
          this.logger.warn(
            `[${job.id}] Remote cleanup on failure failed: ${e}`,
          ),
        );
      // Always remove local staging dir — prevents large .tar.gz files
      // accumulating in /tmp/forge-backups/ across failed or retried jobs.
      await rm(localFile, { force: true }).catch(() => undefined);
      await rm(localStagingDir, { recursive: true, force: true }).catch(
        () => undefined,
      );
      await tracker.fail(err, "Backup create");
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

    // ── Retrieve stored DB credentials (fallback for backup.php --restore) ──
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
          "forge_restore",
        );
        storedCredsArgs = ` --mycnf=${shellQuote(myCnfPath)}`;
      }
    } catch (err) {
      this.logger.warn(
        `Could not load stored DB credentials for env ${environmentId}: ${err}`,
      );
    }

    try {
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

      // Collect rclone stderr for error reporting
      const rcloneStderrChunks: string[] = [];
      rcloneChild.stderr?.on("data", (chunk: Buffer) => {
        rcloneStderrChunks.push(chunk.toString());
      });

      const streamStart = Date.now();
      await executor.pushFileFromStream(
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
              throw new Error("Cancelled by user");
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
      );

      // Verify rclone exited cleanly after stdout closed
      await new Promise<void>((resolve, reject) => {
        if (rcloneChild.exitCode !== null) {
          // Already exited
          if (rcloneChild.exitCode !== 0) {
            reject(
              new Error(
                `rclone cat failed (exit ${rcloneChild.exitCode}): ${rcloneStderrChunks.join("")}`,
              ),
            );
          } else {
            resolve();
          }
          return;
        }
        rcloneChild.on("close", (code) => {
          if (code !== 0) {
            reject(
              new Error(
                `rclone cat failed (exit ${code}): ${rcloneStderrChunks.join("")}`,
              ),
            );
          } else {
            resolve();
          }
        });
        rcloneChild.on("error", reject);
      });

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
      if (await tracker.isCancelled(this.backupsQueue)) {
        throw new Error("Cancelled by user");
      }

      const restorePhpBin = await resolveSitePhpBinary(executor, env.root_path, [
        "json",
      ]);

      // Proactively unlock any immutable attributes and grant write permissions using root SSH
      await executor
        .execute(
          `mkdir -p ${shellQuote(dirname(env.root_path))} 2>/dev/null || true; chattr -R -i -a ${shellQuote(env.root_path)} 2>/dev/null || true; chmod -R u+w ${shellQuote(env.root_path)} 2>/dev/null || true; find ${shellQuote(env.root_path)} -type d -exec chmod 755 {} + 2>/dev/null || true; find ${shellQuote(env.root_path)} -type f -exec chmod 644 {} + 2>/dev/null || true`,
        )
        .catch(() => {});

      const isCrossRestore = backup.environment_id !== BigInt(environmentId);
      const siteUrlArg = isCrossRestore ? ` --site-url=${shellQuote(env.url)}` : "";
      const restoreCmd = `${shellQuote(restorePhpBin)} ${shellQuote(remoteScript)} --restore --file=${shellQuote(remoteBackupPath)} --docroot=${shellQuote(env.root_path)} --staging-dir=${shellQuote(remoteWorkDir)}${storedCredsArgs}${siteUrlArg}`;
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
      const result = await executor.execute(restoreCmd, {
        timeout: 20 * 60 * 1000,
      });
      await tracker.trackCommand(
        "backup.php restore execution",
        maskedCmd,
        result,
        Date.now() - execStart,
      );

      if (result.code !== 0) {
        throw new Error(
          `Restore failed (exit ${result.code}): ${result.stderr}`,
        );
      }

      // Parse result to log db_imported status
      try {
        const parsed = parseJsonObjectFromOutput<{ db_imported?: boolean }>(
          result.stdout,
        );
        await tracker.track({
          step: parsed.db_imported
            ? "Files + database restored"
            : "Files restored (no DB dump found)",
          level: "info",
          detail: `db_imported=${String(parsed.db_imported ?? false)}`,
        });
      } catch {
        // Non-fatal — log raw output
        await tracker.track({
          step: "Restore script completed",
          level: "info",
        });
      }

      // ── Step D+: Fix file ownership ─────────────────────────────────────
      await fixCyberPanelOwnership(executor, env.root_path, tracker);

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

          if (targetCreds && backup.type !== "files_only") {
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

            // Flush caches
            const wpCli = await WpCliBuilder.create(executor, env.root_path);
            await executor
              .execute(wpCli.buildCommand("cache flush"))
              .catch(() => {});
            await executor
              .execute(wpCli.buildCommand("rewrite flush"))
              .catch(() => {});
            await executor
              .execute(wpCli.buildCommand("elementor flush-css"))
              .catch(() => {});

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
      await executor
        .execute(`rm -rf ${shellQuote(remoteWorkDir)}`)
        .catch((e) =>
          this.logger.warn(
            `[${job.id}] Remote cleanup on failure failed: ${e}`,
          ),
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
        await this.backupsQueue.removeJobScheduler?.(orphanKey);
        const repeatableJobs = await this.backupsQueue.getRepeatableJobs();
        for (const rj of repeatableJobs) {
          if (rj.id === orphanKey || rj.key?.includes(orphanKey)) {
            await this.backupsQueue.removeRepeatableByKey(rj.key);
            this.logger.log(
              `[${job.id}] Removed orphaned repeatable job: ${rj.key}`,
            );
          }
        }
      } catch (cleanupErr) {
        this.logger.warn(
          `[${job.id}] Could not remove orphaned repeatable job: ${cleanupErr}`,
        );
      }
      return;
    }

    const bullJobId = job.id ?? String(scheduleId);

    // Persist job_type so environment retention cleanup identifies scheduled backups reliably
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

    const tracker = await StepTracker.start(
      this.prisma,
      exec.id,
      this.logger,
      job,
    );

    let backupId: number | undefined;
    try {
      const env = await this.prisma.environment.findUniqueOrThrow({
        where: { id: BigInt(environmentId) },
      });

      if (!env.google_drive_folder_id) {
        const missingErr = new UnrecoverableError(
          `Environment ${environmentId} has no google_drive_folder_id configured`,
        );
        await tracker.fail(missingErr, "Scheduled backup pre-flight");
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

      // Delegate to the standard create flow
      const jobExecutionId = Number(exec.id);
      await this.handleCreate(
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
      const msg = err instanceof Error ? err.message : String(err);
      if (backupId !== undefined) {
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
      await tracker.fail(err, "Scheduled backup").catch(() => undefined);
      throw err;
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
    const remoteSqlPath = `/tmp/forge_restore_${job.id}.sql`;
    let myCnfPath: string | null = null;

    try {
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

      await executor.pushFileFromStream(remoteSqlPath, downloadStream, 45 * 60 * 1000);
      await executor.execute(`chmod 600 ${shellQuote(remoteSqlPath)}`).catch(() => {});

      await new Promise<void>((resolve, reject) => {
        if (rcloneChild.exitCode !== null) {
          if (rcloneChild.exitCode !== 0) {
            reject(new Error(`rclone cat failed (exit ${rcloneChild.exitCode}): ${rcloneStderrChunks.join("")}`));
          } else {
            resolve();
          }
          return;
        }
        rcloneChild.on("close", (code) => {
          if (code !== 0) {
            reject(new Error(`rclone cat failed (exit ${code}): ${rcloneStderrChunks.join("")}`));
          } else {
            resolve();
          }
        });
        rcloneChild.on("error", reject);
      });

      myCnfPath = await createRemoteMyCnf(
        executor,
        { dbUser, dbPassword, dbHost },
        job.id ?? "restore",
        "forge_sql_restore",
      );

      const importCmd = `mysql --defaults-extra-file=${shellQuote(myCnfPath)} ${shellQuote(dbName)} < ${shellQuote(remoteSqlPath)}`;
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
      await executor.execute(`rm -f ${shellQuote(remoteSqlPath)}`).catch(() => undefined);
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
