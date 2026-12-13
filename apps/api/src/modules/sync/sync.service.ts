import { randomUUID } from "crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import {
  QUEUES,
  JOB_TYPES,
  ROLES,
  SYNC_JOB_OPTIONS,
} from "@bedrock-forge/shared";
import { Prisma } from "@prisma/client";
import { SyncCloneDto, SyncPushDto, SyncUpdatesDto } from "./dto/sync.dto";
import { SyncRepository } from "./sync.repository";
import { JobOrchestratorService } from "../job-executions/job-orchestrator.service";

export interface SyncEnqueueResult {
  jobExecutionId: number;
  jobId: string | undefined;
  bullJobId?: string;
}

@Injectable()
export class SyncService {
  constructor(
    private readonly repo: SyncRepository,
    private readonly jobOrchestrator: JobOrchestratorService,
    @InjectQueue(QUEUES.SYNC) private readonly queue: Queue,
  ) {}

  private assertDistinctEnvironments(
    sourceEnvironmentId: number,
    targetEnvironmentId: number,
  ): void {
    if (sourceEnvironmentId === targetEnvironmentId) {
      throw new BadRequestException(
        "Source and target environments cannot be the same.",
      );
    }
  }

  private async enqueueSyncAtomically(
    jobType: string,
    payload: SyncCloneDto | SyncPushDto | SyncUpdatesDto,
  ) {
    if (typeof this.repo.createJobExecutionIfIdle === "function") {
      const bullJobId = randomUUID();
      const exec = await this.repo.createJobExecutionIfIdle({
        queue_name: QUEUES.SYNC,
        job_type: jobType,
        bull_job_id: bullJobId,
        environment_id: BigInt(payload.targetEnvironmentId),
        payload: { ...payload } as unknown as Prisma.InputJsonObject,
      });
      if (!exec) {
        throw new BadRequestException(
          "An active sync or backup job is already running for the target environment.",
        );
      }

      const jobExecutionId = Number(exec.id);
      try {
        const job = await this.queue.add(
          jobType,
          { ...payload, jobExecutionId },
          { ...SYNC_JOB_OPTIONS, jobId: bullJobId },
        );
        return { jobExecutionId, jobId: job.id, bullJobId };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        await this.repo.updateJobExecution(exec.id, {
          status: "failed",
          last_error: errMsg,
          completed_at: new Date(),
        });
        throw err;
      }
    }

    const hasActive = await this.repo.hasActiveJob(
      BigInt(payload.targetEnvironmentId),
    );
    if (hasActive) {
      throw new BadRequestException(
        "An active sync or backup job is already running for the target environment.",
      );
    }

    return this.jobOrchestrator.enqueue({
      queue: this.queue,
      queueName: QUEUES.SYNC,
      jobType,
      payload,
      environmentId: payload.targetEnvironmentId,
      jobOptions: SYNC_JOB_OPTIONS,
    });
  }

  /**
   * Skipping the pre-sync safety backup can irreversibly destroy the target
   * database, so only admins may request it. The request itself is recorded
   * by the global AuditInterceptor.
   */
  private assertCanSkipSafetyBackup(
    skipSafetyBackup: boolean | undefined,
    actorRoles: readonly string[] | undefined,
  ): void {
    if (!skipSafetyBackup) return;
    if (!actorRoles?.includes(ROLES.ADMIN)) {
      throw new ForbiddenException(
        "Only administrators can skip the safety backup before a sync.",
      );
    }
  }

  async enqueueClone(
    dto: SyncCloneDto,
    actorRoles?: readonly string[],
  ): Promise<SyncEnqueueResult> {
    this.assertDistinctEnvironments(
      dto.sourceEnvironmentId,
      dto.targetEnvironmentId,
    );
    this.assertCanSkipSafetyBackup(dto.skipSafetyBackup, actorRoles);

    if (typeof this.repo.createJobExecutionIfIdle !== "function") {
      const hasActive = await this.repo.hasActiveJob(
        BigInt(dto.targetEnvironmentId),
      );
      if (hasActive) {
        throw new BadRequestException(
          "An active sync or backup job is already running for the target environment.",
        );
      }
    }

    // Validate target environment has a Google Drive folder configured.
    // Sync overwrites the target DB; a safety backup to GDrive is mandatory.
    // skipSafetyBackup bypasses this check — the user explicitly accepts the risk.
    if (!dto.skipSafetyBackup) {
      const targetEnv = await this.repo.findEnvironmentById(
        dto.targetEnvironmentId,
      );
      if (!targetEnv.google_drive_folder_id) {
        throw new BadRequestException(
          "Target environment has no Google Drive folder configured. " +
            "A safety backup is required before sync. " +
            "Set a Google Drive folder on the target environment first.",
        );
      }
    }

    return this.enqueueSyncAtomically(JOB_TYPES.SYNC_CLONE, dto);
  }

  async enqueuePush(
    dto: SyncPushDto,
    actorRoles?: readonly string[],
  ): Promise<SyncEnqueueResult> {
    this.assertDistinctEnvironments(
      dto.sourceEnvironmentId,
      dto.targetEnvironmentId,
    );
    this.assertCanSkipSafetyBackup(dto.skipSafetyBackup, actorRoles);

    const targetEnv = await this.repo.findEnvironmentById(
      dto.targetEnvironmentId,
    );
    if (targetEnv.project.status === "archived") {
      throw new BadRequestException(
        "Project is archived — mutating operations are disabled.",
      );
    }

    const scope = dto.scope ?? "both";
    if (
      scope !== "files" &&
      !dto.skipSafetyBackup &&
      !targetEnv.google_drive_folder_id
    ) {
      throw new BadRequestException(
        "Target environment has no Google Drive folder configured. " +
          "A safety backup is required before database sync unless an administrator enables skipSafetyBackup.",
      );
    }

    return this.enqueueSyncAtomically(JOB_TYPES.SYNC_PUSH, dto);
  }

  async enqueueUpdatesSync(
    dto: SyncUpdatesDto,
    actorRoles?: readonly string[],
  ): Promise<SyncEnqueueResult> {
    this.assertDistinctEnvironments(
      dto.sourceEnvironmentId,
      dto.targetEnvironmentId,
    );

    const includeCore = dto.includeCore ?? false;
    const pluginSlugs = dto.pluginSlugs ?? [];
    const themeSlugs = dto.themeSlugs ?? [];

    if (
      dto.mode === "selective" &&
      !includeCore &&
      pluginSlugs.length === 0 &&
      themeSlugs.length === 0
    ) {
      throw new BadRequestException(
        "Selective updates sync requires WordPress Core or at least one plugin or theme.",
      );
    }

    const mayRunCoreDbUpgrade = dto.mode === "lockfile" || includeCore;
    if (dto.skipSafetyBackup) {
      this.assertCanSkipSafetyBackup(dto.skipSafetyBackup, actorRoles);
    }

    const targetEnv = await this.repo.findEnvironmentById(
      dto.targetEnvironmentId,
    );
    if (targetEnv.project.status === "archived") {
      throw new BadRequestException(
        "Project is archived — mutating operations are disabled.",
      );
    }

    if (
      mayRunCoreDbUpgrade &&
      !dto.skipSafetyBackup &&
      !targetEnv.google_drive_folder_id
    ) {
      throw new BadRequestException(
        "Target environment has no Google Drive folder configured. " +
          "A DB safety backup is required when WordPress Core may be updated unless an administrator enables skipSafetyBackup.",
      );
    }

    const normalized: SyncUpdatesDto = {
      sourceEnvironmentId: dto.sourceEnvironmentId,
      targetEnvironmentId: dto.targetEnvironmentId,
      mode: dto.mode,
      includeCore,
      pluginSlugs,
      themeSlugs,
      skipSafetyBackup: Boolean(dto.skipSafetyBackup),
      removeTargetOnly: Boolean(dto.removeTargetOnly),
    };

    return this.enqueueSyncAtomically(JOB_TYPES.SYNC_UPDATES, normalized);
  }

  async cancelJobExecution(id: number) {
    const exec = await this.repo.findJobExecutionById(BigInt(id));
    if (!exec) throw new NotFoundException(`JobExecution ${id} not found`);
    if (exec.status !== "active" && exec.status !== "queued") {
      throw new BadRequestException(
        `Job execution ${id} is not active or queued (status: ${exec.status})`,
      );
    }

    if (exec.status === "queued") {
      const bullJob = await this.queue.getJob?.(exec.bull_job_id);
      const state = bullJob ? await bullJob.getState?.() : null;
      if (state !== "active") {
        await bullJob?.remove?.().catch(() => undefined);
        const cancelled = await this.repo.cancelQueuedJobExecution(
          BigInt(id),
          "Cancelled by user before start",
        );
        if (!cancelled) {
          throw new ConflictException(
            `Job execution ${id} transitioned state before queued cancellation could be applied.`,
          );
        }
        return { cancelled: true };
      }
    }

    const client = await this.queue.client;
    await client.set(`forge:cancel:${exec.bull_job_id}`, "1", { EX: 3600 });

    // Optimistically mark as failed if still active; prevents overwriting completed status in a race.
    await this.repo.cancelJobExecutionIfActive(BigInt(id), "Cancelled by user");

    return { cancelled: true };
  }
}
