import { z } from "zod";

export interface MonitorEnvironmentOption {
  id: number;
  type: string;
  url: string;
  project: { name: string };
}

export interface Monitor {
  id: number;
  enabled: boolean;
  interval_seconds: number;
  last_checked_at: string | null;
  last_status: number | null;
  last_is_up?: boolean | null;
  last_error?: string | null;
  last_response_ms: number | null;
  uptime_pct: number | string | null;
  check_ssl: boolean;
  ssl_expires_at: string | null;
  ssl_issuer: string | null;
  ssl_days_remaining: number | null;
  ssl_alert_days: number | null;
  check_dns: boolean;
  dns_resolves: boolean | null;
  check_keyword: boolean;
  keyword: string | null;
  keyword_found: boolean | null;
  environment: { id: number; url: string; type: string };
}

export interface PaginatedMonitors {
  items: Monitor[];
  total: number;
}

export const MONITOR_PAGE_LIMIT = 10;

export const MONITOR_INTERVALS = [
  { value: "30", label: "30 seconds" },
  { value: "60", label: "1 minute" },
  { value: "300", label: "5 minutes" },
  { value: "600", label: "10 minutes" },
  { value: "1800", label: "30 minutes" },
];

export const monitorSchema = z
  .object({
    environment_id: z.coerce
      .number({ invalid_type_error: "Environment is required" })
      .positive("Environment is required"),
    interval_seconds: z.coerce.number().default(60),
    check_ssl: z.boolean().default(false),
    ssl_alert_days: z.coerce
      .number()
      .int()
      .min(1)
      .max(365)
      .optional()
      .nullable(),
    check_dns: z.boolean().default(false),
    check_keyword: z.boolean().default(false),
    keyword: z.string().max(200).optional().nullable(),
  })
  .refine(
    (d) => !d.check_keyword || (d.keyword && d.keyword.trim().length > 0),
    {
      message: "Keyword is required when keyword check is enabled",
      path: ["keyword"],
    },
  );

export type MonitorForm = z.infer<typeof monitorSchema>;
