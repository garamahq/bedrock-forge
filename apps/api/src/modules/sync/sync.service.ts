import { randomUUID } from "crypto";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import { QUEUES, JOB_TYPES, SYNC_JOB_OPTIONS } from "@bedrock-forge/shared";
import { Prisma } from "@prisma/client";
import { SyncCloneDto, SyncPushDto } from "./dto/sync.dto";
import { SyncRepository } from "./sync.repository";
import { JobOrchestratorService } from "../job-executions/job-orchestrator.service";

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
    payload: SyncCloneDto | SyncPushDto,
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

  async enqueueClone(dto: SyncCloneDto) {
    this.assertDistinctEnvironments(
      dto.sourceEnvironmentId,
      dto.targetEnvironmentId,
    );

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

  async enqueuePush(dto: SyncPushDto) {
    this.assertDistinctEnvironments(
      dto.sourceEnvironmentId,
      dto.targetEnvironmentId,
    );

    return this.enqueueSyncAtomically(JOB_TYPES.SYNC_PUSH, dto);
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
