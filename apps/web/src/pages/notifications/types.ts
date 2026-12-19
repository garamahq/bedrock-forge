import {
  NOTIFICATION_EVENTS,
  NOTIFICATION_EVENT_LABELS,
  type NotificationEventType,
} from "@bedrock-forge/shared";

export const EVENT_GROUPS: Record<string, readonly NotificationEventType[]> = {
  Security: NOTIFICATION_EVENTS.security,
  Monitoring: NOTIFICATION_EVENTS.monitoring,
  Jobs: NOTIFICATION_EVENTS.jobs,
  Servers: NOTIFICATION_EVENTS.servers,
  Billing: NOTIFICATION_EVENTS.billing,
  Users: NOTIFICATION_EVENTS.users,
  Reports: NOTIFICATION_EVENTS.reports,
};

export const ALL_EVENTS: string[] = Object.values(EVENT_GROUPS).flat();

export const RECOMMENDED_SECURITY_EVENTS: string[] = (
  Object.entries(NOTIFICATION_EVENT_LABELS) as Array<
    [NotificationEventType, { recommendedSecurity?: boolean }]
  >
)
  .filter(([, meta]) => Boolean(meta.recommendedSecurity))
  .map(([eventKey]) => eventKey);

export function getEventLabel(ev: string): string {
  return (
    NOTIFICATION_EVENT_LABELS[ev as NotificationEventType]?.label ?? ev
  );
}

export interface ChannelDeliveryHealth {
  status: "healthy" | "degraded" | "failing" | "idle";
  sent_24h: number;
  failed_24h: number;
  last_sent_at: string | null;
  last_error: string | null;
  missing_recommended_events: string[];
}

export interface NotificationChannel {
  id: number;
  name: string;
  type: "telegram" | "slack" | "google_chat" | "webhook" | "discord";
  slack_channel_id: string | null;
  telegram_chat_id?: string | null;
  telegram_thread_id?: string | null;
  has_token: boolean;
  has_webhook: boolean;
  has_webhook_url: boolean;
  has_telegram_token?: boolean;
  events: string[];
  active: boolean;
  created_at: string;
  delivery_health?: ChannelDeliveryHealth;
}

export interface NotificationLog {
  id: number;
  event_type: string;
  status: "sent" | "failed";
  error: string | null;
  created_at: string;
  channel: { name: string } | null;
}

export interface DetectedTelegramChat {
  chatId: string;
  title: string;
  type: string;
}

export function formatChannelType(type: NotificationChannel["type"]): string {
  switch (type) {
    case "telegram":
      return "Telegram";
    case "google_chat":
      return "Google Chat";
    case "discord":
      return "Discord";
    case "webhook":
      return "Webhook";
    default:
      return "Slack";
  }
}
