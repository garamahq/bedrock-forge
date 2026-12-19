export interface WebhookEnvelope {
  event: string;
  payload: Record<string, unknown>;
  timestamp: string;
  source: string;
}

export interface BuildWebhookRequestOptions {
  event: string;
  payload: Record<string, unknown>;
  source?: string;
  timestamp?: string;
  signBody?: (body: string) => string | null | undefined;
}

/**
 * Build canonical JSON payload and headers for outgoing Forge webhooks,
 * ensuring API test deliveries and worker dispatches share the exact contract.
 */
export function buildWebhookRequest(options: BuildWebhookRequestOptions): {
  body: string;
  headers: Record<string, string>;
} {
  const envelope: WebhookEnvelope = {
    event: options.event,
    payload: options.payload,
    timestamp: options.timestamp ?? new Date().toISOString(),
    source: options.source ?? "bedrock-forge",
  };

  const body = JSON.stringify(envelope);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Forge-Event": options.event,
  };

  const signature = options.signBody?.(body);
  if (signature) {
    headers["X-Forge-Signature"] = signature.startsWith("sha256=")
      ? signature
      : `sha256=${signature}`;
  }

  return { body, headers };
}

// ─── Telegram Bot Helpers (Browser & Worker Safe) ─────────────────────────────

const TELEGRAM_BOT_TOKEN_RE = /^\d{6,16}:[A-Za-z0-9_-]{25,100}$/;
const TELEGRAM_CHAT_ID_RE = /^(?:@[A-Za-z0-9_]{4,64}|-?\d{5,20})$/;
const TELEGRAM_SECRET_REDACT_RE = /bot\d{5,20}:[A-Za-z0-9_-]{20,120}/gi;
const RAW_TELEGRAM_TOKEN_REDACT_RE = /\b\d{6,16}:[A-Za-z0-9_-]{25,100}\b/g;

export function isValidTelegramBotToken(token: string): boolean {
  return TELEGRAM_BOT_TOKEN_RE.test(token.trim());
}

export function isValidTelegramChatId(chatId: string): boolean {
  return TELEGRAM_CHAT_ID_RE.test(chatId.trim());
}

/**
 * Scrubs any Telegram bot token from error strings, URLs, or response excerpts
 * before logging or persisting to `notification_logs.error`.
 */
export function redactTelegramSecrets(input: string): string {
  if (!input) return input;
  return input
    .replace(TELEGRAM_SECRET_REDACT_RE, "bot[REDACTED]")
    .replace(RAW_TELEGRAM_TOKEN_REDACT_RE, "[REDACTED_BOT_TOKEN]");
}

/**
 * Escapes arbitrary strings for Telegram `parse_mode: "HTML"` so file paths,
 * `<script>`/`<iframe>` snippets, and stack traces never cause HTTP 400 entity errors.
 */
export function escapeTelegramHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildTelegramSendMessageUrl(botToken: string): string {
  return `https://api.telegram.org/bot${botToken.trim()}/sendMessage`;
}

export interface BuildTelegramPayloadOptions {
  chatId: string;
  htmlText: string;
  threadId?: string | number | null;
  buttonLabel?: string;
  buttonUrl?: string | null;
}

export function buildTelegramSendMessageBody(
  options: BuildTelegramPayloadOptions,
): string {
  const payload: Record<string, unknown> = {
    chat_id: options.chatId.trim(),
    text: options.htmlText.slice(0, 4050),
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };

  if (options.threadId !== undefined && options.threadId !== null) {
    const parsedThread = Number(String(options.threadId).trim());
    if (Number.isInteger(parsedThread) && parsedThread > 0) {
      payload.message_thread_id = parsedThread;
    }
  }

  if (
    options.buttonLabel &&
    options.buttonUrl &&
    /^https?:\/\//i.test(options.buttonUrl)
  ) {
    try {
      const parsed = new URL(options.buttonUrl);
      // Telegram rejects localhost/non-public inline keyboard button URLs with HTTP 400
      if (
        parsed.hostname !== "localhost" &&
        !parsed.hostname.endsWith(".local") &&
        parsed.hostname !== "127.0.0.1"
      ) {
        payload.reply_markup = {
          inline_keyboard: [
            [{ text: options.buttonLabel, url: options.buttonUrl }],
          ],
        };
      }
    } catch {
      // Ignore malformed action URL
    }
  }

  return JSON.stringify(payload);
}
