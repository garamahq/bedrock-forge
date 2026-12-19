import { Injectable, Logger, Optional } from "@nestjs/common";
import { InjectQueue } from "@nestjs/bullmq";
import type { Queue } from "bullmq";
import { QUEUES } from "@bedrock-forge/shared";
import { PrismaService } from "../../prisma/prisma.service";

export type NotificationSeverity = "critical" | "high" | "medium" | "low";

export interface ResourceAlertState {
  status: "OPEN" | "RESOLVED";
  lastEventType: string;
  lastAlertAt: number;
}

export interface DigestEntry {
  eventType: string;
  severity: NotificationSeverity;
  payload: Record<string, unknown>;
  recordedAt: string;
}

export interface RoutingDecision {
  deliver: boolean;
  suppressedReason?: "maintenance_window" | "cooldown" | "digest_buffered";
  isRecovery: boolean;
  severity: NotificationSeverity;
  resourceKey: string | null;
}

const DEFAULT_COOLDOWN_MINUTES = 15;

const FAILURE_EVENT_TO_GROUP: Record<string, string> = {
  "backup.failed": "backup",
  "sync.failed": "sync",
  "plugin-update.failed": "plugin-update",
  "monitor.down": "monitor",
  "monitor.degraded": "monitor",
  "monitor.dns_failed": "monitor",
  "domain.expiring": "domain",
  "security.critical_found": "security",
  "security.high_found": "security",
  "security.attack_detected": "security-attack",
  "security.incident_detected": "security-incident",
  "security.watcher_offline": "security-watcher",
  "security.wpscan_key_warning": "security-wpscan-key",
  "server.resource_critical": "server-resource",
  "server.hardware_degraded": "server-hardware",
  "server.updates_pending": "server-updates",
};

const RECOVERY_EVENT_TO_GROUP: Record<string, string> = {
  "backup.completed": "backup",
  "sync.completed": "sync",
  "plugin-update.completed": "plugin-update",
  "monitor.up": "monitor",
  "security.scan_completed": "security",
  "security.finding_resolved": "security",
};

const IMMEDIATE_EVENTS = new Set<string>([
  "backup.failed",
  "sync.failed",
  "plugin-update.failed",
  "monitor.down",
  "monitor.up",
  "monitor.degraded",
  "monitor.dns_failed",
  "monitor.ssl_expiry",
  "domain.expiring",
  "invoice.overdue",
  "security.critical_found",
  "security.high_found",
  "security.attack_detected",
  "security.webshell_detected",
  "security.incident_detected",
  "security.watcher_offline",
  "security.baseline_drift",
  "security.process_anomaly",
  "security.ssh_failed_login_spike",
  "security.new_ssh_key",
  "security.new_privileged_user",
  "security.finding_resolved",
  "security.wpscan_key_warning",
  "server.rebooted",
  "server.updates_pending",
  "server.resource_critical",
  "server.hardware_degraded",
  "maintenance.completed",
]);

function readPositiveId(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.trunc(value);
  }
  if (typeof value === "string" && /^\d+$/.test(value) && Number(value) > 0) {
    return Number(value);
  }
  return null;
}

@Injectable()
export class NotificationRoutingService {
  private readonly logger = new Logger(NotificationRoutingService.name);
  private readonly resourceStates = new Map<string, ResourceAlertState>();
  private readonly digestBuffer: DigestEntry[] = [];

  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    @InjectQueue(QUEUES.NOTIFICATIONS)
    private readonly notifQueue?: Queue,
  ) {}

  private async readResourceState(
    resourceKey: string,
  ): Promise<ResourceAlertState | undefined> {
    const inMem = this.resourceStates.get(resourceKey);
    if (!this.notifQueue?.client) return inMem;
    try {
      const redis = (await this.notifQueue.client) as unknown as {
        get?: (k: string) => Promise<string | null>;
      } | null;
      if (typeof redis?.get !== "function") return inMem;
      const raw = await redis.get(`forge:notif:state:${resourceKey}`);
      if (!raw) return inMem;
      const parsed = JSON.parse(raw) as ResourceAlertState;
      if (
        parsed &&
        (parsed.status === "OPEN" || parsed.status === "RESOLVED") &&
        typeof parsed.lastAlertAt === "number"
      ) {
        this.resourceStates.set(resourceKey, parsed);
        return parsed;
      }
    } catch {
      // Fallback to in-memory state if Redis is unavailable
    }
    return inMem;
  }

  private async writeResourceState(
    resourceKey: string,
    state: ResourceAlertState,
  ): Promise<void> {
    this.resourceStates.set(resourceKey, state);
    if (!this.notifQueue?.client) return;
    try {
      const redis = (await this.notifQueue.client) as unknown as {
        set?: (...args: unknown[]) => Promise<unknown>;
      } | null;
      if (typeof redis?.set !== "function") return;
      await redis.set(
        `forge:notif:state:${resourceKey}`,
        JSON.stringify(state),
        "PX",
        24 * 3600_000,
      );
    } catch {
      // Non-fatal; in-memory state remains updated
    }
  }

  classifySeverity(
    eventType: string,
    isRecovery = false,
  ): NotificationSeverity {
    if (
      eventType === "security.critical_found" ||
      eventType === "security.attack_detected" ||
      eventType === "security.webshell_detected" ||
      eventType === "server.hardware_degraded" ||
      eventType === "monitor.down"
    ) {
      return "critical";
    }
    if (IMMEDIATE_EVENTS.has(eventType) || isRecovery) {
      return "high";
    }
    if (
      eventType === "config.drift_detected" ||
      eventType === "plugin-scan.completed" ||
      eventType === "report.weekly"
    ) {
      return "medium";
    }
    return "low";
  }

  deriveResourceKey(
    eventType: string,
    payload: Record<string, unknown>,
  ): string | null {
    const group =
      FAILURE_EVENT_TO_GROUP[eventType] ?? RECOVERY_EVENT_TO_GROUP[eventType];
    if (!group) return null;

    if (group === "monitor") {
      const monitorId = readPositiveId(payload.monitorId);
      return monitorId ? `monitor:${monitorId}` : null;
    }

    if (group === "domain") {
      const domainId = readPositiveId(payload.domainId);
      return domainId ? `domain:${domainId}` : null;
    }

    if (group === "security-wpscan-key") {
      return "security:wpscan-key";
    }

    if (
      group === "server-resource" ||
      group === "server-hardware" ||
      group === "server-updates"
    ) {
      const serverId = readPositiveId(payload.serverId);
      return serverId ? `${group}:server:${serverId}` : null;
    }

    if (group === "security-attack") {
      const attackerIp =
        typeof payload.attackerIp === "string" && payload.attackerIp.trim()
          ? payload.attackerIp.trim()
          : null;
      if (attackerIp) return `security-attack:ip:${attackerIp}`;
      const serverId = readPositiveId(payload.serverId);
      const envId = readPositiveId(payload.environmentId);
      if (serverId) return `security-attack:server:${serverId}`;
      if (envId) return `security-attack:env:${envId}`;
      return "security-attack:global";
    }

    if (
      group === "security" ||
      group === "security-incident" ||
      group === "security-watcher"
    ) {
      const incidentId = readPositiveId(payload.incidentId);
      if (group === "security-incident" && incidentId) {
        return `security-incident:${incidentId}`;
      }
      const serverId = readPositiveId(payload.serverId);
      const envId = readPositiveId(payload.environmentId);
      if (serverId) return `${group}:server:${serverId}`;
      if (envId) return `${group}:env:${envId}`;
      return null;
    }

    const envId =
      readPositiveId(payload.environmentId) ??
      readPositiveId(payload.targetEnvId) ??
      readPositiveId(payload.sourceEnvId);
    return envId ? `${group}:env:${envId}` : null;
  }

  async isWithinMaintenanceWindow(
    payload: Record<string, unknown>,
    now: Date = new Date(),
  ): Promise<boolean> {
    if (typeof this.prisma.maintenanceWindow?.count !== "function") {
      return false;
    }

    const serverId = readPositiveId(payload.serverId);
    const environmentId =
      readPositiveId(payload.environmentId) ??
      readPositiveId(payload.targetEnvId);
    let projectId = readPositiveId(payload.projectId);

    if (
      !projectId &&
      environmentId &&
      typeof this.prisma.environment?.findUnique === "function"
    ) {
      const env = await this.prisma.environment
        .findUnique({
          where: { id: BigInt(environmentId) },
          select: { project_id: true },
        })
        .catch(() => null);
      if (env?.project_id) {
        projectId = Number(env.project_id);
      }
    }

    const orClauses: Array<Record<string, unknown>> = [];
    if (serverId) {
      orClauses.push(
        { server_id: BigInt(serverId), starts_at: { lte: now }, ends_at: { gte: now } },
        {
          resource_type: "server",
          resource_id: BigInt(serverId),
          starts_at: { lte: now },
          ends_at: { gte: now },
        },
      );
    }
    if (environmentId) {
      orClauses.push(
        {
          environment_id: BigInt(environmentId),
          starts_at: { lte: now },
          ends_at: { gte: now },
        },
        {
          resource_type: "environment",
          resource_id: BigInt(environmentId),
          starts_at: { lte: now },
          ends_at: { gte: now },
        },
      );
    }
    if (projectId) {
      orClauses.push({
        resource_type: "project",
        resource_id: BigInt(projectId),
        starts_at: { lte: now },
        ends_at: { gte: now },
      });
    }

    if (orClauses.length === 0) return false;

    const count = await this.prisma.maintenanceWindow.count({
      where: { OR: orClauses },
    });
    return count > 0;
  }

  async evaluate(
    eventType: string,
    payload: Record<string, unknown>,
    nowMs: number = Date.now(),
  ): Promise<RoutingDecision> {
    const resourceKey = this.deriveResourceKey(eventType, payload);
    const isFailure = eventType in FAILURE_EVENT_TO_GROUP;
    const isRecoveryEvent = eventType in RECOVERY_EVENT_TO_GROUP;

    if (
      eventType !== "maintenance.completed" &&
      (await this.isWithinMaintenanceWindow(payload, new Date(nowMs)))
    ) {
      this.logger.debug(
        `Suppressing ${eventType} due to active maintenance window`,
      );
      return {
        deliver: false,
        suppressedReason: "maintenance_window",
        isRecovery: false,
        severity: this.classifySeverity(eventType, false),
        resourceKey,
      };
    }

    let isRecovery = false;

    if (resourceKey && isFailure) {
      const cooldownMinutes =
        typeof payload.cooldownMinutes === "number" &&
        Number.isFinite(payload.cooldownMinutes) &&
        payload.cooldownMinutes >= 0
          ? payload.cooldownMinutes
          : Number(
              process.env.NOTIFICATION_COOLDOWN_MINUTES ??
                DEFAULT_COOLDOWN_MINUTES,
            );
      const cooldownMs = cooldownMinutes * 60_000;

      const prev = await this.readResourceState(resourceKey);
      if (
        prev &&
        prev.status === "OPEN" &&
        cooldownMs > 0 &&
        nowMs - prev.lastAlertAt < cooldownMs
      ) {
        this.logger.debug(
          `Suppressing repeated ${eventType} for ${resourceKey} (cooldown ${cooldownMinutes}m)`,
        );
        return {
          deliver: false,
          suppressedReason: "cooldown",
          isRecovery: false,
          severity: this.classifySeverity(eventType, false),
          resourceKey,
        };
      }

      await this.writeResourceState(resourceKey, {
        status: "OPEN",
        lastEventType: eventType,
        lastAlertAt: nowMs,
      });
    } else if (resourceKey && isRecoveryEvent) {
      const prev = await this.readResourceState(resourceKey);
      if (prev && prev.status === "OPEN") {
        isRecovery = true;
        await this.writeResourceState(resourceKey, {
          status: "RESOLVED",
          lastEventType: eventType,
          lastAlertAt: nowMs,
        });
      }
    }

    const severity = this.classifySeverity(eventType, isRecovery);
    const digestEnabled =
      payload.routingMode === "digest" ||
      process.env.NOTIFICATION_DAILY_DIGEST === "true";

    if (
      digestEnabled &&
      !isRecovery &&
      (severity === "low" || severity === "medium")
    ) {
      this.digestBuffer.push({
        eventType,
        severity,
        payload,
        recordedAt: new Date(nowMs).toISOString(),
      });
      return {
        deliver: false,
        suppressedReason: "digest_buffered",
        isRecovery: false,
        severity,
        resourceKey,
      };
    }

    return {
      deliver: true,
      isRecovery,
      severity,
      resourceKey,
    };
  }

  drainDigest(): DigestEntry[] {
    return this.digestBuffer.splice(0, this.digestBuffer.length);
  }

  formatDigestMessage(entries: DigestEntry[]): string {
    const lines = [
      `*[Bedrock Forge]* Daily Digest (${entries.length} event${entries.length === 1 ? "" : "s"})`,
    ];
    for (const entry of entries.slice(0, 25)) {
      const envId = readPositiveId(entry.payload.environmentId);
      const scope = envId ? ` (env #${envId})` : "";
      lines.push(`• \`${entry.eventType}\`${scope} — ${entry.recordedAt}`);
    }
    if (entries.length > 25) {
      lines.push(`…and ${entries.length - 25} more event(s).`);
    }
    return lines.join("\n");
  }
}
