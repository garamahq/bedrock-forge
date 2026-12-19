// ─── Security Finding Types ───────────────────────────────────────────────────

export type SecuritySeverity = "critical" | "high" | "medium" | "low" | "info";

export type SecurityFindingStatus =
  | "new"
  | "investigating"
  | "acknowledged"
  | "remediated"
  | "resolved"
  | "ignored"
  | "false_positive";

export type SecurityFindingCategory =
  | "SSH_CONFIG"
  | "AUTHORIZED_KEYS"
  | "FAILED_LOGINS"
  | "SUCCESSFUL_LOGINS"
  | "MALWARE"
  | "OPEN_PORTS"
  | "WP_CONFIG"
  | "WP_USERS"
  | "WP_DATABASE"
  | "FILE_PERMISSIONS"
  | "PHP_CONFIG"
  | "SUSPICIOUS_FILES"
  | "OS_UPDATES"
  | "FIREWALL"
  | "CRON_JOBS"
  | "WORLD_WRITABLE"
  | "SUID_BINARIES"
  | "HTACCESS"
  | "VERSION_DISCLOSURE"
  | "REVERSE_SHELL"
  | "SECURITY_TOOLS"
  | "PROCESS_ANOMALY"
  | "DELETED_EXECUTABLE"
  | "LISTENING_PORTS"
  | "FAIL2BAN"
  | "USERS"
  | "SERVICES"
  | "CYBERPANEL"
  | "MALWARE_INDICATORS"
  | "SYSTEM_HEALTH"
  | "EXPOSED_BACKUPS"
  | "WORDPRESS_CORE"
  | "INACTIVE_PLUGINS"
  | "VULNERABLE_PLUGINS"
  | "ABANDONED_PLUGINS"
  | "INACTIVE_THEMES"
  | "VULNERABLE_THEMES"
  | "COMPOSER_VULNERABILITIES"
  | "HTTP_HEADERS"
  | "SSL_TLS"
  | "DNS_SECURITY"
  | "WEB_LOG_THREATS"
  | "CONFIG_DRIFT"
  | "BASE_DRIFT"
  | "INCIDENT"
  | "SECURE_GUARD";

export type SecurityFindingIntentGroup =
  | "active_threat"
  | "vulnerability"
  | "exposure"
  | "hardening";

export interface SecurityCategoryMeta {
  label: string;
  group: SecurityFindingIntentGroup;
  summary: string;
}

export const SECURITY_CATEGORY_META: Record<
  SecurityFindingCategory,
  SecurityCategoryMeta
> = {
  MALWARE: {
    label: "Malware & Webshells",
    group: "active_threat",
    summary: "Malicious code, backdoors, or obfuscated payloads detected on disk.",
  },
  MALWARE_INDICATORS: {
    label: "Malware Indicators",
    group: "active_threat",
    summary: "Behavioral or file-level indicators associated with compromise.",
  },
  REVERSE_SHELL: {
    label: "Reverse Shell",
    group: "active_threat",
    summary: "Active remote command control channel inside scripts or processes.",
  },
  PROCESS_ANOMALY: {
    label: "Suspicious Process",
    group: "active_threat",
    summary: "Unexpected runtime process behaviour such as shells from PHP or /tmp.",
  },
  DELETED_EXECUTABLE: {
    label: "Stealth Process",
    group: "active_threat",
    summary: "Running binary unlinked from disk — common stealth malware technique.",
  },
  SUSPICIOUS_FILES: {
    label: "Suspicious Files",
    group: "active_threat",
    summary: "Executable PHP in uploads, hidden scripts, or tampered core files.",
  },
  HTACCESS: {
    label: "Malicious .htaccess",
    group: "active_threat",
    summary: "Injected redirects or execution rules inside .htaccess configuration.",
  },
  CRON_JOBS: {
    label: "Suspicious Cron Tasks",
    group: "active_threat",
    summary: "Scheduled jobs downloading external scripts or running from /tmp.",
  },
  INCIDENT: {
    label: "Correlated Incident",
    group: "active_threat",
    summary: "Multiple related threat indicators grouped into an active incident.",
  },
  WEB_LOG_THREATS: {
    label: "Web Attack Activity",
    group: "active_threat",
    summary: "Brute-force spikes or suspicious POST requests observed in web logs.",
  },
  VULNERABLE_PLUGINS: {
    label: "Plugin Vulnerability (CVE)",
    group: "vulnerability",
    summary: "Installed WordPress plugin matches a known security advisory or pending fix.",
  },
  ABANDONED_PLUGINS: {
    label: "Abandoned / Closed Plugin",
    group: "vulnerability",
    summary: "Plugin removed from WordPress.org or unmaintained for over 2 years.",
  },
  VULNERABLE_THEMES: {
    label: "Theme Vulnerability (CVE)",
    group: "vulnerability",
    summary: "Installed WordPress theme matches a known security advisory.",
  },
  COMPOSER_VULNERABILITIES: {
    label: "Composer Package CVE",
    group: "vulnerability",
    summary: "PHP vendor dependency in composer.lock has a published security advisory.",
  },
  WORDPRESS_CORE: {
    label: "WordPress Core CVE",
    group: "vulnerability",
    summary: "WordPress core version has known published security vulnerabilities.",
  },
  CYBERPANEL: {
    label: "Hosting Panel Security",
    group: "vulnerability",
    summary: "CyberPanel version posture and management port exposure.",
  },
  OS_UPDATES: {
    label: "Pending OS Updates",
    group: "vulnerability",
    summary: "Unpatched Linux packages requiring system updates.",
  },
  EXPOSED_BACKUPS: {
    label: "Exposed Backup / Dump",
    group: "exposure",
    summary: "Database SQL dump or archive accessible inside public web directory.",
  },
  VERSION_DISCLOSURE: {
    label: "Exposed File / Info",
    group: "exposure",
    summary: "Sensitive file (.env, debug.log, .git) or user list reachable over HTTP.",
  },
  WP_USERS: {
    label: "WordPress Admin Accounts",
    group: "exposure",
    summary: "New, excessive, or unexpected administrator users and application passwords.",
  },
  WP_DATABASE: {
    label: "WordPress Database Security",
    group: "exposure",
    summary: "Risky wp_options settings, open admin registration, or injected scripts in DB.",
  },
  OPEN_PORTS: {
    label: "Unexpected Open Ports",
    group: "exposure",
    summary: "Non-standard network ports listening on the server.",
  },
  LISTENING_PORTS: {
    label: "Exposed Internal Service",
    group: "exposure",
    summary: "Database or cache service bound to public network interfaces.",
  },
  FAILED_LOGINS: {
    label: "SSH Brute-Force Activity",
    group: "exposure",
    summary: "Repeated failed SSH authentication attempts from external IPs.",
  },
  USERS: {
    label: "Privileged Linux Accounts",
    group: "exposure",
    summary: "UID 0 accounts or passwordless sudo rules on the server.",
  },
  SSL_TLS: {
    label: "SSL / TLS Certificate",
    group: "exposure",
    summary: "Untrusted certificate chain, weak TLS protocol, or upcoming expiry.",
  },
  DNS_SECURITY: {
    label: "Domain & Email DNS (SPF/DMARC)",
    group: "hardening",
    summary: "Missing anti-spoofing SPF/DMARC records or approaching domain expiration.",
  },
  HTTP_HEADERS: {
    label: "HTTP Security Headers",
    group: "hardening",
    summary: "Missing browser protection headers (HSTS, CSP, X-Frame-Options, nosniff).",
  },
  WP_CONFIG: {
    label: "WordPress & .env Config",
    group: "hardening",
    summary: "Configuration hardening for wp-config.php, Bedrock .env, debug mode, and XML-RPC.",
  },
  FILE_PERMISSIONS: {
    label: "File Permissions",
    group: "hardening",
    summary: "Overly permissive file modes on sensitive configuration files.",
  },
  WORLD_WRITABLE: {
    label: "World-Writable Files",
    group: "hardening",
    summary: "Files writable by any local user on the server.",
  },
  PHP_CONFIG: {
    label: "PHP Runtime Hardening",
    group: "hardening",
    summary: "PHP version lifecycle, dangerous functions, and cross-site isolation.",
  },
  SSH_CONFIG: {
    label: "SSH Daemon Hardening",
    group: "hardening",
    summary: "SSH authentication rules, root login policy, and key permissions.",
  },
  AUTHORIZED_KEYS: {
    label: "Authorized SSH Keys",
    group: "hardening",
    summary: "Inventory of public SSH keys granted login access.",
  },
  SUCCESSFUL_LOGINS: {
    label: "Recent SSH Logins",
    group: "hardening",
    summary: "Audit trail of accepted SSH sessions.",
  },
  FIREWALL: {
    label: "Host Firewall",
    group: "hardening",
    summary: "UFW / CSF / iptables packet filtering enforcement.",
  },
  FAIL2BAN: {
    label: "Fail2Ban Protection",
    group: "hardening",
    summary: "Automated IP banning jails for brute-force mitigation.",
  },
  SECURITY_TOOLS: {
    label: "Defensive Agents",
    group: "hardening",
    summary: "Availability of Fail2Ban, ClamAV, UFW, and AppArmor.",
  },
  SUID_BINARIES: {
    label: "SUID Binaries",
    group: "hardening",
    summary: "Set-UID executables capable of privilege elevation.",
  },
  SERVICES: {
    label: "System Services",
    group: "hardening",
    summary: "Failed systemd services or non-standard unit binary paths.",
  },
  SYSTEM_HEALTH: {
    label: "System Resource Health",
    group: "hardening",
    summary: "Disk capacity, inodes, memory pressure, NTP sync, and pending reboots.",
  },
  INACTIVE_PLUGINS: {
    label: "Inactive Plugins",
    group: "hardening",
    summary: "Unused plugins left on disk that expand the attack surface.",
  },
  INACTIVE_THEMES: {
    label: "Inactive Themes",
    group: "hardening",
    summary: "Unused themes left on disk that should be removed if unneeded.",
  },
  SECURE_GUARD: {
    label: "Forge Secure Guard",
    group: "hardening",
    summary: "Bedrock Forge runtime REST protection plugin and MU watchdog.",
  },
  CONFIG_DRIFT: {
    label: "Environment Drift",
    group: "hardening",
    summary: "Plugin or PHP configuration differences relative to project baseline.",
  },
  BASE_DRIFT: {
    label: "Baseline Drift",
    group: "exposure",
    summary: "Changes in users, ports, services, keys, or extensions since baseline snapshot.",
  },
};

export interface SecurityFinding {
  id: string;
  severity: SecuritySeverity;
  category: SecurityFindingCategory;
  title: string;
  description: string;
  remediation?: string;
  resource?: string;
  metadata?: Record<string, unknown>;
  remediation_available?: boolean;
  remediation_type?: string;
  remediation_meta?: Record<string, unknown>;
}

export interface SecurityFindingRecord {
  id: number;
  scan_id?: number | null;
  server_id?: number | null;
  environment_id?: number | null;
  incident_id?: number | null;
  category: SecurityFindingCategory;
  severity: SecuritySeverity;
  status: SecurityFindingStatus;
  title: string;
  description: string;
  evidence?: unknown;
  resource?: string | null;
  recommendation?: string | null;
  remediation_available: boolean;
  remediation_type?: string | null;
  remediation_meta?: Record<string, unknown> | null;
  first_seen_at: string;
  last_seen_at: string;
  resolved_at?: string | null;
  scanner_version?: string | null;
  dedup_key?: string | null;
  created_at: string;
  updated_at: string;
  server?: { id: number; name: string; ip_address: string } | null;
  environment?: { id: number; type: string; url: string; project?: { id: number; name: string } } | null;
  transitions?: SecurityFindingTransitionRecord[];
}

export interface SecurityFindingTransitionRecord {
  id: number;
  finding_id: number;
  from_status: SecurityFindingStatus | null;
  to_status: SecurityFindingStatus;
  actor_id?: number | null;
  actor?: { id: number; name: string; email: string } | null;
  note?: string | null;
  created_at: string;
}

export type SecurityScanSummary = Record<SecuritySeverity, number>;

// ─── Job Payload Types ────────────────────────────────────────────────────────

export interface SecurityServerScanPayload {
  serverId: number;
  scanTypes: SecurityScanType[];
  jobExecutionId: number;
  scanIds: number[]; // one SecurityScan row per scan_type, pre-created
}

export interface SecurityEnvironmentScanPayload {
  environmentId: number;
  scanTypes: SecurityScanType[];
  jobExecutionId: number;
  scanIds: number[];
}

export type SecurityScanType =
  | "SSH_AUDIT"
  | "SERVER_HARDENING"
  | "MALWARE_SCAN"
  | "WP_AUDIT"
  | "PROJECT_MALWARE"
  | "BACKDOOR_SEARCH"
  | "PLUGIN_AUDIT"
  | "SYSTEM_AUDIT"
  | "PROCESS_AUDIT"
  | "NETWORK_AUDIT"
  | "FILESYSTEM_AUDIT"
  | "SERVICE_AUDIT"
  | "CYBERPANEL_AUDIT"
  | "PHP_AUDIT";

export const SERVER_SCAN_TYPES: SecurityScanType[] = [
  "SSH_AUDIT",
  "SERVER_HARDENING",
  "MALWARE_SCAN",
  "SYSTEM_AUDIT",
  "PROCESS_AUDIT",
  "NETWORK_AUDIT",
  "FILESYSTEM_AUDIT",
  "SERVICE_AUDIT",
  "CYBERPANEL_AUDIT",
  "PHP_AUDIT",
];

export const ENVIRONMENT_SCAN_TYPES: SecurityScanType[] = [
  "WP_AUDIT",
  "PROJECT_MALWARE",
  "BACKDOOR_SEARCH",
  "PLUGIN_AUDIT",
];

/**
 * Authoritative mapping from each `SecurityScanType` to the exact finding
 * categories it exclusively produces on a given target scope, used to safely
 * auto-resolve remediated findings without closing findings from other scan types.
 */
export const SCAN_TYPE_OWNED_CATEGORIES: Partial<
  Record<SecurityScanType, SecurityFindingCategory[]>
> = {
  SSH_AUDIT: [
    "SSH_CONFIG",
    "AUTHORIZED_KEYS",
    "FAILED_LOGINS",
    "SUCCESSFUL_LOGINS",
    "OPEN_PORTS",
  ],
  PROCESS_AUDIT: ["DELETED_EXECUTABLE", "PROCESS_ANOMALY"],
  NETWORK_AUDIT: ["LISTENING_PORTS", "FIREWALL", "FAIL2BAN"],
  FILESYSTEM_AUDIT: ["EXPOSED_BACKUPS"],
  CYBERPANEL_AUDIT: ["CYBERPANEL"],
  PHP_AUDIT: ["PHP_CONFIG"],
  WP_AUDIT: [
    "WP_CONFIG",
    "FILE_PERMISSIONS",
    "WP_USERS",
    "WP_DATABASE",
    "VERSION_DISCLOSURE",
    "HTTP_HEADERS",
    "SSL_TLS",
    "DNS_SECURITY",
    "EXPOSED_BACKUPS",
  ],
  PLUGIN_AUDIT: [
    "INACTIVE_PLUGINS",
    "VULNERABLE_PLUGINS",
    "ABANDONED_PLUGINS",
    "INACTIVE_THEMES",
    "VULNERABLE_THEMES",
    "WORDPRESS_CORE",
    "COMPOSER_VULNERABILITIES",
    "SECURE_GUARD",
  ],
};
// ─── Schedule Types ──────────────────────────────────────────────────────────

export type SecurityScheduleFrequency = "daily" | "weekly" | "monthly";

export interface SecurityScanSchedule {
  id: number;
  server_id?: number | null;
  environment_id?: number | null;
  scan_types: SecurityScanType[];
  frequency: SecurityScheduleFrequency;
  hour: number;
  minute: number;
  day_of_week?: number | null;
  day_of_month?: number | null;
  enabled: boolean;
  last_run_at?: string | null;
  notify_enabled: boolean;
  notify_threshold: SecuritySeverity;
  created_at: string;
  updated_at: string;
}

export interface SecurityScheduledScanPayload {
  scheduleId: number;
  serverId?: number;
  environmentId?: number;
  scanTypes: SecurityScanType[];
  notifyEnabled: boolean;
  notifyThreshold: SecuritySeverity;
}

// ─── Hardening Action Types ───────────────────────────────────────────────────

/**
 * Server-scoped hardening actions.
 * Each action is idempotent — running it twice produces `skipped` on the
 * second run if the fix is already in place.
 */
export type ServerHardeningActionType =
  | "FIX_WORLD_WRITABLE" // chmod o-w all world-writable files in /home
  | "DISABLE_X11_FORWARDING" // sshd_config X11Forwarding no + reload
  | "SET_MAX_AUTH_TRIES" // sshd_config MaxAuthTries 3 + reload
  | "FIX_SSH_DIR_PERMS" // chmod 700 /root/.ssh + all /home/*/.ssh
  | "DISABLE_PASSWORD_AUTH" // sshd_config PasswordAuthentication no + reload
  | "INSTALL_FAIL2BAN" // apt install (if missing) + systemctl enable/start
  | "INSTALL_AUDITD" // apt install (if missing) + systemctl enable/start
  | "BLOCK_BRUTE_FORCE_IPS" // detect IPs ≥50 failed logins → ufw deny each
  | "DELETE_PHP_UPLOAD_FILES" // rm PHP files in /home/*/public_html/*/uploads/
  | "CLEAN_HTACCESS_REDIRECTS" // remove hardcoded external-domain RewriteRule lines
  | "RESTRICT_INTERNAL_PORTS" // bind Redis, MySQL, Memcached to localhost & deny in firewall
  | "QUARANTINE_MALWARE" // move detected malware files to a quarantine directory
  | "CLEAN_SUSPICIOUS_CRONS" // remove cron entries matching malware persistence patterns
  | "REMOVE_EXPOSED_BACKUPS"; // move SQL dumps out of web-accessible directories

/**
 * Environment-scoped (WordPress) hardening actions.
 * Resolves web root automatically for both standard WP and Bedrock layouts.
 */
export type EnvironmentHardeningActionType =
  | "BLOCK_PHP_UPLOADS" // add deny-php rule to wp-content/uploads/.htaccess
  | "BLOCK_XMLRPC" // deny xmlrpc.php via .htaccess
  | "BLOCK_VERSION_DISCLOSURE" // deny readme.html, license.txt, readme.txt
  | "ADD_SECURITY_HEADERS" // X-Frame-Options, X-Content-Type-Options, XSS
  | "DISABLE_DIRECTORY_LISTING" // Options -Indexes
  | "DELETE_PHP_UPLOAD_FILES" // rm PHP files from wp-content/uploads/
  | "CLEAN_HTACCESS_REDIRECTS" // remove external-domain RewriteRule lines
  | "BLOCK_DEBUG_LOG" // deny HTTP access to *.log files (debug.log) via .htaccess
  | "BLOCK_SENSITIVE_FILES" // deny .env, *.bak, *.sql, composer files via .htaccess
  | "DISABLE_FILE_EDITOR" // add WP_DISALLOW_FILE_EDIT=true to wp-config.php
  | "BLOCK_USER_ENUMERATION" // redirect ?author=N queries to block username enumeration
  | "FORCE_REINSTALL_CORE" // wp core download --force
  | "UPDATE_ALL_PLUGINS" // wp plugin update --all
  | "QUARANTINE_MALWARE"; // move detected malware files to a quarantine directory

export const SERVER_HARDENING_ACTION_TYPES: ServerHardeningActionType[] = [
  "FIX_WORLD_WRITABLE",
  "DISABLE_X11_FORWARDING",
  "SET_MAX_AUTH_TRIES",
  "FIX_SSH_DIR_PERMS",
  "INSTALL_FAIL2BAN",
  "RESTRICT_INTERNAL_PORTS",
  "CLEAN_HTACCESS_REDIRECTS",
  "QUARANTINE_MALWARE",
  "CLEAN_SUSPICIOUS_CRONS",
  "REMOVE_EXPOSED_BACKUPS",
];

export const ENVIRONMENT_HARDENING_ACTION_TYPES: EnvironmentHardeningActionType[] =
  [
    "BLOCK_PHP_UPLOADS",
    "BLOCK_XMLRPC",
    "BLOCK_VERSION_DISCLOSURE",
    "ADD_SECURITY_HEADERS",
    "DISABLE_DIRECTORY_LISTING",
    "CLEAN_HTACCESS_REDIRECTS",
    "BLOCK_DEBUG_LOG",
    "BLOCK_SENSITIVE_FILES",
    "DISABLE_FILE_EDITOR",
    "BLOCK_USER_ENUMERATION",
    "QUARANTINE_MALWARE",
  ];

export interface HardeningActionResult {
  action: string;
  /** applied = change made; skipped = already in desired state; failed = error */
  status: "applied" | "skipped" | "failed";
  detail: string;
}

export interface SecurityServerHardeningPayload {
  serverId: number;
  jobExecutionId: number;
  actions: ServerHardeningActionType[];
}

export interface SecurityEnvironmentHardeningPayload {
  environmentId: number;
  jobExecutionId: number;
  actions: EnvironmentHardeningActionType[];
}

export interface SecurityBaselineItemRecord {
  id: number;
  baseline_id: number;
  category: string;
  key: string;
  value: unknown;
  created_at: string;
}

export interface SecurityBaselineRecord {
  id: number;
  server_id?: number | null;
  environment_id?: number | null;
  label?: string | null;
  created_by_id?: number | null;
  created_at: string;
  items?: SecurityBaselineItemRecord[];
}

export interface SecurityDriftEventRecord {
  id: number;
  server_id?: number | null;
  environment_id?: number | null;
  baseline_id: number;
  category: string;
  key: string;
  change_type: "added" | "removed" | "modified" | "permission_changed" | "owner_changed";
  old_value?: unknown;
  new_value?: unknown;
  detected_at: string;
  finding_id?: number | null;
}

export type SecurityIncidentStatus =
  | "open"
  | "investigating"
  | "contained"
  | "resolved"
  | "false_positive";

export interface SecurityIncidentRecord {
  id: number;
  server_id?: number | null;
  title: string;
  summary?: string | null;
  severity: SecuritySeverity;
  status: SecurityIncidentStatus;
  confidence: string;
  detected_at: string;
  resolved_at?: string | null;
  created_at: string;
  updated_at: string;
  server?: { id: number; name: string } | null;
  findings?: SecurityFindingRecord[];
}

export interface SecurityAlertRuleRecord {
  id: number;
  name: string;
  enabled: boolean;
  min_severity?: SecuritySeverity | null;
  categories: string[];
  server_ids: number[];
  channel_ids: number[];
  create_incident: boolean;
  cooldown_minutes: number;
  last_fired_at?: string | null;
  created_at: string;
  updated_at: string;
}

export type SecurityWatcherMode = "agentless" | "agent";
export type SecurityWatcherStatus = "online" | "degraded" | "offline" | "disabled";

export interface SecurityWatcherRecord {
  id: number;
  server_id: number;
  enabled: boolean;
  mode: SecurityWatcherMode;
  status: SecurityWatcherStatus;
  interval_minutes: number;
  last_heartbeat?: string | null;
  last_event_at?: string | null;
  collector_version?: string | null;
  watcher_errors: string[];
  watch_processes: boolean;
  watch_files: boolean;
  watch_auth: boolean;
  watch_services: boolean;
  watch_cron: boolean;
  watch_wordpress: boolean;
  extra_watch_paths: string[];
  excluded_paths: string[];
  created_at: string;
  updated_at: string;
  server?: { id: number; name: string; ip_address: string; status: string } | null;
}
