import { z } from "zod";

// ─── Shared Domain Types ─────────────────────────────────────────────────────

/**
 * WordPress database credentials extracted from wp-config.php or .env files.
 * Used by CredentialParserService and callers in both api and worker.
 */
export interface WpDbCredentials {
  dbName: string;
  dbUser: string;
  dbPassword: string;
  dbHost: string;
}

// ─── Job Payload Types ────────────────────────────────────────────────────────
// These schemas describe exactly what is enqueued — workers fetch server/path
// details from Prisma directly, so payloads are minimal (IDs + type only).

export const BackupCreatePayloadSchema = z.object({
  environmentId: z.number().int().positive(),
  type: z.enum(["full", "db_only", "files_only", "incremental"]),
  jobExecutionId: z.number().int().positive(),
  backupId: z.number().int().positive(),
});
export type BackupCreatePayload = z.infer<typeof BackupCreatePayloadSchema>;

export const BackupRestorePayloadSchema = z.object({
  backupId: z.number().int().positive(),
  environmentId: z.number().int().positive(),
  jobExecutionId: z.number().int().positive(),
});
export type BackupRestorePayload = z.infer<typeof BackupRestorePayloadSchema>;

export const BackupDeleteFilePayloadSchema = z.object({
  filePath: z.string().min(1),
  backupId: z.number().int().positive().optional(),
});
export type BackupDeleteFilePayload = z.infer<
  typeof BackupDeleteFilePayloadSchema
>;

export const BackupScheduledPayloadSchema = z.object({
  scheduleId: z.number().int().positive(),
  environmentId: z.number().int().positive(),
  type: z.enum(["full", "db_only", "files_only", "incremental"]),
});
export type BackupScheduledPayload = z.infer<
  typeof BackupScheduledPayloadSchema
>;

// ─── BackupSchedule Domain Types ─────────────────────────────────────────────

export type BackupFrequency = "daily" | "weekly" | "monthly";

export interface BackupSchedule {
  id: number;
  environment_id: number;
  type: "full" | "db_only" | "files_only" | "incremental";
  frequency: BackupFrequency;
  hour: number;
  minute: number;
  day_of_week: number | null;
  day_of_month: number | null;
  enabled: boolean;
  last_run_at: string | null;
  next_run_at: string | null;
  retention_count: number | null;
  retention_days: number | null;
  created_at: string;
  updated_at: string;
}

export const PluginScanRunPayloadSchema = z.object({
  environmentId: z.number().int().positive(),
  jobExecutionId: z.number().int().positive(),
});
export type PluginScanRunPayload = z.infer<typeof PluginScanRunPayloadSchema>;

export const PluginManagePayloadSchema = z.object({
  environmentId: z.number().int().positive(),
  jobExecutionId: z.number().int().positive(),
  action: z.enum([
    "add",
    "remove",
    "update",
    "update-all",
    "change-constraint",
    "read",
    "activate",
    "deactivate",
    "delete",
    "migrate-to-composer",
  ]),
  /** wpackagist-plugin/slug — required for add/remove/update/change-constraint, omit for update-all/read */
  slug: z.string().optional(),
  /** Version constraint e.g. "^1.5" — only relevant for add */
  version: z.string().optional(),
  /** New version constraint — only for change-constraint action */
  constraint: z.string().optional(),
  /** Workflow to use: composer or manual. Defaults to composer if bedrock, manual otherwise */
  workflow: z.enum(["composer", "manual"]).optional(),
  /** Skip safety backup before making changes */
  skipSafetyBackup: z.boolean().default(false),
});
export type PluginManagePayload = z.infer<typeof PluginManagePayloadSchema>;

export const PluginScheduledUpdatePayloadSchema = z.object({
  scheduleId: z.number().int().positive(),
  environmentId: z.number().int().positive(),
});
export type PluginScheduledUpdatePayload = z.infer<
  typeof PluginScheduledUpdatePayloadSchema
>;

export const SyncClonePayloadSchema = z
  .object({
    sourceEnvironmentId: z.number().int().positive(),
    targetEnvironmentId: z.number().int().positive(),
    jobExecutionId: z.number().int().positive(),
    skipSafetyBackup: z.boolean().default(false).optional(),
  })
  .refine((d) => d.sourceEnvironmentId !== d.targetEnvironmentId, {
    message: "Source and target environments must be different",
    path: ["targetEnvironmentId"],
  });
export type SyncClonePayload = z.infer<typeof SyncClonePayloadSchema>;

export const SyncPushPayloadSchema = z
  .object({
    sourceEnvironmentId: z.number().int().positive(),
    targetEnvironmentId: z.number().int().positive(),
    scope: z.enum(["database", "files", "both"]),
    jobExecutionId: z.number().int().positive(),
    skipSafetyBackup: z.boolean().default(false).optional(),
  })
  .refine((d) => d.sourceEnvironmentId !== d.targetEnvironmentId, {
    message: "Source and target environments must be different",
    path: ["targetEnvironmentId"],
  });
export type SyncPushPayload = z.infer<typeof SyncPushPayloadSchema>;

export const MonitorCheckPayloadSchema = z.object({
  monitorId: z.number().int().positive(),
});
export type MonitorCheckPayload = z.infer<typeof MonitorCheckPayloadSchema>;

export const LighthouseAuditPayloadSchema = z.object({
  auditId: z.number().int().positive(),
  environmentId: z.number().int().positive(),
  url: z.string().url(),
  strategy: z.enum(["mobile", "desktop"]),
  jobExecutionId: z.number().int().positive().optional(),
});
export type LighthouseAuditPayload = z.infer<
  typeof LighthouseAuditPayloadSchema
>;

// ─── Monitor HTTP Status Classification ─────────────────────────────────────

export function isHttpStatusWorking(
  statusCode: number | null | undefined,
): boolean {
  return (
    statusCode !== null &&
    statusCode !== undefined &&
    statusCode >= 200 &&
    statusCode < 400
  );
}

/**
 * Determine whether a monitor is effectively healthy.
 * Prefers `last_is_up` (which captures HTTP 200 PHP/WP fatal errors and confirmation failures),
 * and falls back to `isHttpStatusWorking(last_status)` for legacy rows where `last_is_up` is null.
 */
export function isMonitorWorking(monitor: {
  last_status: number | null | undefined;
  last_is_up?: boolean | null | undefined;
}): boolean {
  if (monitor.last_is_up !== null && monitor.last_is_up !== undefined) {
    return monitor.last_is_up;
  }
  return isHttpStatusWorking(monitor.last_status);
}

export function isHttpStatusFailure(
  statusCode: number | null | undefined,
): boolean {
  return (
    statusCode !== null &&
    statusCode !== undefined &&
    statusCode >= 400 &&
    statusCode < 600
  );
}

export const DomainWhoisPayloadSchema = z.object({
  domainId: z.number().int().positive(),
  domainName: z.string().min(1),
});
export type DomainWhoisPayload = z.infer<typeof DomainWhoisPayloadSchema>;

export const SAFE_DB_HOST_RE = /^[a-zA-Z0-9._:\-\[\]\/]+$/;

export function isValidDbHost(host: string): boolean {
  const trimmed = host.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= 255 &&
    SAFE_DB_HOST_RE.test(trimmed)
  );
}

// Workers fetch project/server/rootPath from Prisma using the environmentId.
export const CreateBedrockPayloadSchema = z.object({
  environmentId: z.number().int().positive(),
  jobExecutionId: z.number().int().positive(),
  /** Present when CyberPanel provisioning is required */
  cyberpanel: z
    .object({
      domain: z.string(),
      dbName: z.string(),
      dbUser: z.string(),
      dbPassword: z.string().optional(),
      dbHost: z.string().trim().min(1).max(255).default("localhost"),
      phpVersion: z.string().default("8.3"),
      adminEmail: z.string().optional(),
    })
    .optional(),
  /** If set, clone this environment's DB + files instead of fresh Bedrock install */
  sourceEnvironmentId: z.number().int().positive().optional(),
});
export type CreateBedrockPayload = z.infer<typeof CreateBedrockPayloadSchema>;

export const ProjectArchivePayloadSchema = z.object({
  projectId: z.number().int().positive(),
  jobExecutionId: z.number().int().positive(),
  createBackup: z.boolean().default(true),
  deleteFromCyberpanel: z.boolean().default(true),
  deleteProject: z.boolean().default(false).optional(),
});
export type ProjectArchivePayload = z.infer<typeof ProjectArchivePayloadSchema>;

export const ProjectRestorePayloadSchema = z.object({
  projectId: z.number().int().positive(),
  jobExecutionId: z.number().int().positive(),
  environmentBackups: z.record(z.string(), z.number()),
});
export type ProjectRestorePayload = z.infer<typeof ProjectRestorePayloadSchema>;

export const EnvironmentDecommissionPayloadSchema = z.object({
  environmentId: z.number().int().positive(),
  jobExecutionId: z.number().int().positive(),
  deleteFromCyberpanel: z.boolean().default(true),
});
export type EnvironmentDecommissionPayload = z.infer<
  typeof EnvironmentDecommissionPayloadSchema
>;

// ─── WS Payload Types ─────────────────────────────────────────────────────────

export interface JobProgressEvent {
  jobId: string;
  queueName: string;
  progress: number;
  step?: string;
  environmentId?: number;
}

export interface JobCompletedEvent {
  jobId: string;
  queueName: string;
  result?: unknown;
  environmentId?: number;
}

export interface JobFailedEvent {
  jobId: string;
  queueName: string;
  error: string;
  attempt: number;
  environmentId?: number;
}

export interface MonitorResultEvent {
  monitorId: number;
  environmentId: number;
  statusCode: number;
  responseMs: number;
  isUp: boolean;
  checkedAt: string;
}

export interface JobLogEvent {
  jobExecutionId: number;
  environmentId?: number;
  entry: {
    ts: string;
    step: string;
    level: "info" | "warn" | "error";
    detail?: string;
    command?: string;
    stdout?: string;
    stderr?: string;
    exitCode?: number;
    durationMs?: number;
  };
}

// ─── Custom Plugin Payload Types ─────────────────────────────────────────────

export const CustomPluginManagePayloadSchema = z.object({
  environmentId: z.number().int().positive(),
  jobExecutionId: z.number().int().positive(),
  action: z.enum(["add", "remove", "update"]),
  customPluginId: z.number().int().positive(),
  slug: z.string().regex(/^[a-z0-9_-]+$/),
  repoUrl: z.string().min(1),
  repoPath: z.string().default("."),
  type: z.enum(["plugin", "theme"]),
});
export type CustomPluginManagePayload = z.infer<
  typeof CustomPluginManagePayloadSchema
>;

// ─── Theme Scan Payload Types ─────────────────────────────────────────────────

export const ThemeScanRunPayloadSchema = z.object({
  environmentId: z.number().int().positive(),
  jobExecutionId: z.number().int().positive(),
});
export type ThemeScanRunPayload = z.infer<typeof ThemeScanRunPayloadSchema>;

export const ThemeManagePayloadSchema = z.object({
  environmentId: z.number().int().positive(),
  jobExecutionId: z.number().int().positive(),
  action: z.enum(["activate", "install", "delete", "update", "update-all"]),
  /** Theme slug — required for all actions except update-all */
  slug: z.string().optional(),
});
export type ThemeManagePayload = z.infer<typeof ThemeManagePayloadSchema>;

// ─── WP Core Payload Types ────────────────────────────────────────────────────

export const WpCoreCheckPayloadSchema = z.object({
  environmentId: z.number().int().positive(),
  jobExecutionId: z.number().int().positive(),
});
export type WpCoreCheckPayload = z.infer<typeof WpCoreCheckPayloadSchema>;

export const WpCoreUpdatePayloadSchema = z.object({
  environmentId: z.number().int().positive(),
  jobExecutionId: z.number().int().positive(),
});
export type WpCoreUpdatePayload = z.infer<typeof WpCoreUpdatePayloadSchema>;

// ─── Plugin Scan Types ────────────────────────────────────────────────────────

/**
 * Matches the JSON output of apps/worker/scripts/plugin-scan.php.
 * `active` is intentionally absent — the PHP script cannot determine
 * activation status without WordPress DB access.
 */
export const PluginInfoSchema = z.object({
  slug: z.string(),
  name: z.string(),
  version: z.string(),
  latest_version: z.string().nullable(),
  update_available: z.boolean(),
  author: z.string().nullable(),
  plugin_uri: z.string().nullable(),
  description: z.string().nullable(),
  /** True when the plugin entry exists in composer.json (Bedrock only) */
  managed_by_composer: z.boolean(),
  /** Composer version constraint from composer.json e.g. "^1.5.0" */
  composer_constraint: z.string().nullable(),
  /** True for must-use plugins (mu-plugins) — auto-loaded, cannot be managed via composer */
  is_mu_plugin: z.boolean().optional(),
  /** True when the plugin is managed via satusdev/monorepo-fetcher (extra.monorepo-sources) */
  managed_by_monorepo: z.boolean().optional(),
  /** GitHub repo URL for the monorepo source managing this plugin */
  monorepo_repo_url: z.string().nullable().optional(),
  status: z.enum(["active", "inactive"]),
});
export type PluginInfo = z.infer<typeof PluginInfoSchema>;

/** Top-level output from plugin-scan.php (new format) */
export const PluginScanOutputSchema = z.object({
  is_bedrock: z.boolean(),
  plugins: z.array(PluginInfoSchema),
});
export type PluginScanOutput = z.infer<typeof PluginScanOutputSchema>;

// ─── Theme Types ──────────────────────────────────────────────────────────────

/** Matches the JSON output of `wp theme list --format=json` */
export interface ThemeInfo {
  name: string;
  /** Normalized internal identifier. WP-CLI theme list exposes this as `name`. */
  slug: string;
  status: "active" | "inactive";
  version: string;
  update_version: string | null;
  update: "available" | "none" | "none available";
  title: string;
  description: string | null;
  author: string | null;
}

// ─── WP DB Credentials ───────────────────────────────────────────────────────

export interface WpDbCredentials {
  dbName: string;
  dbUser: string;
  dbPassword: string;
  dbHost: string;
}

// ─── Notification Event Types ─────────────────────────────────────────────────

export const NOTIFICATION_EVENTS = {
  jobs: [
    "backup.completed",
    "backup.failed",
    "plugin-scan.completed",
    "plugin-update.completed",
    "plugin-update.failed",
    "sync.completed",
    "sync.failed",
  ],
  monitoring: [
    "monitor.down",
    "monitor.up",
    "monitor.degraded",
    "monitor.ssl_expiry",
    "monitor.dns_failed",
    "monitor.keyword_missing",
    "domain.expiring",
  ],
  billing: ["invoice.created", "invoice.overdue"],
  users: ["user.registered", "user.login"],
  servers: [
    "server.created",
    "server.deleted",
    "server.rebooted",
    "server.updates_pending",
    "server.resource_critical",
    "server.hardware_degraded",
    "maintenance.completed",
  ],
  reports: ["report.weekly"],
  security: [
    "security.critical_found",
    "security.high_found",
    "security.scan_completed",
    "security.attack_detected",
    "security.ssh_login",
    "security.ssh_failed_login_spike",
    "security.file_changes",
    "security.incident_detected",
    "security.watcher_offline",
    "security.baseline_drift",
    "security.process_anomaly",
    "security.webshell_detected",
    "security.new_ssh_key",
    "security.new_privileged_user",
    "security.finding_resolved",
    "security.wpscan_key_warning",
    "config.drift_detected",
  ],
} as const;

export type NotificationEventType =
  | "backup.completed"
  | "backup.failed"
  | "plugin-scan.completed"
  | "plugin-update.completed"
  | "plugin-update.failed"
  | "sync.completed"
  | "sync.failed"
  | "monitor.down"
  | "monitor.up"
  | "monitor.degraded"
  | "monitor.ssl_expiry"
  | "monitor.dns_failed"
  | "monitor.keyword_missing"
  | "domain.expiring"
  | "invoice.created"
  | "invoice.overdue"
  | "user.registered"
  | "user.login"
  | "server.created"
  | "server.deleted"
  | "server.rebooted"
  | "server.updates_pending"
  | "server.resource_critical"
  | "server.hardware_degraded"
  | "maintenance.completed"
  | "report.weekly"
  | "security.critical_found"
  | "security.high_found"
  | "security.scan_completed"
  | "security.attack_detected"
  | "security.ssh_login"
  | "security.ssh_failed_login_spike"
  | "security.file_changes"
  | "security.incident_detected"
  | "security.watcher_offline"
  | "security.baseline_drift"
  | "security.process_anomaly"
  | "security.webshell_detected"
  | "security.new_ssh_key"
  | "security.new_privileged_user"
  | "security.finding_resolved"
  | "security.wpscan_key_warning"
  | "config.drift_detected";

export const NOTIFICATION_EVENT_LABELS: Record<
  NotificationEventType,
  { label: string; description: string; recommendedSecurity?: boolean }
> = {
  "backup.completed": {
    label: "Backup Completed",
    description: "Scheduled or manual backup finished successfully.",
  },
  "backup.failed": {
    label: "Backup Failed",
    description: "A site or system backup encountered an error.",
    recommendedSecurity: true,
  },
  "plugin-scan.completed": {
    label: "Plugin Inventory Scanned",
    description: "Plugin version scan finished for an environment.",
  },
  "plugin-update.completed": {
    label: "Plugin Updates Applied",
    description: "Automated or manual plugin updates succeeded.",
  },
  "plugin-update.failed": {
    label: "Plugin Update Failed / Rolled Back",
    description: "Plugin update failed health verification or Composer install.",
    recommendedSecurity: true,
  },
  "sync.completed": {
    label: "Environment Sync Completed",
    description: "Clone or push operation between environments succeeded.",
  },
  "sync.failed": {
    label: "Environment Sync Failed",
    description: "Clone or push operation failed.",
  },
  "monitor.down": {
    label: "Website Down",
    description: "Site failed HTTP health or PHP fatal-error check.",
    recommendedSecurity: true,
  },
  "monitor.up": {
    label: "Website Recovered",
    description: "Previously offline site passed recovery verification.",
    recommendedSecurity: true,
  },
  "monitor.degraded": {
    label: "Website Slow (Degraded)",
    description: "Site responded slower than the 5-second threshold.",
  },
  "monitor.ssl_expiry": {
    label: "SSL Certificate Expiring",
    description: "TLS certificate is approaching its expiration threshold.",
    recommendedSecurity: true,
  },
  "monitor.dns_failed": {
    label: "DNS Resolution Failed",
    description: "Domain hostname failed to resolve during monitoring.",
    recommendedSecurity: true,
  },
  "monitor.keyword_missing": {
    label: "Expected Page Keyword Missing",
    description: "Configured verification text was missing from page HTML.",
  },
  "domain.expiring": {
    label: "Domain Registration Expiring (WHOIS)",
    description: "Domain ownership registration is approaching expiration.",
    recommendedSecurity: true,
  },
  "invoice.created": {
    label: "Invoice Created",
    description: "New client billing invoice generated.",
  },
  "invoice.overdue": {
    label: "Invoice Overdue",
    description: "Unpaid invoice passed its due date.",
  },
  "user.registered": {
    label: "Forge User Registered",
    description: "A new operator or client user account was created.",
  },
  "user.login": {
    label: "Forge User Login",
    description: "User signed in to the Bedrock Forge dashboard.",
  },
  "server.created": {
    label: "Server Added",
    description: "New managed Linux server registered in Forge.",
  },
  "server.deleted": {
    label: "Server Removed",
    description: "Managed server deleted from Forge.",
  },
  "server.rebooted": {
    label: "Server Rebooted",
    description: "Managed server rebooted (planned or unexpected uptime reset).",
    recommendedSecurity: true,
  },
  "server.updates_pending": {
    label: "Server Updates / Reboot Required",
    description: "Pending OS security packages or kernel reboot required.",
    recommendedSecurity: true,
  },
  "server.resource_critical": {
    label: "Server Resource / Service Critical",
    description: "CPU, RAM, Swap, Disk, or failed systemd service crossed critical threshold.",
    recommendedSecurity: true,
  },
  "server.hardware_degraded": {
    label: "Server RAID / Disk Hardware Degraded",
    description: "Software RAID array degraded ([U_]) or SMART disk failure detected.",
    recommendedSecurity: true,
  },
  "maintenance.completed": {
    label: "Maintenance Window Completed",
    description: "Final post-maintenance health summary after scheduled server or site work.",
    recommendedSecurity: true,
  },
  "report.weekly": {
    label: "Weekly Operations Digest",
    description: "Summary report of backups, uptime, and security posture.",
  },
  "security.critical_found": {
    label: "Critical Security Threat / CVE",
    description: "Critical vulnerability, malware, or exposure detected.",
    recommendedSecurity: true,
  },
  "security.high_found": {
    label: "High-Severity Security Issue",
    description: "High-risk CVE or misconfiguration detected.",
    recommendedSecurity: true,
  },
  "security.scan_completed": {
    label: "Security Scan Completed (Clean/Low)",
    description: "Routine scan finished without critical or high findings.",
  },
  "security.attack_detected": {
    label: "Coordinated Attack / Mass Infection",
    description: "Cross-site malware wave or multi-target attack pattern.",
    recommendedSecurity: true,
  },
  "security.ssh_login": {
    label: "Accepted SSH Login",
    description: "Someone logged into a managed server over SSH.",
  },
  "security.ssh_failed_login_spike": {
    label: "SSH Brute-Force Spike",
    description: "Burst of failed SSH login attempts from an external IP.",
    recommendedSecurity: true,
  },
  "security.file_changes": {
    label: "Sensitive File Modified",
    description: "Changes detected in watched SSH, cron, or WordPress files.",
    recommendedSecurity: true,
  },
  "security.incident_detected": {
    label: "Correlated Security Incident",
    description: "Multiple threat signals correlated into an active incident.",
    recommendedSecurity: true,
  },
  "security.watcher_offline": {
    label: "Security Watcher Offline",
    description: "Server threat watcher stopped reporting heartbeats.",
    recommendedSecurity: true,
  },
  "security.baseline_drift": {
    label: "Security Baseline Drift",
    description: "Server or WordPress state drifted from approved baseline.",
    recommendedSecurity: true,
  },
  "security.process_anomaly": {
    label: "Anomalous Server Process",
    description: "Process running from /tmp or shell spawned by PHP.",
    recommendedSecurity: true,
  },
  "security.webshell_detected": {
    label: "Webshell Backdoor Detected",
    description: "Definitive webshell or backdoor script detected.",
    recommendedSecurity: true,
  },
  "security.new_ssh_key": {
    label: "New Authorized SSH Key",
    description: "New SSH public key added to root or user authorized_keys.",
    recommendedSecurity: true,
  },
  "security.new_privileged_user": {
    label: "New Admin / Privileged Account",
    description: "New WordPress administrator or Linux root-equivalent user.",
    recommendedSecurity: true,
  },
  "security.finding_resolved": {
    label: "Security Finding Resolved",
    description: "Previously open security issue verified fixed on rescan.",
    recommendedSecurity: true,
  },
  "security.wpscan_key_warning": {
    label: "WPScan API Key Expiry / Quota Alert",
    description: "WPScan key is expiring soon, invalid, or out of quota.",
    recommendedSecurity: true,
  },
  "config.drift_detected": {
    label: "Project Environment Drift",
    description: "Plugin versions or PHP settings drifted from baseline env.",
  },
};

// ─── Pagination ───────────────────────────────────────────────────────────────

export interface PaginatedResult<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().optional(),
});
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

// ─── Settings Response Types ──────────────────────────────────────────────────

export const BillingSettingsResponseSchema = z.object({
  currency_code: z.string(),
  currency_locale: z.string(),
});
export type BillingSettingsResponse = z.infer<
  typeof BillingSettingsResponseSchema
>;

export const CloudflareConfigResponseSchema = z.object({
  configured: z.boolean(),
  zone_id: z.string().nullable(),
  zone_name: z.string().nullable(),
});
export type CloudflareConfigResponse = z.infer<
  typeof CloudflareConfigResponseSchema
>;

export const GdriveConfigResponseSchema = z.object({
  configured: z.boolean(),
});
export type GdriveConfigResponse = z.infer<typeof GdriveConfigResponseSchema>;

export const SecurityFeedsConfigResponseSchema = z.object({
  wpvulnEnabled: z.boolean(),
  osvComposerEnabled: z.boolean(),
  hasWpscanKey: z.boolean(),
  wpscanKeySource: z.enum(["database", "env", "none"]),
  wpscanKeyPreview: z.string().nullable(),
  wpscanKeyExpiresAt: z.string().nullable(),
  wpscanKeyDaysRemaining: z.number().int().nullable(),
  wpscanStatus: z.enum([
    "active",
    "expiring_soon",
    "expired",
    "quota_exhausted",
    "invalid",
    "unconfigured",
  ]),
  wpscanPlan: z.string().nullable(),
  wpscanRequestsRemaining: z.number().int().nullable(),
  wpscanRequestsLimit: z.number().int().nullable(),
  wpscanLastCheckedAt: z.string().nullable(),
  wpscanLastError: z.string().nullable(),
});
export type SecurityFeedsConfigResponse = z.infer<
  typeof SecurityFeedsConfigResponseSchema
>;

export interface WpOrgSearchResult {
  name: string;
  slug: string;
  version: string;
  author: string;
  short_description: string;
  homepage: string;
}

// ─── Project & Environment Canonical Types ─────────────────────────────────────

export interface ProjectLink {
  label: string;
  url?: string;
  type?: "link" | "text";
  value?: string;
}

export interface ProjectEnvironment {
  id: number;
  project_id?: number;
  server_id: number;
  type: string;
  url: string;
  root_path: string;
  backup_path?: string | null;
  google_drive_folder_id?: string | null;
  protected_tables?: string[];
  sql_protection_queries?: string[];
  protected_post_types?: string[];
  is_baseline?: boolean;
  is_multisite?: boolean;
  multisite_url?: string | null;
  server?: {
    id: number;
    name: string;
    ip_address: string;
    status: string;
    ssh_port?: number;
    ssh_user?: string;
  };
  git_remote_url?: string | null;
  git_branch?: string | null;
  git_current_commit?: string | null;
  git_last_deployed_at?: string | null;
  has_deploy_webhook_token?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface Project {
  id: number;
  name: string;
  client_id: number;
  client?: {
    id: number;
    name: string;
    email?: string | null;
    phone?: string | null;
  };
  hosting_package_id?: number | null;
  support_package_id?: number | null;
  hosting_package?: {
    id: number;
    name: string;
    price_monthly?: number | string;
  } | null;
  support_package?: {
    id: number;
    name: string;
    price_monthly?: number | string;
  } | null;
  status: "active" | "inactive" | "archived";
  notes?: string | null;
  links?: ProjectLink[] | null;
  github_repo?: string | null;
  created_at?: string;
  updated_at?: string;
  environments?: ProjectEnvironment[];
}

// ─── Git Deploy Payloads ───────────────────────────────────────────────────────

export const GitDeploySourceSchema = z.enum(["branch", "latest_release"]);
export type GitDeploySource = z.infer<typeof GitDeploySourceSchema>;

export const GitDeployPayloadSchema = z.object({
  environmentId: z.number().int().positive(),
  jobExecutionId: z.number().int().positive(),
  branch: z.string().optional(),
  commitSha: z.string().optional(),
  useLatestRelease: z.boolean().optional(),
  releaseTag: z.string().optional(),
  runComposer: z.boolean().default(true),
  updateDb: z.boolean().default(true),
  flushCache: z.boolean().default(true),
});
export type GitDeployPayload = z.infer<typeof GitDeployPayloadSchema>;

// ─── Secure Guard Payloads ────────────────────────────────────────────────────

export const SecureGuardInstallPayloadSchema = z.object({
  environmentId: z.number().int().positive(),
  jobExecutionId: z.number().int().positive(),
  preset: z
    .enum(["beginner", "balanced", "maximum", "custom"])
    .default("balanced"),
  deployWatchdog: z.boolean().default(true),
});
export type SecureGuardInstallPayload = z.infer<
  typeof SecureGuardInstallPayloadSchema
>;

export const SecureGuardWatchdogPayloadSchema = z.object({
  environmentId: z.number().int().positive(),
  jobExecutionId: z.number().int().positive(),
  action: z.enum(["deploy", "remove", "verify"]).default("deploy"),
});
export type SecureGuardWatchdogPayload = z.infer<
  typeof SecureGuardWatchdogPayloadSchema
>;

// ─── WP-CLI & DB Tool Payloads ────────────────────────────────────────────────

export const WpCliRunPayloadSchema = z.object({
  environmentId: z.number().int().positive(),
  command: z.string().min(1).max(500),
});
export type WpCliRunPayload = z.infer<typeof WpCliRunPayloadSchema>;

export const WpSearchReplacePayloadSchema = z.object({
  environmentId: z.number().int().positive(),
  search: z.string().min(1),
  replace: z.string(),
  dryRun: z.boolean().default(true),
  skipTransients: z.boolean().default(true),
  tables: z.string().optional(),
});
export type WpSearchReplacePayload = z.infer<
  typeof WpSearchReplacePayloadSchema
>;

export const WpDbExportPayloadSchema = z.object({
  environmentId: z.number().int().positive(),
});
export type WpDbExportPayload = z.infer<typeof WpDbExportPayloadSchema>;

// ─── Unified Preflight Checks ─────────────────────────────────────────────────

export const PreflightStatusSchema = z.enum(["pass", "warn", "block"]);
export type PreflightStatus = z.infer<typeof PreflightStatusSchema>;

export const PreflightOperationSchema = z.enum([
  "sync:clone",
  "sync:push",
  "sync:updates",
  "plugin:update",
  "git:deploy",
]);
export type PreflightOperation = z.infer<typeof PreflightOperationSchema>;

export const PreflightCheckItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  status: PreflightStatusSchema,
  summary: z.string(),
  detail: z.string().optional(),
});
export type PreflightCheckItem = z.infer<typeof PreflightCheckItemSchema>;

export const PreflightReportSchema = z.object({
  operation: PreflightOperationSchema,
  sourceEnvironmentId: z.number().int().positive().optional(),
  targetEnvironmentId: z.number().int().positive(),
  scope: z.enum(["database", "files", "both"]).optional(),
  overall: PreflightStatusSchema,
  checkedAt: z.string(),
  durationMs: z.number().nonnegative(),
  checks: z.array(PreflightCheckItemSchema),
});
export type PreflightReport = z.infer<typeof PreflightReportSchema>;

// ─── Composer Updates Sync (Phase 3) ──────────────────────────────────────────

export const SAFE_EXTENSION_SLUG_RE = /^[a-z0-9][a-z0-9._-]*$/i;

export const UpdatesSyncModeSchema = z.enum(["lockfile", "selective"]);
export type UpdatesSyncMode = z.infer<typeof UpdatesSyncModeSchema>;

export const ExtensionManagementSchema = z.enum([
  "composer",
  "monorepo",
  "custom",
]);
export type ExtensionManagement = z.infer<typeof ExtensionManagementSchema>;

export const VersionDiffStatusSchema = z.enum([
  "match",
  "source_newer",
  "target_newer",
  "source_only",
  "target_only",
  "differs",
]);
export type VersionDiffStatus = z.infer<typeof VersionDiffStatusSchema>;

export const UpdatesCompareKindSchema = z.enum(["core", "plugin", "theme"]);
export type UpdatesCompareKind = z.infer<typeof UpdatesCompareKindSchema>;

export const UpdatesCompareItemSchema = z.object({
  kind: UpdatesCompareKindSchema,
  slug: z.string(),
  name: z.string(),
  packageName: z.string().nullable(),
  management: ExtensionManagementSchema,
  sourceVersion: z.string().nullable(),
  targetVersion: z.string().nullable(),
  sourceConstraint: z.string().nullable(),
  targetConstraint: z.string().nullable(),
  sourceLockedVersion: z.string().nullable(),
  targetLockedVersion: z.string().nullable(),
  sourceLockedRef: z.string().nullable().optional(),
  targetLockedRef: z.string().nullable().optional(),
  status: VersionDiffStatusSchema,
  selectable: z.boolean(),
});
export type UpdatesCompareItem = z.infer<typeof UpdatesCompareItemSchema>;

export const UpdatesCompareResponseSchema = z.object({
  sourceEnvironmentId: z.number().int().positive(),
  targetEnvironmentId: z.number().int().positive(),
  sourceIsBedrock: z.boolean(),
  targetIsBedrock: z.boolean(),
  composerLockInSync: z.boolean(),
  comparedAt: z.string(),
  durationMs: z.number().nonnegative(),
  core: UpdatesCompareItemSchema,
  plugins: z.array(UpdatesCompareItemSchema),
  themes: z.array(UpdatesCompareItemSchema),
  warnings: z.array(z.string()),
  unreachableRepositories: z.array(z.string()).optional(),
  sourceLockfileOutOfDate: z.boolean().optional(),
  targetLockfileOutOfDate: z.boolean().optional(),
  diskDrifts: z.array(z.string()).optional(),
});
export type UpdatesCompareResponse = z.infer<
  typeof UpdatesCompareResponseSchema
>;

export const SyncUpdatesPayloadSchema = z
  .object({
    sourceEnvironmentId: z.number().int().positive(),
    targetEnvironmentId: z.number().int().positive(),
    jobExecutionId: z.number().int().positive(),
    mode: UpdatesSyncModeSchema,
    includeCore: z.boolean().default(false),
    pluginSlugs: z
      .array(z.string().regex(SAFE_EXTENSION_SLUG_RE))
      .default([]),
    themeSlugs: z
      .array(z.string().regex(SAFE_EXTENSION_SLUG_RE))
      .default([]),
    skipSafetyBackup: z.boolean().default(false).optional(),
    removeTargetOnly: z.boolean().default(false).optional(),
  })
  .refine((d) => d.sourceEnvironmentId !== d.targetEnvironmentId, {
    message: "Source and target environments must be different",
    path: ["targetEnvironmentId"],
  })
  .refine(
    (d) =>
      d.mode === "lockfile" ||
      d.includeCore ||
      d.pluginSlugs.length > 0 ||
      d.themeSlugs.length > 0,
    {
      message:
        "Selective updates sync requires WordPress Core or at least one plugin or theme selected.",
      path: ["pluginSlugs"],
    },
  );
export type SyncUpdatesPayload = z.infer<typeof SyncUpdatesPayloadSchema>;
