import { Processor, WorkerHost, InjectQueue } from "@nestjs/bullmq";
import { Logger, OnApplicationBootstrap } from "@nestjs/common";
import { Job, Queue } from "bullmq";
import { createRemoteExecutor } from "@bedrock-forge/remote-executor";
import {
  buildServerTelemetryProbeCommand,
  JOB_TYPES,
  parseServerTelemetryOutput,
  QUEUES,
  ServerTelemetryPollPayloadSchema,
} from "@bedrock-forge/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { SshKeyService } from "../../services/ssh-key.service";

const FAST_POLL_JOB_ID = "server-telemetry-fast-tick";
const FAST_POLL_EVERY_MS = 5 * 60 * 1_000;
const SLOW_POLL_JOB_ID = "server-telemetry-slow-tick";
const SLOW_POLL_EVERY_MS = 60 * 60 * 1_000;

const NON_CRITICAL_FAILED_UNIT_RE =
  /^(update-notifier|apt-daily|motd-news|man-db|fwupd|snapd\.|dpkg-db-backup|fstrim|logrotate|ua-timer|esm-cache|unattended-upgrades)/i;

@Processor(QUEUES.SERVERS, { concurrency: 4, lockDuration: 60_000 })
export class ServerTelemetryProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(ServerTelemetryProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sshKey: SshKeyService,
    @InjectQueue(QUEUES.SERVERS) private readonly serversQueue: Queue,
    @InjectQueue(QUEUES.NOTIFICATIONS)
    private readonly notificationsQueue: Queue,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.serversQueue.add(
      JOB_TYPES.SERVER_TELEMETRY_POLL,
      { includeSlowChecks: false },
      {
        repeat: { every: FAST_POLL_EVERY_MS },
        jobId: FAST_POLL_JOB_ID,
        removeOnComplete: 10,
        removeOnFail: 10,
      },
    );
    await this.serversQueue.add(
      JOB_TYPES.SERVER_TELEMETRY_POLL,
      { includeSlowChecks: true },
      {
        repeat: { every: SLOW_POLL_EVERY_MS },
        jobId: SLOW_POLL_JOB_ID,
        removeOnComplete: 5,
        removeOnFail: 5,
      },
    );
    // Initial full telemetry pass shortly after worker startup so servers have fresh OS/RAID/update metrics
    await this.serversQueue
      .add(
        JOB_TYPES.SERVER_TELEMETRY_POLL,
        { includeSlowChecks: true },
        {
          delay: 10_000,
          jobId: "server-telemetry-startup-warmup",
          removeOnComplete: true,
          removeOnFail: 5,
        },
      )
      .catch(() => {});
    this.logger.log(
      "Server telemetry poller registered (5m fast metrics, 60m updates/SMART)",
    );
  }

  async process(job: Job): Promise<{ polled: number }> {
    if (job.name !== JOB_TYPES.SERVER_TELEMETRY_POLL) {
      this.logger.warn(`Unknown servers queue job: ${job.name}`);
      return { polled: 0 };
    }

    const payload = ServerTelemetryPollPayloadSchema.parse(job.data ?? {});
    const includeSlow = Boolean(payload.includeSlowChecks);

    const servers = await this.prisma.server.findMany({
      where: payload.serverId ? { id: BigInt(payload.serverId) } : undefined,
    });

    let polled = 0;
    for (const server of servers) {
      const needsInitialSlow =
        server.os_name === null ||
        server.pending_updates === null ||
        server.smart_status === null;
      await this.pollSingleServer(server, includeSlow || needsInitialSlow);
      polled++;
    }

    await this.notifyCompletedMaintenanceWindows();
    return { polled };
  }

  private async pollSingleServer(
    server: {
      id: bigint;
      name: string;
      ip_address: string;
      ssh_port: number;
      ssh_user: string;
      ssh_private_key_encrypted: string | null;
      host_key_fingerprint: string | null;
      cpu_usage: number | null;
      uptime_seconds: number | null;
      raid_status: string | null;
      smart_status: string | null;
      pending_security_updates: number | null;
      reboot_required: boolean;
    },
    includeSlowChecks: boolean,
  ): Promise<void> {
    const serverId = Number(server.id);
    const t0 = Date.now();

    try {
      const sshConfig = await this.sshKey.getSshConfig(server);
      const executor = createRemoteExecutor(sshConfig);
      const cmd = buildServerTelemetryProbeCommand({
        includeSlowChecks,
        includeTopProcesses: false,
      });
      const res = await executor.execute(cmd, {
        timeout: includeSlowChecks ? 25_000 : 12_000,
      });
      const pingMs = Date.now() - t0;

      if (res.code !== 0 && !res.stdout.includes("===UPTIME===")) {
        throw new Error(
          res.stderr?.trim() || `Telemetry probe exited with code ${res.code}`,
        );
      }

      const now = new Date();
      const parsed = parseServerTelemetryOutput(res.stdout, now.getTime());

      await this.prisma.server.update({
        where: { id: server.id },
        data: {
          status: "online",
          os_name: parsed.os_name ?? undefined,
          kernel_version: parsed.kernel_version ?? undefined,
          ...(parsed.cyberpanel_version !== null
            ? { cyberpanel_version: parsed.cyberpanel_version }
            : {}),
          ols_version: parsed.ols_version ?? undefined,
          cpu_cores: parsed.cpu_cores,
          cpu_usage: parsed.cpu_usage,
          load_1m: parsed.load_average ? parsed.load_average[0] : null,
          memory_used_mb: parsed.memory_used_mb,
          memory_total_mb: parsed.memory_total_mb,
          swap_used_mb: parsed.swap_used_mb,
          swap_total_mb: parsed.swap_total_mb,
          disk_used_gb: parsed.disk_used_gb,
          disk_total_gb: parsed.disk_total_gb,
          uptime_seconds: parsed.uptime_seconds,
          last_reboot_at: parsed.last_reboot_at,
          reboot_required: parsed.reboot_required,
          ...(includeSlowChecks && parsed.pending_updates !== null
            ? {
                pending_updates: parsed.pending_updates,
                pending_security_updates: parsed.pending_security_updates ?? 0,
              }
            : {}),
          raid_status: parsed.raid_status,
          raid_detail: parsed.raid_detail,
          ...(includeSlowChecks && parsed.smart_status !== null
            ? { smart_status: parsed.smart_status }
            : {}),
          failed_services_count: parsed.failed_services_count,
          failed_services: parsed.failed_services,
          telemetry_updated_at: now,
        },
      });

      await this.prisma.serverMetric.create({
        data: {
          server_id: server.id,
          cpu_usage: parsed.cpu_usage,
          memory_used_mb: parsed.memory_used_mb,
          memory_total_mb: parsed.memory_total_mb,
          swap_used_mb: parsed.swap_used_mb,
          swap_total_mb: parsed.swap_total_mb,
          disk_used_gb: parsed.disk_used_gb,
          disk_total_gb: parsed.disk_total_gb,
          uptime_seconds: parsed.uptime_seconds,
          load_1m: parsed.load_average ? parsed.load_average[0] : null,
          load_5m: parsed.load_average ? parsed.load_average[1] : null,
          load_15m: parsed.load_average ? parsed.load_average[2] : null,
          ping_ms: pingMs,
        },
      });

      await this.evaluateTelemetryAlerts(server, parsed, includeSlowChecks, now);
    } catch (err: unknown) {
      this.logger.warn(
        `Telemetry poll failed for server ${server.name} (#${serverId}): ${err instanceof Error ? err.message : String(err)}`,
      );
      await this.prisma.server
        .update({
          where: { id: server.id },
          data: { status: "offline" },
        })
        .catch(() => {});
    }
  }

  private async evaluateTelemetryAlerts(
    previous: {
      id: bigint;
      name: string;
      ip_address: string;
      cpu_usage: number | null;
      uptime_seconds: number | null;
      raid_status: string | null;
      smart_status: string | null;
      pending_security_updates: number | null;
      reboot_required: boolean;
    },
    current: ReturnType<typeof parseServerTelemetryOutput>,
    includeSlowChecks: boolean,
    now: Date,
  ): Promise<void> {
    const serverId = Number(previous.id);

    // 1. Reboot detection (uptime reset by > 60s compared to last recorded snapshot)
    if (
      previous.uptime_seconds !== null &&
      current.uptime_seconds !== null &&
      current.uptime_seconds + 60 < previous.uptime_seconds
    ) {
      const recentWindowCount = await this.prisma.maintenanceWindow.count({
        where: {
          OR: [
            { server_id: previous.id },
            { resource_type: "server", resource_id: previous.id },
          ],
          ends_at: { gte: new Date(now.getTime() - 30 * 60_000) },
          starts_at: { lte: now },
        },
      });
      await this.enqueueNotification("server.rebooted", {
        serverId,
        serverName: previous.name,
        serverIp: previous.ip_address,
        previousUptimeSeconds: previous.uptime_seconds,
        uptimeSeconds: current.uptime_seconds,
        kernelVersion: current.kernel_version,
        failedServicesCount: current.failed_services_count,
        unexpected: recentWindowCount === 0,
      });
    }

    // 2. RAID / SMART hardware degradation — alert only on state transition
    // (avoids repeating the same alert every 6h while an already-known disk fault is awaiting swap).
    const effectiveSmart = current.smart_status ?? previous.smart_status;
    const raidNewlyDegraded =
      current.raid_status === "degraded" && previous.raid_status !== "degraded";
    const smartNewlyFailed =
      effectiveSmart === "failed" && previous.smart_status !== "failed";
    if (raidNewlyDegraded || smartNewlyFailed) {
      await this.enqueueNotification("server.hardware_degraded", {
        serverId,
        serverName: previous.name,
        serverIp: previous.ip_address,
        raidStatus: current.raid_status,
        smartStatus: effectiveSmart ?? "unknown",
        detail:
          current.raid_detail ??
          (effectiveSmart === "failed"
            ? "SMART disk health check reported FAILED"
            : "Degraded storage array detected"),
        cooldownMinutes: 24 * 60,
      });
    }

    // 3. Critical resource saturation or failed critical systemd services
    const criticalReasons: string[] = [];
    // Require sustained high CPU across two consecutive readings to ignore brief scan/backup spikes.
    if (
      current.cpu_usage !== null &&
      current.cpu_usage >= 92 &&
      previous.cpu_usage !== null &&
      previous.cpu_usage >= 92
    ) {
      criticalReasons.push(`CPU ${current.cpu_usage}% (sustained)`);
    }
    if (
      current.memory_used_mb !== null &&
      current.memory_total_mb !== null &&
      current.memory_total_mb > 0
    ) {
      const memPct = Math.round(
        (current.memory_used_mb / current.memory_total_mb) * 100,
      );
      if (memPct >= 92) {
        criticalReasons.push(
          `RAM ${memPct}% (${(current.memory_used_mb / 1024).toFixed(1)}/${(current.memory_total_mb / 1024).toFixed(1)} GB)`,
        );
      }
    }
    if (
      current.disk_used_gb !== null &&
      current.disk_total_gb !== null &&
      current.disk_total_gb > 0
    ) {
      const diskPct = Math.round(
        (current.disk_used_gb / current.disk_total_gb) * 100,
      );
      if (diskPct >= 90) {
        criticalReasons.push(
          `Disk ${diskPct}% (${current.disk_used_gb}/${current.disk_total_gb} GB)`,
        );
      }
    }
    const criticalFailedServices = current.failed_services.filter(
      (unit) => !NON_CRITICAL_FAILED_UNIT_RE.test(unit.trim()),
    );
    if (criticalFailedServices.length > 0) {
      criticalReasons.push(
        `Failed systemd units (${criticalFailedServices.length}): ${criticalFailedServices.slice(0, 3).join(", ")}`,
      );
    }

    if (criticalReasons.length > 0) {
      await this.enqueueNotification("server.resource_critical", {
        serverId,
        serverName: previous.name,
        serverIp: previous.ip_address,
        summary: criticalReasons.join(" · "),
        cooldownMinutes: 60,
      });
    }

    // 4. Pending security updates / reboot required transition
    if (includeSlowChecks) {
      const secCount = current.pending_security_updates ?? 0;
      const prevSecCount = previous.pending_security_updates ?? 0;
      const newlyRequiresAttention =
        (secCount > 0 && secCount > prevSecCount) ||
        (current.reboot_required && !previous.reboot_required);

      if (newlyRequiresAttention) {
        await this.enqueueNotification("server.updates_pending", {
          serverId,
          serverName: previous.name,
          serverIp: previous.ip_address,
          pendingUpdates: current.pending_updates ?? secCount,
          pendingSecurityUpdates: secCount,
          rebootRequired: current.reboot_required,
          cooldownMinutes: 24 * 60,
        });
      }
    }
  }

  private async notifyCompletedMaintenanceWindows(): Promise<void> {
    const now = new Date();
    const twoHoursAgo = new Date(now.getTime() - 2 * 3600_000);

    const endedWindows = await this.prisma.maintenanceWindow.findMany({
      where: {
        ends_at: { lte: now, gte: twoHoursAgo },
        completion_notified_at: null,
      },
      include: {
        server: true,
        environment: { include: { project: true } },
      },
      take: 25,
    });

    for (const win of endedWindows) {
      const claimed = await this.prisma.maintenanceWindow.updateMany({
        where: { id: win.id, completion_notified_at: null },
        data: { completion_notified_at: now },
      });
      if (claimed.count === 0) continue;

      const resolvedServer =
        win.server ??
        (win.resource_type === "server"
          ? await this.prisma.server.findUnique({
              where: { id: win.resource_id },
            })
          : null);

      if (resolvedServer) {
        const summaryParts = [
          `Status: ${resolvedServer.status.toUpperCase()}`,
          resolvedServer.kernel_version
            ? `Kernel: ${resolvedServer.kernel_version}`
            : null,
          resolvedServer.cyberpanel_version
            ? `CyberPanel: ${resolvedServer.cyberpanel_version}`
            : null,
          resolvedServer.failed_services_count !== null
            ? `Failed units: ${resolvedServer.failed_services_count}`
            : null,
          win.reason ? `Reason: ${win.reason}` : null,
        ].filter(Boolean);

        await this.enqueueNotification("maintenance.completed", {
          windowId: Number(win.id),
          resourceType: win.resource_type,
          resourceId: Number(win.resource_id),
          serverId: Number(resolvedServer.id),
          serverName: resolvedServer.name,
          targetName: `${resolvedServer.name} (${resolvedServer.ip_address})`,
          summary: summaryParts.join(" | "),
        });
      } else {
        const envLabel = win.environment
          ? `${win.environment.project.name} (${win.environment.type})`
          : `${win.resource_type} #${Number(win.resource_id)}`;
        await this.enqueueNotification("maintenance.completed", {
          windowId: Number(win.id),
          resourceType: win.resource_type,
          resourceId: Number(win.resource_id),
          ...(win.environment
            ? {
                environmentId: Number(win.environment.id),
                projectId: Number(win.environment.project_id),
              }
            : {}),
          targetName: envLabel,
          summary: win.reason
            ? `Completed maintenance (${win.reason}); monitoring and alerts resumed.`
            : "Scheduled maintenance window ended; monitoring and alerts resumed.",
        });
      }
    }
  }

  private async enqueueNotification(
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await this.notificationsQueue
      .add(
        JOB_TYPES.NOTIFICATION_SEND,
        { eventType, payload },
        { removeOnComplete: 100, removeOnFail: 100 },
      )
      .catch((err: unknown) => {
        this.logger.warn(
          `Failed to enqueue ${eventType} notification: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
  }
}
