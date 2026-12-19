import { ROLES, type Role } from "./roles";

// ─── Queue Names ───────────────────────────────────────────────────────────────

export const QUEUES = {
  BACKUPS: "backups",
  PLUGIN_SCANS: "plugin-scans",
  PLUGIN_UPDATES: "plugin-updates",
  CUSTOM_PLUGINS: "custom-plugins",
  THEME_SCANS: "theme-scans",
  SYNC: "sync",
  MONITORS: "monitors",
  DOMAINS: "domains",
  PROJECTS: "projects",
  NOTIFICATIONS: "notifications",
  REPORTS: "reports",
  WP_ACTIONS: "wp-actions",
  SYSTEM_BACKUPS: "system-backups",
  SECURITY: "security",
  SERVERS: "servers",
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

// NOTE: BullMQ does not use separate queue names for dead-lettered jobs —
// failed jobs are accessible via queue.getFailed(). The DLQ pattern here
// would require custom consumer code; until that is implemented these names
// are removed to prevent misleading dead references in the codebase.
// ─── Job Types ────────────────────────────────────────────────────────────────

export const JOB_TYPES = {
  // Backups
  BACKUP_CREATE: "backup:create",
  BACKUP_RESTORE: "backup:restore",
  BACKUP_SCHEDULED: "backup:scheduled",
  BACKUP_DELETE_FILE: "backup:delete-file",

  // Plugin scans
  PLUGIN_SCAN_RUN: "plugin-scan:run",
  PLUGIN_MANAGE: "plugin:manage",
  PLUGIN_SCHEDULED_UPDATE: "plugin:scheduled-update",

  // Custom GitHub plugins
  CUSTOM_PLUGIN_MANAGE: "custom-plugin:manage",

  // Sync
  SYNC_CLONE: "sync:clone",
  SYNC_PUSH: "sync:push",
  SYNC_UPDATES: "sync:updates",

  // Monitors
  MONITOR_CHECK: "monitor:check",
  LIGHTHOUSE_AUDIT: "lighthouse:audit",

  // Domains
  DOMAIN_WHOIS: "domain:whois",
  DOMAIN_SSL_CHECK: "domain:ssl-check",

  // Projects
  PROJECT_CREATE_BEDROCK: "project:create-bedrock",
  PROJECT_ARCHIVE: "project:archive",
  PROJECT_RESTORE: "project:restore",
  PROJECT_GIT_DEPLOY: "project:git-deploy",
  ENVIRONMENT_DECOMMISSION: "environment:decommission",

  // Notifications
  NOTIFICATION_SEND: "notification:send",
  NOTIFICATION_DIGEST: "notification:digest",

  // Reports
  REPORT_GENERATE: "report:generate",

  // WP Actions
  WP_FIX_ACTION: "wp:fix-action",
  WP_DEBUG_TOGGLE: "wp:debug-toggle",
  WP_DEBUG_REVERT: "wp:debug-revert",
  WP_LOGS_FETCH: "wp:logs-fetch",
  WP_CRON_LIST: "wp:cron-list",
  WP_CLEANUP: "wp:cleanup",
  WP_CORE_CHECK: "wp:core-check",
  WP_CORE_UPDATE: "wp:core-update",
  WP_MAINTENANCE_MODE: "wp:maintenance-mode",
  WP_SECURE_GUARD_INSTALL: "wp:secure-guard-install",
  WP_SECURE_GUARD_WATCHDOG: "wp:secure-guard-watchdog",

  // Theme scans
  THEME_SCAN_RUN: "theme-scan:run",
  THEME_MANAGE: "theme:manage",

  // System (Forge self-backup)
  SYSTEM_BACKUP_CREATE: "system-backup:create",
  SYSTEM_BACKUP_SCHEDULED: "system-backup:scheduled",

  // Security
  SECURITY_SERVER_SCAN: "security:server-scan",
  SECURITY_ENVIRONMENT_SCAN: "security:environment-scan",
  SECURITY_SCHEDULED_SCAN: "security:scheduled-scan",
  SECURITY_REPORT_GENERATE: "security:report-generate",
  SECURITY_SERVER_HARDEN: "security:server-harden",
  SECURITY_ENVIRONMENT_HARDEN: "security:environment-harden",
  SECURITY_ATTACK_WATCH: "security:attack-watch",
  SECURITY_ALERT_POLL: "security:alert-poll",
  SECURITY_DATA_RETENTION: "security:data-retention",
  SECURITY_BASELINE_CREATE: "security:baseline-create",
  SECURITY_BASELINE_COMPARE: "security:baseline-compare",
  SECURITY_WATCH_COLLECT: "security:watch-collect",
  SECURITY_INCIDENT_CORRELATE: "security:incident-correlate",

  // Servers telemetry
  SERVER_TELEMETRY_POLL: "server:telemetry-poll",
} as const;

export type JobType = (typeof JOB_TYPES)[keyof typeof JOB_TYPES];

/**
 * Minimum RBAC role required to enqueue or retry each job type.
 * Kept exhaustive across `JOB_TYPES` so new job types cannot default to low-privilege access.
 */
export const MINIMUM_ROLE_BY_JOB_TYPE: Record<JobType, Role> = {
  // Backups
  [JOB_TYPES.BACKUP_CREATE]: ROLES.MANAGER,
  [JOB_TYPES.BACKUP_RESTORE]: ROLES.ADMIN,
  [JOB_TYPES.BACKUP_SCHEDULED]: ROLES.MANAGER,
  [JOB_TYPES.BACKUP_DELETE_FILE]: ROLES.ADMIN,

  // Plugin scans & management
  [JOB_TYPES.PLUGIN_SCAN_RUN]: ROLES.MANAGER,
  [JOB_TYPES.PLUGIN_MANAGE]: ROLES.MANAGER,
  [JOB_TYPES.PLUGIN_SCHEDULED_UPDATE]: ROLES.MANAGER,
  [JOB_TYPES.CUSTOM_PLUGIN_MANAGE]: ROLES.MANAGER,

  // Sync
  [JOB_TYPES.SYNC_CLONE]: ROLES.MANAGER,
  [JOB_TYPES.SYNC_PUSH]: ROLES.MANAGER,
  [JOB_TYPES.SYNC_UPDATES]: ROLES.MANAGER,

  // Monitors & Lighthouse
  [JOB_TYPES.MONITOR_CHECK]: ROLES.MANAGER,
  [JOB_TYPES.LIGHTHOUSE_AUDIT]: ROLES.MANAGER,

  // Domains
  [JOB_TYPES.DOMAIN_WHOIS]: ROLES.MANAGER,
  [JOB_TYPES.DOMAIN_SSL_CHECK]: ROLES.MANAGER,

  // Projects
  [JOB_TYPES.PROJECT_CREATE_BEDROCK]: ROLES.MANAGER,
  [JOB_TYPES.PROJECT_ARCHIVE]: ROLES.ADMIN,
  [JOB_TYPES.PROJECT_RESTORE]: ROLES.ADMIN,
  [JOB_TYPES.PROJECT_GIT_DEPLOY]: ROLES.MANAGER,
  [JOB_TYPES.ENVIRONMENT_DECOMMISSION]: ROLES.ADMIN,

  // Notifications & Reports
  [JOB_TYPES.NOTIFICATION_SEND]: ROLES.ADMIN,
  [JOB_TYPES.NOTIFICATION_DIGEST]: ROLES.ADMIN,
  [JOB_TYPES.REPORT_GENERATE]: ROLES.ADMIN,

  // WP Actions
  [JOB_TYPES.WP_FIX_ACTION]: ROLES.MANAGER,
  [JOB_TYPES.WP_DEBUG_TOGGLE]: ROLES.MANAGER,
  [JOB_TYPES.WP_DEBUG_REVERT]: ROLES.MANAGER,
  [JOB_TYPES.WP_LOGS_FETCH]: ROLES.MANAGER,
  [JOB_TYPES.WP_CRON_LIST]: ROLES.MANAGER,
  [JOB_TYPES.WP_CLEANUP]: ROLES.MANAGER,
  [JOB_TYPES.WP_CORE_CHECK]: ROLES.MANAGER,
  [JOB_TYPES.WP_CORE_UPDATE]: ROLES.MANAGER,
  [JOB_TYPES.WP_MAINTENANCE_MODE]: ROLES.MANAGER,
  [JOB_TYPES.WP_SECURE_GUARD_INSTALL]: ROLES.MANAGER,
  [JOB_TYPES.WP_SECURE_GUARD_WATCHDOG]: ROLES.MANAGER,

  // Theme scans & management
  [JOB_TYPES.THEME_SCAN_RUN]: ROLES.MANAGER,
  [JOB_TYPES.THEME_MANAGE]: ROLES.MANAGER,

  // System backups
  [JOB_TYPES.SYSTEM_BACKUP_CREATE]: ROLES.ADMIN,
  [JOB_TYPES.SYSTEM_BACKUP_SCHEDULED]: ROLES.ADMIN,

  // Security
  [JOB_TYPES.SECURITY_SERVER_SCAN]: ROLES.MANAGER,
  [JOB_TYPES.SECURITY_ENVIRONMENT_SCAN]: ROLES.MANAGER,
  [JOB_TYPES.SECURITY_SCHEDULED_SCAN]: ROLES.MANAGER,
  [JOB_TYPES.SECURITY_REPORT_GENERATE]: ROLES.MANAGER,
  [JOB_TYPES.SECURITY_SERVER_HARDEN]: ROLES.ADMIN,
  [JOB_TYPES.SECURITY_ENVIRONMENT_HARDEN]: ROLES.ADMIN,
  [JOB_TYPES.SECURITY_ATTACK_WATCH]: ROLES.ADMIN,
  [JOB_TYPES.SECURITY_ALERT_POLL]: ROLES.MANAGER,
  [JOB_TYPES.SECURITY_DATA_RETENTION]: ROLES.ADMIN,
  [JOB_TYPES.SECURITY_BASELINE_CREATE]: ROLES.MANAGER,
  [JOB_TYPES.SECURITY_BASELINE_COMPARE]: ROLES.MANAGER,
  [JOB_TYPES.SECURITY_WATCH_COLLECT]: ROLES.MANAGER,
  [JOB_TYPES.SECURITY_INCIDENT_CORRELATE]: ROLES.MANAGER,

  // Servers
  [JOB_TYPES.SERVER_TELEMETRY_POLL]: ROLES.MANAGER,
};

/**
 * Fallback minimum role by queue when legacy JobExecution rows lack `job_type`.
 */
export const MINIMUM_ROLE_BY_QUEUE: Record<QueueName, Role> = {
  [QUEUES.BACKUPS]: ROLES.MANAGER,
  [QUEUES.PLUGIN_SCANS]: ROLES.MANAGER,
  [QUEUES.PLUGIN_UPDATES]: ROLES.MANAGER,
  [QUEUES.CUSTOM_PLUGINS]: ROLES.MANAGER,
  [QUEUES.THEME_SCANS]: ROLES.MANAGER,
  [QUEUES.SYNC]: ROLES.MANAGER,
  [QUEUES.MONITORS]: ROLES.MANAGER,
  [QUEUES.DOMAINS]: ROLES.MANAGER,
  [QUEUES.PROJECTS]: ROLES.MANAGER,
  [QUEUES.NOTIFICATIONS]: ROLES.ADMIN,
  [QUEUES.REPORTS]: ROLES.ADMIN,
  [QUEUES.WP_ACTIONS]: ROLES.MANAGER,
  [QUEUES.SYSTEM_BACKUPS]: ROLES.ADMIN,
  [QUEUES.SECURITY]: ROLES.MANAGER,
  [QUEUES.SERVERS]: ROLES.MANAGER,
};

// ─── Default Job Options ──────────────────────────────────────────────────────

export const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 1000 },
  removeOnComplete: 1000,
  removeOnFail: 5000,
} as const;

export const BACKUP_JOB_OPTIONS = {
  ...DEFAULT_JOB_OPTIONS,
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 300_000 }, // 5 min initial
  // 30 min timeout handled in processor
} as const;

export const SYNC_JOB_OPTIONS = {
  ...DEFAULT_JOB_OPTIONS,
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 300_000 }, // 5 min initial
} as const;

// ─── WebSocket Events ─────────────────────────────────────────────────────────

export const WS_EVENTS = {
  JOB_PROGRESS: "job:progress",
  JOB_COMPLETED: "job:completed",
  JOB_FAILED: "job:failed",
  JOB_LOG: "job:log",
  MONITOR_RESULT: "monitor:result",
  NOTIFICATION_NEW: "notification:new",
} as const;

export type WsEvent = (typeof WS_EVENTS)[keyof typeof WS_EVENTS];
