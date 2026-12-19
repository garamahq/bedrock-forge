import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";

@Injectable()
export class MaintenanceRepository {
  constructor(private readonly prisma: PrismaService) {}

  async failInterruptedJobs(): Promise<{ count: number }> {
    return this.prisma.jobExecution.updateMany({
      where: { status: "active" },
      data: {
        status: "failed",
        last_error: "Process interrupted — forge was restarted",
        completed_at: new Date(),
      },
    });
  }

  async deleteExpiredTokens(now: Date): Promise<{ count: number }> {
    return this.prisma.refreshToken.deleteMany({
      where: {
        OR: [{ expires_at: { lt: now } }, { revoked_at: { not: null } }],
      },
    });
  }

  async deleteOldNotificationLogs(cutoff: Date): Promise<{ count: number }> {
    return this.prisma.notificationLog.deleteMany({
      where: { created_at: { lt: cutoff } },
    });
  }

  async deleteOldAuditLogs(cutoff: Date): Promise<{ count: number }> {
    return this.prisma.auditLog.deleteMany({
      where: { created_at: { lt: cutoff } },
    });
  }

  async deleteOldJobExecutions(cutoff: Date): Promise<{ count: number }> {
    return this.prisma.jobExecution.deleteMany({
      where: {
        status: { in: ["completed", "failed", "dead_letter"] },
        completed_at: { lt: cutoff },
      },
    });
  }

  async deleteOldUserNotifications(cutoff: Date): Promise<{ count: number }> {
    return this.prisma.userNotification.deleteMany({
      where: { created_at: { lt: cutoff } },
    });
  }

  async deleteOldSecurityScans(cutoff: Date): Promise<{ count: number }> {
    return this.prisma.securityScan.deleteMany({
      where: {
        created_at: { lt: cutoff },
        status: { in: ["completed", "failed", "pending"] },
      },
    });
  }

  async deleteOldLighthouseAudits(cutoff: Date): Promise<{ count: number }> {
    return this.prisma.lighthouseAudit.deleteMany({
      where: {
        created_at: { lt: cutoff },
        status: { in: ["completed", "failed", "queued"] },
      },
    });
  }

  async findMonitor(id: bigint): Promise<{
    id: bigint;
    enabled: boolean;
    environment?: { project?: { status: string } | null } | null;
  } | null> {
    return this.prisma.monitor.findUnique({
      where: { id },
      include: {
        environment: { select: { project: { select: { status: true } } } },
      },
    });
  }

  async findBackupSchedule(id: bigint): Promise<{
    id: bigint;
    enabled: boolean;
    environment?: { project?: { status: string } | null } | null;
  } | null> {
    return this.prisma.backupSchedule.findUnique({
      where: { id },
      include: {
        environment: { select: { project: { select: { status: true } } } },
      },
    });
  }

  async findPluginUpdateSchedule(id: bigint): Promise<{
    id: bigint;
    enabled: boolean;
    environment?: { project?: { status: string } | null } | null;
  } | null> {
    return this.prisma.pluginUpdateSchedule.findUnique({
      where: { id },
      include: {
        environment: { select: { project: { select: { status: true } } } },
      },
    });
  }

  async findSystemBackupSchedule(id: bigint): Promise<{
    id: bigint;
    enabled: boolean;
  } | null> {
    return this.prisma.systemBackupSchedule.findUnique({
      where: { id },
      select: { id: true, enabled: true },
    });
  }

  async findActiveMonitors(): Promise<
    Array<{ id: bigint; interval_seconds: number }>
  > {
    return this.prisma.monitor.findMany({
      where: {
        enabled: true,
        environment: { project: { status: { not: "archived" } } },
      },
      select: { id: true, interval_seconds: true },
    });
  }

  async findActiveBackupSchedules(): Promise<
    Array<{
      id: bigint;
      environment_id: bigint;
      type: string;
      frequency: string;
      hour: number;
      minute: number;
      day_of_week: number | null;
      day_of_month: number | null;
    }>
  > {
    return this.prisma.backupSchedule.findMany({
      where: {
        enabled: true,
        environment: { project: { status: { not: "archived" } } },
      },
      select: {
        id: true,
        environment_id: true,
        type: true,
        frequency: true,
        hour: true,
        minute: true,
        day_of_week: true,
        day_of_month: true,
      },
    });
  }

  async findActivePluginUpdateSchedules(): Promise<
    Array<{
      id: bigint;
      environment_id: bigint;
      frequency: string;
      hour: number;
      minute: number;
      day_of_week: number | null;
      day_of_month: number | null;
    }>
  > {
    return this.prisma.pluginUpdateSchedule.findMany({
      where: {
        enabled: true,
        environment: { project: { status: { not: "archived" } } },
      },
      select: {
        id: true,
        environment_id: true,
        frequency: true,
        hour: true,
        minute: true,
        day_of_week: true,
        day_of_month: true,
      },
    });
  }

  async findActiveSystemBackupSchedules(): Promise<
    Array<{
      id: bigint;
      frequency: string;
      hour: number;
      minute: number;
      day_of_week: number | null;
      day_of_month: number | null;
    }>
  > {
    return this.prisma.systemBackupSchedule.findMany({
      where: { enabled: true },
      select: {
        id: true,
        frequency: true,
        hour: true,
        minute: true,
        day_of_week: true,
        day_of_month: true,
      },
    });
  }
}
