import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from "@nestjs/common";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import { createHmac } from "crypto";
import { NotificationsRepository } from "./notifications.repository";
import {
  CreateChannelDto,
  UpdateChannelDto,
  TestTelegramInlineDto,
  VerifyTelegramBotDto,
} from "./dto/notification.dto";
import { EncryptionService } from "../../common/encryption/encryption.service";
import {
  QUEUES,
  JOB_TYPES,
  NOTIFICATION_EVENT_LABELS,
  NotificationEventType,
  buildWebhookRequest,
  isValidTelegramBotToken,
  isValidTelegramChatId,
  redactTelegramSecrets,
  escapeTelegramHtml,
  buildTelegramSendMessageUrl,
  buildTelegramSendMessageBody,
} from "@bedrock-forge/shared";
import {
  assertSafeOutboundWebhookUrl,
  postSafeWebhook,
} from "@bedrock-forge/shared/ssrf";
import { normalizePage, normalizePageSize } from "../../common/pagination";

const RECOMMENDED_EVENTS_BACKFILL_KEY =
  "notifications_recommended_events_backfilled_v1";

const RECOMMENDED_ALERT_EVENTS: NotificationEventType[] = (
  Object.entries(NOTIFICATION_EVENT_LABELS) as Array<
    [NotificationEventType, { recommendedSecurity?: boolean }]
  >
)
  .filter(([, meta]) => meta.recommendedSecurity === true)
  .map(([event]) => event);

export interface ChannelDeliveryHealth {
  status: "healthy" | "degraded" | "failing" | "idle";
  sent_24h: number;
  failed_24h: number;
  last_sent_at: string | null;
  last_error: string | null;
  missing_recommended_events: string[];
}

@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly repo: NotificationsRepository,
    private readonly encryption: EncryptionService,
    @InjectQueue(QUEUES.NOTIFICATIONS) private readonly notifQueue: Queue,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      if (typeof this.repo.getAppSetting !== "function") return;
      const done = await this.repo.getAppSetting(RECOMMENDED_EVENTS_BACKFILL_KEY);
      if (done === "true") return;

      const channels = await this.repo.findAllChannels();
      let updatedCount = 0;
      for (const ch of channels) {
        if (
          ch.active &&
          Array.isArray(ch.events) &&
          ch.events.includes("security.critical_found")
        ) {
          const merged = Array.from(
            new Set([...ch.events, ...RECOMMENDED_ALERT_EVENTS]),
          );
          if (merged.length > ch.events.length) {
            await this.repo.updateChannel(Number(ch.id), { events: merged });
            updatedCount++;
          }
        }
      }
      await this.repo.setAppSetting(RECOMMENDED_EVENTS_BACKFILL_KEY, "true");
      if (updatedCount > 0) {
        this.logger.log(
          `Backfilled new recommended security & server events onto ${updatedCount} active alert channel(s)`,
        );
      }
    } catch (err) {
      this.logger.warn(
        `Notification channel event backfill skipped: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /* ── Channels ─────────────────────────────────────────────────────────── */

  async findAllChannels() {
    const since = new Date(Date.now() - 24 * 3600_000);
    const [channels, recentLogs] = await Promise.all([
      this.repo.findAllChannels(),
      typeof this.repo.findChannelLogsSince === "function"
        ? this.repo.findChannelLogsSince(since).catch(() => [])
        : Promise.resolve([]),
    ]);

    const logsByChannel = new Map<
      string,
      Array<{ status: string; error: string | null; created_at: Date }>
    >();
    for (const log of recentLogs) {
      const key = String(log.channel_id);
      const bucket = logsByChannel.get(key) ?? [];
      bucket.push(log);
      logsByChannel.set(key, bucket);
    }

    return channels.map((c) => ({
      ...this.sanitise(c),
      delivery_health: this.computeDeliveryHealth(
        c.events ?? [],
        logsByChannel.get(String(c.id)) ?? [],
      ),
    }));
  }

  async syncRecommendedEvents(id: number) {
    const ch = await this.repo.findChannelById(id);
    if (!ch) {
      throw new NotFoundException(`Notification channel #${id} not found`);
    }
    const merged = Array.from(
      new Set([...(ch.events ?? []), ...RECOMMENDED_ALERT_EVENTS]),
    );
    const updated = await this.repo.updateChannel(id, { events: merged });
    return {
      ...this.sanitise(updated),
      added_count: merged.length - (ch.events?.length ?? 0),
    };
  }

  async syncAllRecommendedEvents(): Promise<{ updatedChannels: number }> {
    const channels = await this.repo.findAllChannels();
    let updatedChannels = 0;
    for (const ch of channels) {
      if (!ch.active) continue;
      const merged = Array.from(
        new Set([...(ch.events ?? []), ...RECOMMENDED_ALERT_EVENTS]),
      );
      if (merged.length > (ch.events?.length ?? 0)) {
        await this.repo.updateChannel(Number(ch.id), { events: merged });
        updatedChannels++;
      }
    }
    return { updatedChannels };
  }

  private computeDeliveryHealth(
    subscribedEvents: string[],
    logs: Array<{ status: string; error: string | null; created_at: Date }>,
  ): ChannelDeliveryHealth {
    let sent24h = 0;
    let failed24h = 0;
    let lastSentAt: string | null = null;
    let lastError: string | null = null;

    for (const log of logs) {
      if (log.status === "sent") {
        sent24h++;
        if (!lastSentAt) lastSentAt = log.created_at.toISOString();
      } else {
        failed24h++;
        if (!lastError && log.error) lastError = log.error;
      }
    }

    const subscribedSet = new Set(subscribedEvents);
    const missingRecommended = RECOMMENDED_ALERT_EVENTS.filter(
      (ev) => !subscribedSet.has(ev),
    );

    let status: ChannelDeliveryHealth["status"] = "idle";
    if (sent24h === 0 && failed24h > 0) status = "failing";
    else if (failed24h > 0 && sent24h > 0) status = "degraded";
    else if (sent24h > 0) status = "healthy";

    return {
      status,
      sent_24h: sent24h,
      failed_24h: failed24h,
      last_sent_at: lastSentAt,
      last_error: lastError,
      missing_recommended_events: missingRecommended,
    };
  }

  async findChannelById(id: number) {
    const ch = await this.repo.findChannelById(id);
    if (!ch)
      throw new NotFoundException(`Notification channel #${id} not found`);
    return this.sanitise(ch);
  }

  async createChannel(dto: CreateChannelDto) {
    this.validateCreateChannelConfig(dto.type ?? "slack", dto);
    await this.assertChannelUrlsSafe(dto.google_chat_webhook_url, dto.webhook_url);

    const slackTokenEnc = dto.slack_bot_token
      ? this.encryption.encrypt(dto.slack_bot_token)
      : null;
    const googleChatWebhookEnc = dto.google_chat_webhook_url
      ? this.encryption.encrypt(dto.google_chat_webhook_url)
      : null;
    const webhookUrlEnc = dto.webhook_url
      ? this.encryption.encrypt(dto.webhook_url)
      : null;
    const webhookSecretEnc = dto.webhook_secret
      ? this.encryption.encrypt(dto.webhook_secret)
      : null;
    const telegramTokenEnc = dto.telegram_bot_token
      ? this.encryption.encrypt(dto.telegram_bot_token.trim())
      : null;

    const ch = await this.repo.createChannel({
      name: dto.name,
      type: dto.type ?? "slack",
      slack_bot_token_enc: slackTokenEnc,
      slack_channel_id: dto.slack_channel_id ?? null,
      google_chat_webhook_url_enc: googleChatWebhookEnc,
      webhook_url_enc: webhookUrlEnc,
      webhook_secret_enc: webhookSecretEnc,
      telegram_bot_token_enc: telegramTokenEnc,
      telegram_chat_id: dto.telegram_chat_id?.trim() || null,
      telegram_thread_id: dto.telegram_thread_id?.trim() || null,
      events: dto.events,
      active: dto.active ?? true,
    });

    return this.sanitise(ch);
  }


  async updateChannel(id: number, dto: UpdateChannelDto) {
    const existing = await this.repo.findChannelById(id);
    if (!existing)
      throw new NotFoundException(`Notification channel #${id} not found`);

    await this.assertChannelUrlsSafe(dto.google_chat_webhook_url, dto.webhook_url);

    const updateData: Parameters<typeof this.repo.updateChannel>[1] = {};
    if (dto.name !== undefined) updateData.name = dto.name;
    if (dto.type !== undefined) updateData.type = dto.type;
    if (dto.slack_channel_id !== undefined)
      updateData.slack_channel_id = dto.slack_channel_id;
    if (dto.google_chat_webhook_url !== undefined) {
      updateData.google_chat_webhook_url_enc = dto.google_chat_webhook_url
        ? this.encryption.encrypt(dto.google_chat_webhook_url)
        : null;
    }
    if (dto.webhook_url !== undefined) {
      updateData.webhook_url_enc = dto.webhook_url
        ? this.encryption.encrypt(dto.webhook_url)
        : null;
    }
    if (dto.webhook_secret !== undefined) {
      updateData.webhook_secret_enc = dto.webhook_secret
        ? this.encryption.encrypt(dto.webhook_secret)
        : null;
    }
    if (dto.telegram_bot_token !== undefined && dto.telegram_bot_token !== "") {
      if (!isValidTelegramBotToken(dto.telegram_bot_token)) {
        throw new BadRequestException(
          "Invalid Telegram Bot Token format (expected e.g. 123456789:ABCdef...)",
        );
      }
      updateData.telegram_bot_token_enc = this.encryption.encrypt(
        dto.telegram_bot_token.trim(),
      );
    }
    if (dto.telegram_chat_id !== undefined) {
      const trimmedChat = dto.telegram_chat_id.trim();
      if (trimmedChat && !isValidTelegramChatId(trimmedChat)) {
        throw new BadRequestException(
          "Invalid Telegram Chat ID (expected numeric ID like -1001234567890 or @channelusername)",
        );
      }
      updateData.telegram_chat_id = trimmedChat || null;
    }
    if (dto.telegram_thread_id !== undefined) {
      updateData.telegram_thread_id = dto.telegram_thread_id.trim() || null;
    }
    if (dto.events !== undefined) updateData.events = dto.events;

    if (dto.active !== undefined) updateData.active = dto.active;
    if (dto.slack_bot_token !== undefined) {
      updateData.slack_bot_token_enc = dto.slack_bot_token
        ? this.encryption.encrypt(dto.slack_bot_token)
        : null;
    }

    const existingRecord = existing as Record<string, unknown>;
    this.validateStoredChannelConfig({
      type: updateData.type ?? existing.type,
      active:
        updateData.active !== undefined ? updateData.active : existing.active,
      slack_bot_token_enc:
        updateData.slack_bot_token_enc !== undefined
          ? updateData.slack_bot_token_enc
          : existing.slack_bot_token_enc,
      slack_channel_id:
        updateData.slack_channel_id !== undefined
          ? updateData.slack_channel_id
          : existing.slack_channel_id,
      google_chat_webhook_url_enc:
        updateData.google_chat_webhook_url_enc !== undefined
          ? updateData.google_chat_webhook_url_enc
          : existing.google_chat_webhook_url_enc,
      webhook_url_enc:
        updateData.webhook_url_enc !== undefined
          ? updateData.webhook_url_enc
          : (existingRecord.webhook_url_enc as string | null),
      telegram_bot_token_enc:
        updateData.telegram_bot_token_enc !== undefined
          ? updateData.telegram_bot_token_enc
          : (existingRecord.telegram_bot_token_enc as string | null),
      telegram_chat_id:
        updateData.telegram_chat_id !== undefined
          ? updateData.telegram_chat_id
          : (existingRecord.telegram_chat_id as string | null),
    });


    const ch = await this.repo.updateChannel(id, updateData);
    return this.sanitise(ch);
  }

  async removeChannel(id: number) {
    await this.findChannelById(id);
    return this.repo.removeChannel(id);
  }

  /* ── Dispatch ─────────────────────────────────────────────────────────── */

  /**
   * Enqueue a notification job. The worker processes it and calls providers.
   * Fire-and-forget — never awaited in the hot path.
   */
  dispatch(
    eventType: NotificationEventType | string,
    payload: Record<string, unknown>,
  ): void {
    this.notifQueue
      .add(
        JOB_TYPES.NOTIFICATION_SEND,
        { eventType, payload },
        { attempts: 3, removeOnFail: 100 },
      )
      .catch(() => {
        // Silently swallow — notification failures must never break primary ops
      });
  }

  /* ── Test ─────────────────────────────────────────────────────────────── */

  async verifyTelegramBot(dto: VerifyTelegramBotDto): Promise<{
    ok: boolean;
    botUsername?: string;
    botName?: string;
    detectedChats?: Array<{ chatId: string; title: string; type: string }>;
    error?: string;
    message?: string;
  }> {
    const token = dto.telegram_bot_token.trim();
    if (!isValidTelegramBotToken(token)) {
      const msg = "Invalid Bot Token format (expected e.g. 123456789:ABCdef...)";
      return { ok: false, error: msg, message: msg };
    }

    try {
      const meRes = await postSafeWebhook(
        `https://api.telegram.org/bot${token}/getMe`,
        {
          headers: { "Content-Type": "application/json" },
          body: "{}",
        },
      );
      if (!meRes.ok) {
        const msg =
          meRes.status === 401
            ? "Telegram rejected the Bot Token (401 Unauthorized). Check the token from @BotFather."
            : `Telegram getMe failed with HTTP ${meRes.status}`;
        return { ok: false, error: msg, message: msg };
      }

      const meJson = JSON.parse(await meRes.text()) as {
        ok?: boolean;
        result?: { username?: string; first_name?: string };
      };
      const botUsername = meJson.result?.username ?? undefined;
      const botName = meJson.result?.first_name ?? undefined;

      const detectedChats: Array<{ chatId: string; title: string; type: string }> =
        [];
      try {
        const updatesRes = await postSafeWebhook(
          `https://api.telegram.org/bot${token}/getUpdates`,
          {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ limit: 15, timeout: 0 }),
          },
        );
        if (updatesRes.ok) {
          const updatesJson = JSON.parse(await updatesRes.text()) as {
            result?: Array<{
              message?: {
                chat?: {
                  id?: number | string;
                  title?: string;
                  username?: string;
                  first_name?: string;
                  type?: string;
                };
              };
              my_chat_member?: {
                chat?: {
                  id?: number | string;
                  title?: string;
                  username?: string;
                  first_name?: string;
                  type?: string;
                };
              };
              channel_post?: {
                chat?: {
                  id?: number | string;
                  title?: string;
                  username?: string;
                  first_name?: string;
                  type?: string;
                };
              };
            }>;
          };
          const seen = new Set<string>();
          for (const upd of (updatesJson.result ?? []).slice().reverse()) {
            const chat =
              upd.message?.chat ??
              upd.my_chat_member?.chat ??
              upd.channel_post?.chat;
            if (!chat || chat.id === undefined || chat.id === null) continue;
            const chatId = String(chat.id);
            if (seen.has(chatId)) continue;
            seen.add(chatId);
            const title =
              chat.title ||
              (chat.username ? `@${chat.username}` : chat.first_name) ||
              chatId;
            detectedChats.push({
              chatId,
              title,
              type: chat.type ?? "private",
            });
            if (detectedChats.length >= 6) break;
          }
        }
      } catch {
        // Chat auto-discovery is best-effort; manual Chat ID entry always works
      }

      return {
        ok: true,
        botUsername,
        botName,
        detectedChats,
        message: botUsername
          ? `Verified @${botUsername}${detectedChats.length > 0 ? ` · ${detectedChats.length} recent chat(s) found` : ""}`
          : "Telegram Bot Token verified",
      };
    } catch (err: unknown) {
      const safeErr = redactTelegramSecrets(
        err instanceof Error ? err.message : String(err),
      );
      return { ok: false, error: safeErr, message: safeErr };
    }
  }

  async testTelegramInline(
    dto: TestTelegramInlineDto,
  ): Promise<{ ok: boolean; error?: string; message?: string }> {
    const token = dto.telegram_bot_token.trim();
    const chatId = dto.telegram_chat_id.trim();
    if (!isValidTelegramBotToken(token)) {
      return {
        ok: false,
        error: "Invalid Bot Token format (expected e.g. 123456789:ABCdef...)",
        message: "Invalid Bot Token format (expected e.g. 123456789:ABCdef...)",
      };
    }
    if (!isValidTelegramChatId(chatId)) {
      return {
        ok: false,
        error: "Invalid Chat ID (expected numeric ID like -1001234567890 or @channelusername)",
        message: "Invalid Chat ID (expected numeric ID like -1001234567890 or @channelusername)",
      };
    }

    try {
      await this.postTelegramMessage(
        token,
        chatId,
        `✅ <b>Bedrock Forge</b> — Telegram connection verified!\nSecurity and operational alerts will arrive in this chat.`,
        dto.telegram_thread_id,
      );
      return { ok: true, message: "Telegram test message delivered successfully!" };
    } catch (err: unknown) {
      const safeErr = redactTelegramSecrets(
        err instanceof Error ? err.message : String(err),
      );
      return { ok: false, error: safeErr, message: safeErr };
    }
  }

  async testChannel(
    id: number,
  ): Promise<{ ok: boolean; error?: string; message?: string }> {
    const ch = await this.repo.findChannelById(id);
    if (!ch)
      throw new NotFoundException(`Notification channel #${id} not found`);

    try {
      if (ch.type === "telegram") {
        const chRecord = ch as Record<string, unknown>;
        const tokenEnc = chRecord.telegram_bot_token_enc as string | null;
        const chatId = chRecord.telegram_chat_id as string | null;
        const threadId = chRecord.telegram_thread_id as string | null | undefined;
        if (!tokenEnc || !chatId) {
          return {
            ok: false,
            error: "Missing Telegram bot token or chat ID",
            message: "Missing Telegram bot token or chat ID",
          };
        }
        const token = this.encryption.decrypt(tokenEnc);
        await this.postTelegramMessage(
          token,
          chatId,
          `✅ <b>Bedrock Forge</b> — Test notification from channel <b>${escapeTelegramHtml(ch.name)}</b>`,
          threadId,
        );
      } else if (ch.type === "google_chat") {
        if (!ch.google_chat_webhook_url_enc) {
          return {
            ok: false,
            error: "Missing Google Chat webhook URL",
            message: "Missing Google Chat webhook URL",
          };
        }

        const webhookUrl = this.encryption.decrypt(
          ch.google_chat_webhook_url_enc,
        );
        await this.postGoogleChatMessage(
          webhookUrl,
          `Bedrock Forge - test notification from channel ${ch.name}`,
        );
      } else if (ch.type === "discord") {
        const webhookUrlEnc = (ch as Record<string, unknown>).webhook_url_enc as string | null;
        if (!webhookUrlEnc) {
          return {
            ok: false,
            error: "Missing Discord webhook URL",
            message: "Missing Discord webhook URL",
          };
        }
        const webhookUrl = this.encryption.decrypt(webhookUrlEnc);
        await this.postDiscordMessage(
          webhookUrl,
          `Bedrock Forge - test notification from channel **${ch.name}**`,
        );
      } else if (ch.type === "webhook") {
        const webhookUrlEnc = (ch as Record<string, unknown>).webhook_url_enc as string | null;
        if (!webhookUrlEnc) {
          return { ok: false, error: "Missing webhook URL", message: "Missing webhook URL" };
        }
        const webhookUrl = this.encryption.decrypt(webhookUrlEnc);
        const webhookSecretEnc = (ch as Record<string, unknown>)
          .webhook_secret_enc as string | null | undefined;
        const secret = webhookSecretEnc
          ? this.encryption.decrypt(webhookSecretEnc)
          : null;
        const { body, headers } = buildWebhookRequest({
          event: "test",
          payload: { message: `Test from channel ${ch.name}` },
          signBody: secret
            ? (rawBody) => createHmac("sha256", secret).update(rawBody).digest("hex")
            : undefined,
        });
        const res = await postSafeWebhook(webhookUrl, {
          headers,
          body,
        });
        if (!res.ok) {
          const respBody = await res.text().catch(() => "");
          throw new Error(`Webhook returned ${res.status}: ${respBody}`);
        }
      } else {
        const { WebClient } = await import("@slack/web-api");
        if (!ch.slack_bot_token_enc || !ch.slack_channel_id) {
          return {
            ok: false,
            error: "Missing bot token or channel ID",
            message: "Missing bot token or channel ID",
          };
        }

        const token = this.encryption.decrypt(ch.slack_bot_token_enc);
        const slack = new WebClient(token);
        await slack.chat.postMessage({
          channel: ch.slack_channel_id,
          text: `Bedrock Forge - test notification from channel *${ch.name}*`,
        });
      }


      await this.repo.createLog({
        channel_id: Number(ch.id),
        event_type: "test",
        payload: { message: "Test notification" },
        status: "sent",
      });

      return { ok: true };
    } catch (err: unknown) {
      const raw = redactTelegramSecrets(
        err instanceof Error ? err.message : String(err),
      );
      const msg = raw.includes("channel_not_found")
        ? `Channel not found. If this is a private channel, invite the bot first: /invite @BotName in Slack.`
        : raw;
      await this.repo.createLog({
        channel_id: Number(ch.id),
        event_type: "test",
        payload: { message: "Test notification" },
        status: "failed",
        error: msg,
      });
      return { ok: false, error: msg, message: msg };
    }
  }

  /* ── Logs ─────────────────────────────────────────────────────────────── */

  findRecentLogs(limit?: number) {
    return this.repo.findRecentLogs(normalizePageSize(limit, 50));
  }

  /* ── Private ─────────────────────────────────────────────────────────── */

  private sanitise(ch: {
    id: bigint;
    name: string;
    type: string;
    slack_bot_token_enc: string | null;
    slack_channel_id: string | null;
    google_chat_webhook_url_enc: string | null;
    events: string[];
    active: boolean;
    created_at: Date;
    updated_at: Date;
  } & Record<string, unknown>) {
    return {
      id: Number(ch.id),
      name: ch.name,
      type: ch.type,
      has_token: !!ch.slack_bot_token_enc,
      has_webhook: !!ch.google_chat_webhook_url_enc,
      has_webhook_url: !!ch.webhook_url_enc,
      has_telegram_token: !!ch.telegram_bot_token_enc,
      google_chat_configured: !!ch.google_chat_webhook_url_enc,
      slack_channel_id: ch.slack_channel_id,
      telegram_chat_id: (ch.telegram_chat_id as string | null) ?? null,
      telegram_thread_id: (ch.telegram_thread_id as string | null) ?? null,
      events: ch.events,
      active: ch.active,
      created_at: ch.created_at,
      updated_at: ch.updated_at,
    };
  }


  private validateCreateChannelConfig(type: string, dto: CreateChannelDto) {
    if (type === "telegram") {
      if (!dto.telegram_bot_token || !dto.telegram_chat_id) {
        throw new BadRequestException(
          "Telegram bot token and chat ID are required",
        );
      }
      if (!isValidTelegramBotToken(dto.telegram_bot_token)) {
        throw new BadRequestException(
          "Invalid Telegram Bot Token format (expected e.g. 123456789:ABCdef...)",
        );
      }
      if (!isValidTelegramChatId(dto.telegram_chat_id)) {
        throw new BadRequestException(
          "Invalid Telegram Chat ID (expected numeric ID like -1001234567890 or @channelusername)",
        );
      }
      return;
    }

    if (type === "slack") {
      if (!dto.slack_bot_token || !dto.slack_channel_id)
        throw new BadRequestException(
          "Slack bot token and channel ID are required",
        );
      return;
    }

    if (type === "google_chat") {
      if (!dto.google_chat_webhook_url)
        throw new BadRequestException("Google Chat webhook URL is required");
      return;
    }

    if (type === "webhook" || type === "discord") {
      if (!dto.webhook_url)
        throw new BadRequestException(
          type === "discord"
            ? "Discord webhook URL is required"
            : "Webhook URL is required for webhook type channels",
        );
      return;
    }

    throw new BadRequestException(
      `Unsupported notification channel type: ${type}`,
    );
  }


  private validateStoredChannelConfig(ch: {
    type: string;
    active: boolean;
    slack_bot_token_enc: string | null;
    slack_channel_id: string | null;
    google_chat_webhook_url_enc: string | null;
    webhook_url_enc?: string | null;
    telegram_bot_token_enc?: string | null;
    telegram_chat_id?: string | null;
  }) {
    if (!ch.active) return;

    if (
      ch.type === "telegram" &&
      (!ch.telegram_bot_token_enc || !ch.telegram_chat_id)
    ) {
      throw new BadRequestException(
        "Telegram bot token and chat ID are required",
      );
    }
    if (ch.type === "google_chat" && !ch.google_chat_webhook_url_enc) {
      throw new BadRequestException("Google Chat webhook URL is required");
    }
    if (
      ch.type === "slack" &&
      (!ch.slack_bot_token_enc || !ch.slack_channel_id)
    ) {
      throw new BadRequestException(
        "Slack bot token and channel ID are required",
      );
    }
    if ((ch.type === "webhook" || ch.type === "discord") && !ch.webhook_url_enc) {
      throw new BadRequestException(
        ch.type === "discord"
          ? "Discord webhook URL is required"
          : "Webhook URL is required",
      );
    }
  }


  private async assertChannelUrlsSafe(
    googleChatUrl?: string,
    webhookUrl?: string,
  ): Promise<void> {
    for (const candidate of [googleChatUrl, webhookUrl]) {
      if (!candidate) continue;
      try {
        await assertSafeOutboundWebhookUrl(candidate);
      } catch (err) {
        throw new BadRequestException(
          err instanceof Error ? err.message : "Invalid or unsafe webhook URL",
        );
      }
    }
  }

  private async postGoogleChatMessage(webhookUrl: string, text: string) {
    const res = await postSafeWebhook(webhookUrl, {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Google Chat returned ${res.status}: ${body}`);
    }
  }

  private async postTelegramMessage(
    botToken: string,
    chatId: string,
    htmlText: string,
    threadId?: string | null,
  ): Promise<void> {
    const url = buildTelegramSendMessageUrl(botToken);
    const body = buildTelegramSendMessageBody({
      chatId,
      htmlText,
      threadId,
    });
    const res = await postSafeWebhook(url, {
      headers: { "Content-Type": "application/json" },
      body,
    });
    if (!res.ok) {
      const respText = await res.text().catch(() => "");
      let description = respText;
      try {
        const parsed = JSON.parse(respText) as { description?: string };
        if (parsed.description) description = parsed.description;
      } catch {
        // Keep raw body
      }
      if (description.includes("chat not found")) {
        throw new Error(
          `Telegram chat not found (${chatId}). Start a chat with your bot or add it to the target group/channel first.`,
        );
      }
      if (res.status === 401 || description.toLowerCase().includes("unauthorized")) {
        throw new Error(
          "Telegram rejected the Bot Token (401 Unauthorized). Verify the token from @BotFather.",
        );
      }
      throw new Error(
        redactTelegramSecrets(`Telegram returned ${res.status}: ${description}`),
      );
    }
  }

  private async postDiscordMessage(webhookUrl: string, description: string) {
    const res = await postSafeWebhook(webhookUrl, {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "Bedrock Forge",
        embeds: [
          {
            title: "Bedrock Forge Test",
            description,
            color: 0x3b82f6,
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

  /* ── Inbox ─────────────────────────────────────────────────────────── */

  async getUnreadCount(userId: number): Promise<{ count: number }> {
    const count = await this.repo.countUnread(userId);
    return { count };
  }

  async findInbox(
    userId: number,
    opts: { page: number; limit: number; unread?: boolean },
  ) {
    const page = normalizePage(opts.page);
    const limit = normalizePageSize(opts.limit);
    const [items, total] = await this.repo.findForUser(userId, {
      ...opts,
      page,
      limit,
    });
    return {
      data: items.map((n) => ({
        ...n,
        id: Number(n.id),
        user_id: Number(n.user_id),
      })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async markRead(id: number, userId: number) {
    await this.repo.markRead(id, userId);
    return { ok: true };
  }

  async markAllRead(userId: number) {
    await this.repo.markAllRead(userId);
    return { ok: true };
  }
}
