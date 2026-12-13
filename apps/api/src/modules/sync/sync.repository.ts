import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { JOB_TYPES, QUEUES } from "@bedrock-forge/shared";

const MUTATING_JOB_FILTERS: Prisma.JobExecutionWhereInput[] = [
  { queue_name: { in: [QUEUES.SYNC, QUEUES.BACKUPS, QUEUES.PLUGIN_UPDATES, QUEUES.CUSTOM_PLUGINS] } },
  {
    job_type: {
      in: [
        JOB_TYPES.PLUGIN_MANAGE,
        JOB_TYPES.PROJECT_GIT_DEPLOY,
        JOB_TYPES.WP_CORE_UPDATE,
      ],
    },
  },
];

@Injectable()
export class SyncRepository {
  constructor(private readonly prisma: PrismaService) {}

  findEnvironmentById(id: number) {
    return this.prisma.environment.findUniqueOrThrow({
      where: { id: BigInt(id) },
      select: {
        id: true,
        type: true,
        url: true,
        root_path: true,
        google_drive_folder_id: true,
        protected_tables: true,
        protected_post_types: true,
        sql_protection_queries: true,
        server: {
          select: {
            id: true,
            name: true,
            ip_address: true,
            ssh_port: true,
            ssh_user: true,
          },
        },
        project: { select: { id: true, name: true, status: true } },
      },
    });
  }

  findLatestCompletedBackup(environmentId: bigint) {
    return this.prisma.backup.findFirst({
      where: {
        environment_id: environmentId,
        status: "completed",
      },
      orderBy: { completed_at: "desc" },
      select: {
        id: true,
        type: true,
        size_bytes: true,
        completed_at: true,
      },
    });
  }

  hasActiveJob(envId: bigint): Promise<boolean> {
    return this.prisma.jobExecution
      .findFirst({
        where: {
          environment_id: envId,
          status: { in: ["queued", "active"] },
          OR: MUTATING_JOB_FILTERS,
        },
        select: { id: true },
      })
      .then((r) => r !== null);
  }

  createJobExecution(data: {
    queue_name: string;
    job_type?: string;
    bull_job_id: string;
    environment_id: bigint;
  }) {
    return this.prisma.jobExecution.create({ data });
  }

  async createJobExecutionIfIdle(execData: {
    queue_name: string;
    job_type?: string;
    bull_job_id: string;
    environment_id: bigint;
    payload?: Prisma.InputJsonObject;
  }): Promise<Awaited<
    ReturnType<PrismaService["jobExecution"]["create"]>
  > | null> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${execData.environment_id})`;

      const existing = await tx.jobExecution.findFirst({
        where: {
          environment_id: execData.environment_id,
          status: { in: ["queued", "active"] },
          OR: MUTATING_JOB_FILTERS,
        },
        select: { id: true },
      });
      if (existing) {
        return null;
      }

      return tx.jobExecution.create({ data: execData });
    });
  }

  findJobExecutionById(id: bigint) {
    return this.prisma.jobExecution.findUnique({ where: { id } });
  }

  async cancelJobExecutionIfActive(
    id: bigint,
    error: string,
  ): Promise<boolean> {
    const result = await this.prisma.jobExecution.updateMany({
      where: { id, status: "active" },
      data: {
        status: "failed",
        last_error: error,
        completed_at: new Date(),
      },
    });
    return result.count > 0;
  }

  async cancelQueuedJobExecution(
    id: bigint,
    error: string,
  ): Promise<boolean> {
    const result = await this.prisma.jobExecution.updateMany({
      where: { id, status: "queued" },
      data: {
        status: "failed",
        last_error: error,
        completed_at: new Date(),
      },
    });
    return result.count > 0;
  }

  updateJobExecution(
    id: bigint,
    data: {
      status?: "queued" | "active" | "completed" | "failed" | "dead_letter";
      last_error?: string;
      completed_at?: Date;
    },
  ) {
    return this.prisma.jobExecution.update({ where: { id }, data });
  }
}

