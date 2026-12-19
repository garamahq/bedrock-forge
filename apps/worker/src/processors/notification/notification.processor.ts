import { Processor, WorkerHost } from "@nestjs/bullmq";
import { Logger, Optional } from "@nestjs/common";
import { Job } from "bullmq";
import { createHmac } from "crypto";
import { PrismaService } from "../../prisma/prisma.service";
import { EncryptionService } from "../../encryption/encryption.service";
import {
  QUEUES,
  JOB_TYPES,
  buildWebhookRequest,
  redactTelegramSecrets,
  escapeTelegramHtml,
  buildTelegramSendMessageUrl,
  buildTelegramSendMessageBody,
} from "@bedrock-forge/shared";
import { postSafeWebhook } from "@bedrock-forge/shared/ssrf";
import { NotificationRoutingService } from "./notification-routing.service";

interface NotificationJob {
  eventType: string;
  payload: Record<string, unknown>;
  targetChannelIds?: number[];
  deliveredChannelIds?: string[];
  inAppCreated?: boolean;
}

interface ChannelDeliveryOutcome {
  channelId: string;
  channelName: string;
  ok: boolean;
  error?: string;
}

type SecurityAttackNotification =
  | { type: "mass_infection"; criticalCount: number; targetCount: number }
  | { type: "batch_pattern"; title: string; count: number; targets: string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSecurityAttackNotification(
  value: unknown,
): value is SecurityAttackNotification {
  if (!isRecord(value)) return false;
  if (value.type === "mass_infection") {
    return (
      typeof value.criticalCount === "number" &&
      typeof value.targetCount === "number"
    );
  }
  return (
    value.type === "batch_pattern" &&
    typeof value.title === "string" &&
    typeof value.count === "number" &&
    Array.isArray(value.targets) &&
    value.targets.every((target: unknown) => typeof target === "string")
  );
}

// concurrency=3: notification provider calls are lightweight network I/O.
@Processor(QUEUES.NOTIFICATIONS, { concurrency: 3, lockDuration: 30_000 })
export class NotificationProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    @Optional() private readonly routing?: NotificationRoutingService,
  ) {
    super();
  }

  async process(job: Job<NotificationJob>) {
    if (job.name === JOB_TYPES.NOTIFICATION_DIGEST) {
      await this.processDigest();
      return;
    }
    if (job.name !== JOB_TYPES.NOTIFICATION_SEND) return;

    const { eventType, payload: rawPayload, targetChannelIds } = job.data;
    this.logger.debug(`Dispatching notification for event: ${eventType}`);

    let payload = rawPayload;
    if (this.routing) {
      const decision = await this.routing.evaluate(eventType, rawPayload);
      if (!decision.deliver) {
        this.logger.debug(
          `Suppressed external notification for ${eventType} (${decision.suppressedReason})`,
        );
        return;
      }
      if (decision.isRecovery) {
        payload = { ...rawPayload, recovered: true };
      }
    }

    let inAppOk = Boolean(job.data.inAppCreated);
    if (!inAppOk) {
      inAppOk = await this.createInAppNotification(eventType, payload);
      if (inAppOk && typeof job.updateData === "function") {
        await job.updateData({ ...job.data, inAppCreated: true });
      }
    }

    const channels = await this.prisma.notificationChannel.findMany({
      where:
        Array.isArray(targetChannelIds) && targetChannelIds.length > 0
          ? {
              active: true,
              id: { in: targetChannelIds.map((id) => BigInt(id)) },
            }
          : {
              active: true,
              events: { has: eventType },
            },
    });

    if (channels.length === 0) {
      if (!inAppOk) {
        throw new Error(`Failed to persist in-app notification for ${eventType}`);
      }
      return;
    }

    const deliveredSet = new Set(job.data.deliveredChannelIds ?? []);
    const pendingChannels = channels.filter(
      (channel) => !deliveredSet.has(String(channel.id)),
    );
    if (pendingChannels.length === 0) {
      if (!inAppOk) {
        throw new Error(`Failed to persist in-app notification for ${eventType}`);
      }
      return;
    }

    const settled = await Promise.allSettled(
      pendingChannels.map((channel) =>
        this.sendToChannel(channel, eventType, payload),
      ),
    );

    const newlyDelivered: string[] = [];
    const failures: string[] = [];

    settled.forEach((result, idx) => {
      const ch = pendingChannels[idx];
      if (result.status === "fulfilled") {
        if (result.value.ok) {
          newlyDelivered.push(result.value.channelId);
        } else {
          failures.push(
            `${result.value.channelName}: ${result.value.error ?? "Delivery failed"}`,
          );
        }
      } else {
        const msg =
          result.reason instanceof Error
            ? result.reason.message
            : String(result.reason);
        failures.push(`${ch.name}: ${msg}`);
      }
    });

    if (newlyDelivered.length > 0 && typeof job.updateData === "function") {
      await job.updateData({
        ...job.data,
        inAppCreated: inAppOk,
        deliveredChannelIds: [
          ...(job.data.deliveredChannelIds ?? []),
          ...newlyDelivered,
        ],
      });
    }

    if (!inAppOk || failures.length > 0) {
      const details = [
        ...(!inAppOk ? ["in-app notification persistence failed"] : []),
        ...failures,
      ];
      throw new Error(
        `Notification delivery failed for ${eventType}: ${details.join("; ")}`,
      );
    }
  }

  private async sendToChannel(
    channel: {
      id: bigint;
      name: string;
      type: string;
      slack_bot_token_enc: string | null;
      slack_channel_id: string | null;
      google_chat_webhook_url_enc: string | null;
      webhook_url_enc?: string | null;
      webhook_secret_enc?: string | null;
      telegram_bot_token_enc?: string | null;
      telegram_chat_id?: string | null;
      telegram_thread_id?: string | null;
    },
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<ChannelDeliveryOutcome> {
    let status: "sent" | "failed" = "failed";
    let error: string | undefined;

    try {
      const text = this.buildMessage(eventType, payload);

      if (channel.type === "telegram") {
        await this.sendTelegram(channel, eventType, payload, text);
      } else if (channel.type === "google_chat") {
        await this.sendGoogleChat(channel, text);
      } else if (channel.type === "discord") {
        await this.sendDiscord(channel, eventType, payload, text);
      } else if (channel.type === "webhook") {
        await this.sendWebhook(channel, eventType, payload);
      } else {
        await this.sendSlack(channel, text);
      }

      status = "sent";
      this.logger.log(
        `${this.providerLabel(channel.type)} notification sent to channel ${channel.name} for ${eventType}`,
      );
    } catch (err: unknown) {
      const raw = redactTelegramSecrets(
        err instanceof Error ? err.message : String(err),
      );
      error = raw.includes("channel_not_found")
        ? `channel_not_found: Bot is not a member of the private channel "${channel.slack_channel_id}". Invite the bot via /invite @BotName in Slack.`
        : raw;
      this.logger.error(
        `Failed to send ${this.providerLabel(channel.type)} notification to channel ${channel.name}: ${error}`,
      );
    }

    await this.prisma.notificationLog.create({
      data: {
        channel_id: channel.id,
        event_type: eventType,
        payload: payload as Record<string, never>,
        status,
        error: error ?? null,
      },
    });

    return {
      channelId: String(channel.id),
      channelName: channel.name,
      ok: status === "sent",
      error,
    };
  }

  private async sendSlack(
    channel: {
      slack_bot_token_enc: string | null;
      slack_channel_id: string | null;
    },
    text: string,
  ) {
    if (!channel.slack_bot_token_enc || !channel.slack_channel_id) {
      throw new Error("Missing bot token or channel ID");
    }

    const { WebClient } = await import("@slack/web-api");
    const token = this.encryption.decrypt(channel.slack_bot_token_enc);
    const slack = new WebClient(token);
    await slack.chat.postMessage({
      channel: channel.slack_channel_id,
      text,
    });
  }

  private async sendWebhook(
    channel: { webhook_url_enc?: string | null; webhook_secret_enc?: string | null; name: string },
    eventType: string,
    payload: Record<string, unknown>,
  ) {
    if (!channel.webhook_url_enc) {
      throw new Error("Missing webhook URL");
    }

    const webhookUrl = this.encryption.decrypt(channel.webhook_url_enc);
    const secret = channel.webhook_secret_enc
      ? this.encryption.decrypt(channel.webhook_secret_enc)
      : null;
    const { body, headers } = buildWebhookRequest({
      event: eventType,
      payload,
      signBody: secret
        ? (rawBody) => createHmac("sha256", secret).update(rawBody).digest("hex")
        : undefined,
    });

    const res = await postSafeWebhook(webhookUrl, { headers, body });
    if (!res.ok) {
      const respBody = await res.text().catch(() => "");
      throw new Error(`Webhook returned ${res.status}: ${respBody}`);
    }
  }

  private async sendGoogleChat(
    channel: { google_chat_webhook_url_enc: string | null },
    text: string,
  ) {
    if (!channel.google_chat_webhook_url_enc) {
      throw new Error("Missing Google Chat webhook URL");
    }

    const webhookUrl = this.encryption.decrypt(
      channel.google_chat_webhook_url_enc,
    );
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const waitMs = this.reserveGoogleChatSlot();
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
      const res = await postSafeWebhook(webhookUrl, {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });

      if (res.ok) return;

      const body = await res.text().catch(() => "");
      if (res.status === 429 && attempt < maxAttempts) {
        const backoffMs = attempt * 2_000;
        this.logger.warn(
          `Google Chat returned 429 (attempt ${attempt}/${maxAttempts}); retrying in ${backoffMs}ms`,
        );
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
        continue;
      }

      throw new Error(`Google Chat returned ${res.status}: ${body}`);
    }
  }

  private googleChatNextAllowedAt = 0;

  private reserveGoogleChatSlot(): number {
    const minIntervalMs = 1_100;
    const now = Date.now();
    const waitMs = Math.max(0, this.googleChatNextAllowedAt - now);
    this.googleChatNextAllowedAt =
      Math.max(now, this.googleChatNextAllowedAt) + minIntervalMs;
    return waitMs;
  }

  private async sendDiscord(
    channel: { webhook_url_enc?: string | null },
    eventType: string,
    payload: Record<string, unknown>,
    text: string,
  ) {
    if (!channel.webhook_url_enc) {
      throw new Error("Missing Discord webhook URL");
    }

    const webhookUrl = this.encryption.decrypt(channel.webhook_url_enc);
    const isRecovered = payload.recovered === true;
    const color = isRecovered || eventType.endsWith(".up") || eventType.endsWith(".completed") || eventType === "security.finding_resolved"
      ? 0x10b981
      : eventType.includes("critical") || eventType.endsWith(".failed") || eventType === "monitor.down"
        ? 0xef4444
        : eventType.includes("high") || eventType === "monitor.degraded"
          ? 0xf59e0b
          : 0x3b82f6;

    const res = await postSafeWebhook(webhookUrl, {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "Bedrock Forge",
        embeds: [
          {
            title: isRecovered ? `[RESOLVED] ${eventType}` : eventType,
            description: text.slice(0, 4000),
            color,
            timestamp: new Date().toISOString(),
          },
        ],
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Discord returned ${res.status}: ${body}`);
    }
  }

  private async sendTelegram(
    channel: {
      telegram_bot_token_enc?: string | null;
      telegram_chat_id?: string | null;
      telegram_thread_id?: string | null;
    },
    eventType: string,
    payload: Record<string, unknown>,
    plainText: string,
  ): Promise<void> {
    if (!channel.telegram_bot_token_enc || !channel.telegram_chat_id) {
      throw new Error("Missing Telegram bot token or chat ID");
    }

    const token = this.encryption.decrypt(channel.telegram_bot_token_enc);
    const url = buildTelegramSendMessageUrl(token);
    const htmlText = this.buildTelegramHtmlMessage(eventType, payload, plainText);
    const relativeActionUrl = buildInAppActionUrl(eventType, payload);
    const appBaseUrl = (
      process.env.APP_URL ||
      process.env.FRONTEND_URL ||
      ""
    ).replace(/\/+$/, "");
    const buttonUrl =
      appBaseUrl && relativeActionUrl ? `${appBaseUrl}${relativeActionUrl}` : null;

    const body = buildTelegramSendMessageBody({
      chatId: channel.telegram_chat_id,
      htmlText,
      threadId: channel.telegram_thread_id,
      buttonLabel: "Open in Bedrock Forge",
      buttonUrl,
    });

    const res = await postSafeWebhook(url, {
      headers: { "Content-Type": "application/json" },
      body,
    });

    if (!res.ok) {
      const rawBody = await res.text().catch(() => "");
      throw new Error(
        redactTelegramSecrets(`Telegram returned ${res.status}: ${rawBody}`),
      );
    }
  }

  private buildTelegramHtmlMessage(
    eventType: string,
    payload: Record<string, unknown>,
    plainText: string,
  ): string {
    const isRecovered =
      payload.recovered === true ||
      eventType.endsWith(".up") ||
      eventType === "security.finding_resolved";
    const badge = isRecovered
      ? "🟢 <b>RESOLVED</b>"
      : eventType.includes("critical") ||
          eventType === "security.attack_detected" ||
          eventType === "security.webshell_detected" ||
          eventType === "security.incident_detected" ||
          eventType === "monitor.down"
        ? "🚨 <b>CRITICAL ALERT</b>"
        : eventType.includes("high") ||
            eventType.endsWith(".failed") ||
            eventType === "security.wpscan_key_warning" ||
            eventType === "domain.expiring"
          ? "⚠️ <b>SECURITY / OPS WARNING</b>"
          : "🔔 <b>BEDROCK FORGE</b>";

    // Strip markdown bold/code ticks from Slack text and escape HTML entities safely
    const cleanedLines = plainText
      .split("\n")
      .slice(1) // Drop Slack header line
      .map((line) => escapeTelegramHtml(line.replace(/[*`]/g, "")));

    const header = `${badge} · <code>${escapeTelegramHtml(eventType)}</code>`;
    return [header, ...cleanedLines].join("\n").slice(0, 4000);
  }

  private providerLabel(type: string): string {
    if (type === "telegram") return "Telegram";
    if (type === "google_chat") return "Google Chat";
    if (type === "discord") return "Discord";
    if (type === "webhook") return "Webhook";
    return "Slack";
  }

  private async processDigest(): Promise<void> {
    if (!this.routing) return;
    const entries = this.routing.drainDigest();
    if (entries.length === 0) return;

    const eventTypes = Array.from(
      new Set([...entries.map((e) => e.eventType), "report.weekly"]),
    );
    const channels = await this.prisma.notificationChannel.findMany({
      where: {
        active: true,
        events: { hasSome: eventTypes },
      },
    });
    if (channels.length === 0) return;

    const digestText = this.routing.formatDigestMessage(entries);
    const digestPayload = {
      digestCount: entries.length,
      events: entries.map((e) => e.eventType),
      summaryText: digestText,
    };

    await Promise.allSettled(
      channels.map((channel) =>
        this.sendToChannel(channel, "report.weekly", digestPayload),
      ),
    );
  }


  private async createInAppNotification(
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<boolean> {
    const ALERT_EVENTS = new Set([
      "backup.failed",
      "plugin-update.failed",
      "sync.failed",
      "monitor.down",
      "monitor.ssl_expiry",
      "monitor.dns_failed",
      "domain.expiring",
      "invoice.overdue",
      "security.critical_found",
      "security.high_found",
      "security.attack_detected",
      "security.incident_detected",
      "security.webshell_detected",
      "security.watcher_offline",
      "security.baseline_drift",
      "security.process_anomaly",
      "security.new_ssh_key",
      "security.new_privileged_user",
      "security.finding_resolved",
      "security.wpscan_key_warning",
      "security.ssh_login",
      "security.ssh_failed_login_spike",
      "security.file_changes",
      "server.rebooted",
      "server.updates_pending",
      "server.resource_critical",
      "server.hardware_degraded",
      "maintenance.completed",
    ]);

    if (!ALERT_EVENTS.has(eventType)) return true;

    try {
      const users = await this.prisma.user.findMany({
        where: {
          user_roles: {
            some: { role: { name: { in: ["admin", "manager"] } } },
          },
        },
        select: { id: true },
      });

      if (users.length === 0) return true;

      let resolvedPayload = payload;
      const envId = readPositiveId(payload.environmentId);
      const needsProjectLookup =
        !readPositiveId(payload.projectId) &&
        envId !== null &&
        ENV_SCOPED_PROJECT_EVENTS.has(eventType);

      if (
        needsProjectLookup &&
        typeof this.prisma.environment?.findUnique === "function"
      ) {
        const env = await this.prisma.environment.findUnique({
          where: { id: BigInt(envId) },
          select: { project_id: true },
        });
        if (env) {
          resolvedPayload = {
            ...payload,
            projectId: Number(env.project_id),
          };
        }
      }

      const { title, message } = this.buildInAppContent(
        eventType,
        resolvedPayload,
      );
      const actionUrl = buildInAppActionUrl(eventType, resolvedPayload);

      await this.prisma.userNotification.createMany({
        data: users.map((u) => ({
          user_id: u.id,
          type: eventType,
          title,
          message,
          action_url: actionUrl,
        })),
      });
      return true;
    } catch (err: unknown) {
      this.logger.error(
        `Failed to create in-app notification: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  }

  private buildInAppContent(
    eventType: string,
    payload: Record<string, unknown>,
  ): { title: string; message: string } {
    switch (eventType) {
      case "backup.failed":
        return {
          title: "Backup failed",
          message: `Backup for environment #${payload.environmentId ?? "?"} failed: ${payload.error ?? "Unknown error"}`,
        };
      case "plugin-update.failed":
        return {
          title: "Plugin update failed",
          message: `Plugin update for environment #${payload.environmentId ?? "?"} failed`,
        };
      case "sync.failed":
        return {
          title: "Sync failed",
          message: `Sync operation failed: ${payload.error ?? "Unknown error"}`,
        };
      case "monitor.down": {
        const fatalDetail =
          typeof payload.fatalMarker === "string" && payload.fatalMarker
            ? ` — Fatal error marker: "${payload.fatalMarker}"`
            : "";
        return {
          title: "Site is down",
          message: `${payload.url ?? "Unknown site"} returned HTTP ${payload.statusCode ?? "?"}${fatalDetail}`,
        };
      }
      case "monitor.ssl_expiry":
        return {
          title: "SSL certificate expiring",
          message: `SSL certificate for ${payload.url ?? "unknown"} expires in ${payload.daysRemaining ?? "?"} days`,
        };
      case "monitor.dns_failed":
        return {
          title: "DNS resolution failed",
          message: `DNS lookup failed for ${payload.url ?? "unknown"}`,
        };
      case "invoice.overdue":
        return {
          title: "Invoice overdue",
          message: `Invoice ${payload.invoiceNumber ?? "?"} is overdue (€${payload.totalAmount ?? "?"})`,
        };
      case "security.critical_found":
        return {
          title: "Security: Critical findings",
          message: `Security scan found ${(payload.summary as Record<string, number>)?.critical ?? "?"} critical issue(s) — score: ${payload.score ?? "?"}`,
        };
      case "security.high_found":
        return {
          title: "Security: High severity findings",
          message: `Security scan found high severity issues — score: ${payload.score ?? "?"}`,
        };
      case "security.ssh_login":
        return {
          title: "Security: SSH login",
          message: `${payload.user ?? "Unknown user"} logged in to ${payload.serverName ?? `server #${payload.serverId ?? "?"}`} from ${payload.sourceIp ?? "?"}`,
        };
      case "security.ssh_failed_login_spike":
        return {
          title: "Security: Failed SSH login spike",
          message: `${payload.count ?? "?"} failed SSH login attempts from ${payload.sourceIp ?? "?"} on ${payload.serverName ?? `server #${payload.serverId ?? "?"}`}`,
        };
      case "security.file_changes":
        return {
          title: "Security: Sensitive file changes",
          message: `${payload.addedCount ?? 0} added, ${payload.modifiedCount ?? 0} modified, ${payload.deletedCount ?? 0} deleted on ${payload.serverName ?? `server #${payload.serverId ?? "?"}`}`,
        };
      case "security.incident_detected":
        return {
          title: `Security Incident: ${String(payload.title ?? "Active threat correlated")}`,
          message: String(
            payload.summary ??
              "Multiple high-confidence security findings correlated into an active incident.",
          ).slice(0, 240),
        };
      case "security.attack_detected":
        return {
          title: "Security: Coordinated attack pattern detected",
          message:
            "Cross-target malware or critical vulnerability wave detected across environments.",
        };
      case "security.webshell_detected":
        return {
          title: "Security: Webshell backdoor detected",
          message: `Malicious PHP webshell detected on ${payload.targetName ?? payload.serverName ?? `target #${payload.environmentId ?? payload.serverId ?? "?"}`}`,
        };
      case "security.new_privileged_user":
        return {
          title: "Security: New administrator account detected",
          message: String(
            payload.message ??
              `Unexpected privileged account detected on ${payload.targetName ?? "managed asset"}`,
          ),
        };
      case "security.new_ssh_key":
        return {
          title: "Security: New authorized SSH key",
          message: `New SSH key added on ${payload.serverName ?? `server #${payload.serverId ?? "?"}`}`,
        };
      case "security.process_anomaly":
        return {
          title: "Security: Suspicious server process",
          message: String(
            payload.title ??
              `Anomalous process detected on ${payload.serverName ?? `server #${payload.serverId ?? "?"}`}`,
          ),
        };
      case "security.baseline_drift":
        return {
          title: "Security: Baseline drift detected",
          message: `${payload.driftCount ?? "?"} unauthorized change(s) compared to baseline snapshot`,
        };
      case "security.watcher_offline":
        return {
          title: "Security Watcher offline",
          message: `Threat watcher on ${payload.serverName ?? `server #${payload.serverId ?? "?"}`} stopped reporting heartbeats`,
        };
      case "security.finding_resolved":
        return {
          title: "Security issues resolved",
          message: `${payload.resolvedCount ?? "Open"} security finding(s) verified fixed on rescan`,
        };
      case "security.wpscan_key_warning":
        return {
          title: "WPScan API Key needs attention",
          message: String(
            payload.message ??
              "WPScan API key is expiring soon or invalid. WPVulnerability fallback remains active.",
          ),
        };
      case "domain.expiring":
        return {
          title: "Domain registration expiring soon",
          message: `Domain ${payload.domainName ?? "?"} expires in ${payload.daysRemaining ?? "?"} day(s)`,
        };
      case "server.rebooted":
        return {
          title:
            payload.unexpected === true
              ? `Unexpected server reboot: ${payload.serverName ?? `Server #${payload.serverId ?? "?"}`}`
              : `Server rebooted: ${payload.serverName ?? `Server #${payload.serverId ?? "?"}`}`,
          message: `Uptime reset to ${payload.uptimeSeconds ?? 0}s${payload.kernelVersion ? ` · Kernel ${payload.kernelVersion}` : ""}`,
        };
      case "server.updates_pending":
        return {
          title: `Server updates pending: ${payload.serverName ?? `Server #${payload.serverId ?? "?"}`}`,
          message: `${payload.pendingSecurityUpdates ?? 0} security / ${payload.pendingUpdates ?? 0} total updates${payload.rebootRequired ? " · Reboot required" : ""}`,
        };
      case "server.resource_critical":
        return {
          title: `Critical resource alert: ${payload.serverName ?? `Server #${payload.serverId ?? "?"}`}`,
          message: String(
            payload.summary ??
              "CPU, memory, disk, or systemd service health crossed critical threshold.",
          ),
        };
      case "server.hardware_degraded":
        return {
          title: `Hardware / RAID degraded: ${payload.serverName ?? `Server #${payload.serverId ?? "?"}`}`,
          message: String(
            payload.detail ??
              "RAID array degraded or SMART disk health failure detected.",
          ),
        };
      case "maintenance.completed":
        return {
          title: `Maintenance completed: ${payload.targetName ?? payload.serverName ?? `Resource #${payload.resourceId ?? "?"}`}`,
          message: String(
            payload.summary ??
              "Scheduled maintenance window finished and post-check passed.",
          ),
        };
      default:
        return {
          title: eventType,
          message: JSON.stringify(payload).slice(0, 200),
        };
    }
  }

  private buildMessage(
    eventType: string,
    payload: Record<string, unknown>,
  ): string {
    if (
      eventType === "report.weekly" &&
      typeof payload.summaryText === "string"
    ) {
      return payload.summaryText;
    }
    const resolvedPrefix = payload.recovered === true ? "[RESOLVED] " : "";
    const lines: string[] = [
      `*[Bedrock Forge]* ${resolvedPrefix}Event: \`${eventType}\``,
    ];

    switch (eventType) {
      case "backup.completed":
        lines.push(
          `✅ Backup completed for environment #${payload.environmentId ?? "?"}`,
          `Type: ${payload.backupType ?? "?"} | Size: ${this.formatBytes(payload.sizeBytes as number)}`,
        );
        break;
      case "backup.failed":
        lines.push(
          `❌ Backup failed for environment #${payload.environmentId ?? "?"}`,
          `Error: ${payload.error ?? "Unknown error"}`,
        );
        break;
      case "sync.completed":
        lines.push(`✅ Sync completed`);
        break;
      case "sync.failed":
        lines.push(`❌ Sync failed: ${payload.error ?? "Unknown error"}`);
        break;
      case "plugin-scan.completed":
        lines.push(
          `🔍 Plugin scan completed for environment #${payload.environmentId ?? "?"}`,
          `Found ${payload.pluginCount ?? "?"} plugins`,
        );
        break;
      case "monitor.down":
        lines.push(
          `🔴 Site is DOWN: ${payload.url ?? "?"}`,
          `Status: ${payload.statusCode ?? "?"} | Response: ${payload.responseMs ?? "?"}ms`,
        );
        if (typeof payload.fatalMarker === "string" && payload.fatalMarker) {
          lines.push(`Fatal error marker: "${payload.fatalMarker}"`);
        }
        break;
      case "monitor.up":
        lines.push(
          `🟢 Site is back UP: ${payload.url ?? "?"}`,
          `Response: ${payload.responseMs ?? "?"}ms`,
        );
        break;
      case "monitor.degraded":
        lines.push(
          `🟡 Site is DEGRADED (slow): ${payload.url ?? "?"}`,
          `Response time: ${payload.responseMs ?? "?"}ms (threshold: 5000ms) | Status: ${payload.statusCode ?? "?"}`,
        );
        break;
      case "invoice.created":
        lines.push(
          `📄 Invoice ${payload.invoiceNumber ?? "?"} created`,
          `Project: ${payload.projectName ?? "?"} | Client: ${payload.clientName ?? "?"}`,
          `Total: €${payload.totalAmount ?? "?"} (${payload.year ?? "?"})`,
        );
        break;
      case "invoice.overdue":
        lines.push(
          `⚠️ Invoice ${payload.invoiceNumber ?? "?"} is overdue`,
          `Client: ${payload.clientName ?? "?"} | Amount: €${payload.totalAmount ?? "?"}`,
        );
        break;
      case "security.critical_found": {
        const s = payload.summary as Record<string, number> | undefined;
        const topList = Array.isArray(payload.topFindings)
          ? (payload.topFindings as Array<{ title?: string; cve?: string }>)
          : Array.isArray(payload.findings)
            ? (payload.findings as Array<{ title?: string; cve?: string }>)
            : [];
        lines.push(
          `🚨 Critical security threats detected${payload.targetName ? ` on ${payload.targetName}` : ""}`,
          `Critical: ${s?.critical ?? 0} | High: ${s?.high ?? 0} | Medium: ${s?.medium ?? 0}${payload.score !== undefined ? ` | Score: ${payload.score}/100` : ""}`,
          payload.siteUrl
            ? `Site: ${payload.siteUrl}`
            : payload.serverId
              ? `Server ID: #${payload.serverId}`
              : `Environment ID: #${payload.environmentId ?? "?"}`,
        );
        for (const f of topList.slice(0, 4)) {
          if (f?.title) {
            lines.push(`• ${f.cve ? `[${f.cve}] ` : ""}${f.title}`);
          }
        }
        break;
      }
      case "security.high_found": {
        const s = payload.summary as Record<string, number> | undefined;
        const topList = Array.isArray(payload.topFindings)
          ? (payload.topFindings as Array<{ title?: string; cve?: string }>)
          : Array.isArray(payload.findings)
            ? (payload.findings as Array<{ title?: string; cve?: string }>)
            : [];
        lines.push(
          `⚠️ High-severity security issues detected${payload.targetName ? ` on ${payload.targetName}` : ""}`,
          `High: ${s?.high ?? 0} | Medium: ${s?.medium ?? 0}${payload.score !== undefined ? ` | Score: ${payload.score}/100` : ""}`,
          payload.siteUrl
            ? `Site: ${payload.siteUrl}`
            : payload.serverId
              ? `Server ID: #${payload.serverId}`
              : `Environment ID: #${payload.environmentId ?? "?"}`,
        );
        for (const f of topList.slice(0, 4)) {
          if (f?.title) {
            lines.push(`• ${f.cve ? `[${f.cve}] ` : ""}${f.title}`);
          }
        }
        break;
      }
      case "security.incident_detected":
        lines.push(
          `🚨 Correlated Security Incident: ${payload.title ?? "Active Threat"}`,
          `Severity: ${String(payload.severity ?? "high").toUpperCase()}`,
          payload.targetName
            ? `Target: ${payload.targetName}`
            : payload.serverId
              ? `Server ID: #${payload.serverId}`
              : `Environment ID: #${payload.environmentId ?? "?"}`,
          `${payload.summary ?? "Multiple security signals matched an active attack pattern."}`,
        );
        break;
      case "security.webshell_detected":
        lines.push(
          `🚨 Webshell / Backdoor Detected`,
          `Target: ${payload.targetName ?? payload.serverName ?? `#${payload.environmentId ?? payload.serverId ?? "?"}`}`,
          payload.resource ? `Path: ${payload.resource}` : "",
        );
        break;
      case "security.new_privileged_user":
        lines.push(
          `🚨 Unexpected Privileged Account Detected`,
          `Target: ${payload.targetName ?? payload.serverName ?? "?"}`,
          `${payload.message ?? "New WordPress administrator or root-level account found."}`,
        );
        break;
      case "security.baseline_drift":
        lines.push(
          `⚠️ Security Baseline Drift Detected`,
          `Target: ${payload.targetName ?? `#${payload.environmentId ?? payload.serverId ?? "?"}`}`,
          `Changes detected: ${payload.driftCount ?? "?"} item(s) modified/added since baseline.`,
        );
        break;
      case "security.watcher_offline":
        lines.push(
          `⚠️ Security Threat Watcher Offline`,
          `Server: ${payload.serverName ?? `#${payload.serverId ?? "?"}`} (${payload.serverIp ?? "?"})`,
          `No heartbeat received within threshold.`,
        );
        break;
      case "security.finding_resolved":
        lines.push(
          `🟢 Security Findings Verified Resolved`,
          `Target: ${payload.targetName ?? `#${payload.environmentId ?? payload.serverId ?? "?"}`}`,
          `Auto-resolved ${payload.resolvedCount ?? 1} remediated finding(s) on rescan.`,
        );
        break;
      case "security.wpscan_key_warning":
        lines.push(
          `🔑 WPScan API Key Notice`,
          `${payload.message ?? "Your WPScan API key is expiring soon or encountered an authentication/quota issue."}`,
          `Protection status: WPVulnerability free feed remains active without interruption.`,
        );
        break;
      case "domain.expiring":
        lines.push(
          `🌐 Domain Registration Expiring Soon`,
          `Domain: ${payload.domainName ?? "?"}`,
          `Expires in: ${payload.daysRemaining ?? "?"} day(s) (${payload.expiresAt ?? "?"})`,
        );
        break;
      case "security.attack_detected": {
        const attacks = Array.isArray(payload.attacks)
          ? (payload.attacks as unknown[]).filter(isSecurityAttackNotification)
          : [];
        lines.push(`🚨 *SECURITY ATTACK DETECTED* 🚨`);
        lines.push(`Time: \`${payload.timestamp}\``);

        for (const a of attacks) {
          if (a.type === "mass_infection") {
            lines.push(
              `• *Mass Infection*: Found ${a.criticalCount} critical issues across ${a.targetCount} targets.`,
            );
          } else {
            lines.push(
              `• *Batch Pattern*: \`${a.title}\` found on ${a.count} targets:`,
            );
            lines.push(`  > ${a.targets.join(", ")}`);
          }
        }
        lines.push(
          `\n_Action required: Check the Security Dashboard immediately._`,
        );
        break;
      }
      case "security.scan_completed": {
        const s = payload.summary as Record<string, number> | undefined;
        lines.push(
          `✅ Security scan completed`,
          `Score: ${payload.score ?? "?"} | Info: ${s?.info ?? 0}`,
        );
        break;
      }
      case "security.ssh_login":
        lines.push(
          `SSH login accepted`,
          `Server: ${payload.serverName ?? "?"} (${payload.serverIp ?? "?"})`,
          `User: ${payload.user ?? "?"} | Source: ${payload.sourceIp ?? "?"} | Method: ${payload.authMethod ?? "?"}`,
          `Time: ${payload.timestamp ?? "?"}`,
          `Log: ${(String(payload.rawExcerpt ?? "") || "?").slice(0, 500)}`,
        );
        break;
      case "security.ssh_failed_login_spike":
        lines.push(
          `Failed SSH login spike`,
          `Server: ${payload.serverName ?? "?"} (${payload.serverIp ?? "?"})`,
          `Source: ${payload.sourceIp ?? "?"} | Attempts: ${payload.count ?? "?"} | Threshold: ${payload.threshold ?? "?"}`,
          `Window: ${payload.windowStart ?? "?"} to ${payload.windowEnd ?? "?"}`,
        );
        break;
      case "security.file_changes": {
        const paths = Array.isArray(payload.topChangedPaths)
          ? payload.topChangedPaths
          : [];
        lines.push(
          `Sensitive file changes detected`,
          `Server: ${payload.serverName ?? "?"} (${payload.serverIp ?? "?"})`,
          `Window: ${payload.windowStart ?? "?"} to ${payload.windowEnd ?? "?"}`,
          `Added: ${payload.addedCount ?? 0} | Modified: ${payload.modifiedCount ?? 0} | Deleted: ${payload.deletedCount ?? 0}`,
        );
        if (paths.length > 0) {
          lines.push(
            `Top changed paths:\n${paths
              .map((path) => `• ${String(path).slice(0, 180)}`)
              .join("\n")}`,
          );
        }
        break;
      }
      case "user.registered":
        lines.push(`👤 New user registered: ${payload.email ?? "?"}`);
        break;
      case "user.login":
        lines.push(
          `🔑 User logged in: ${payload.email ?? "?"} from ${payload.ip ?? "?"}`,
        );
        break;
      case "server.created":
        lines.push(
          `🖥️ New server added: ${payload.serverName ?? "?"} (${payload.ip ?? "?"})`,
        );
        break;
      case "server.deleted":
        lines.push(`🗑️ Server removed: ${payload.serverName ?? "?"}`);
        break;
      case "server.rebooted":
        lines.push(
          payload.unexpected === true
            ? `🚨 *Unexpected Server Reboot Detected*`
            : `🔄 *Server Reboot Completed*`,
          `Server: ${payload.serverName ?? "?"} (${payload.serverIp ?? "?"})`,
          `Uptime: ${payload.uptimeSeconds ?? 0}s${payload.kernelVersion ? ` | Kernel: ${payload.kernelVersion}` : ""}${payload.failedServicesCount !== undefined ? ` | Failed units: ${payload.failedServicesCount}` : ""}`,
        );
        break;
      case "server.updates_pending":
        lines.push(
          `📦 *Server Updates / Reboot Attention*`,
          `Server: ${payload.serverName ?? "?"} (${payload.serverIp ?? "?"})`,
          `Security updates: ${payload.pendingSecurityUpdates ?? 0} | Total pending: ${payload.pendingUpdates ?? 0} | Reboot required: ${payload.rebootRequired ? "YES" : "NO"}`,
        );
        break;
      case "server.resource_critical":
        lines.push(
          `🚨 *Server Resource / Service Critical*`,
          `Server: ${payload.serverName ?? "?"} (${payload.serverIp ?? "?"})`,
          `${payload.summary ?? "Resource or systemd service threshold exceeded."}`,
        );
        break;
      case "server.hardware_degraded":
        lines.push(
          `🚨 *HARDWARE / RAID DEGRADED*`,
          `Server: ${payload.serverName ?? "?"} (${payload.serverIp ?? "?"})`,
          `RAID: ${payload.raidStatus ?? "?"} | SMART: ${payload.smartStatus ?? "?"}`,
        );
        if (payload.detail) {
          lines.push(`Detail: ${payload.detail}`);
        }
        break;
      case "maintenance.completed":
        lines.push(
          `✅ *Maintenance Window Completed*`,
          `Target: ${payload.targetName ?? payload.serverName ?? `#${payload.resourceId ?? "?"}`}`,
          `${payload.summary ?? "Maintenance window ended; monitoring and alerts resumed."}`,
        );
        break;
      case "report.weekly":
        lines.push(
          `📊 Weekly report generated`,
          `Period: ${payload.dateRange ?? "?"} | Backups: ${payload.successfulBackups ?? "?"} ok / ${payload.failedBackups ?? "?"} failed | Monitors down: ${payload.monitorsDown ?? "?"}`,
        );
        break;
      case "config.drift_detected": {
        const envs = Array.isArray(payload.environments) ? payload.environments : [];
        lines.push(
          `⚠️ Config drift detected for project #${payload.projectId ?? "?"}`,
          `${payload.driftedEnvironments ?? "?"} environment(s) drifted | ${payload.totalMismatches ?? "?"} total plugin mismatches`,
        );
        for (const env of envs.slice(0, 5)) {
          lines.push(
            `• ${(env as Record<string, unknown>).type ?? "env"} (${(env as Record<string, unknown>).url ?? "?"}): ${(env as Record<string, unknown>).mismatchCount ?? 0} mismatches`,
          );
        }
        break;
      }
      default:
        lines.push(JSON.stringify(payload, null, 2).slice(0, 500));
    }

    return lines.join("\n");
  }

  private formatBytes(bytes?: number): string {
    if (!bytes) return "?";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024)
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
}

const ENV_SCOPED_PROJECT_EVENTS = new Set([
  "backup.failed",
  "plugin-update.failed",
  "sync.failed",
  "security.critical_found",
  "security.high_found",
  "security.incident_detected",
  "security.webshell_detected",
  "security.new_privileged_user",
  "security.baseline_drift",
  "security.finding_resolved",
]);

function readPositiveId(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return String(Math.trunc(value));
  }
  if (typeof value === "string" && /^\d+$/.test(value) && Number(value) > 0) {
    return value;
  }
  return null;
}

export function buildInAppActionUrl(
  eventType: string,
  payload: Record<string, unknown>,
): string | null {
  const projectId = readPositiveId(payload.projectId);
  const environmentId = readPositiveId(payload.environmentId);
  const monitorId = readPositiveId(payload.monitorId);
  const invoiceId = readPositiveId(payload.invoiceId);
  const serverId = readPositiveId(payload.serverId);

  switch (eventType) {
    case "backup.failed":
      if (projectId && environmentId) {
        return `/projects/${projectId}?tab=backups&env=${environmentId}`;
      }
      if (projectId) return `/projects/${projectId}?tab=backups`;
      return "/backups";
    case "plugin-update.failed":
      if (projectId && environmentId) {
        return `/projects/${projectId}?tab=plugins&env=${environmentId}`;
      }
      if (projectId) return `/projects/${projectId}?tab=plugins`;
      return "/activity";
    case "sync.failed":
      if (projectId && environmentId) {
        return `/projects/${projectId}?tab=sync&env=${environmentId}`;
      }
      if (projectId) return `/projects/${projectId}?tab=sync`;
      return "/activity";
    case "monitor.down":
    case "monitor.ssl_expiry":
    case "monitor.dns_failed":
      return monitorId ? `/monitors/${monitorId}` : "/monitors";
    case "invoice.overdue":
      return invoiceId ? `/invoices/${invoiceId}` : "/invoices";
    case "security.critical_found":
    case "security.high_found":
    case "security.webshell_detected":
    case "security.new_privileged_user":
    case "security.finding_resolved":
      if (projectId && environmentId) {
        return `/projects/${projectId}?tab=security&env=${environmentId}`;
      }
      if (projectId) return `/projects/${projectId}?tab=security`;
      if (serverId) return `/servers/${serverId}`;
      return "/security?tab=findings";
    case "security.incident_detected": {
      const incidentId = readPositiveId(payload.incidentId);
      return incidentId
        ? `/security?tab=incidents&incidentId=${incidentId}`
        : "/security?tab=incidents";
    }
    case "security.attack_detected":
      return "/security?tab=incidents";
    case "security.baseline_drift":
      return "/security?tab=baseline";
    case "security.wpscan_key_warning":
      return "/settings/integrations?subtab=security-feeds";
    case "domain.expiring":
      return "/domains";
    case "security.ssh_login":
    case "security.ssh_failed_login_spike":
    case "security.file_changes":
    case "security.watcher_offline":
    case "security.process_anomaly":
    case "security.new_ssh_key":
    case "server.rebooted":
    case "server.updates_pending":
    case "server.resource_critical":
    case "server.hardware_degraded":
      return serverId ? `/servers/${serverId}` : "/servers";
    case "maintenance.completed":
      if (projectId && environmentId) {
        return `/projects/${projectId}?env=${environmentId}`;
      }
      if (serverId) return `/servers/${serverId}`;
      return "/servers";
    default:
      return null;
  }
}
