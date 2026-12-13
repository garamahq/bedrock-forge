export interface JobItem {
  id: number;
  queue_name: string;
  job_type: string | null;
  status: string;
  progress: number;
  last_error?: string | null;
  payload?: Record<string, unknown> | null;
  created_at: string;
  environment?: {
    id?: number;
    url: string;
    project?: { id: number; name: string };
  } | null;
}

export interface DashboardSummary {
  projects: { total: number };
  servers: { total: number };
  clients: { total: number };
  monitors: {
    total: number;
    up: number;
    down: number;
    avgUptime: number | null;
  };
  domains: { expiringSoon: number };
  recentJobs: JobItem[];
  runningJobs: JobItem[];
  failedJobs24h: JobItem[];
}

export interface AttentionItem {
  id: string;
  severity: "critical" | "warning" | "info";
  type: string;
  title: string;
  description: string;
  environmentId?: number;
  projectId?: number;
  projectName?: string;
  action: string;
  actionPayload: Record<string, unknown>;
}

export interface HealthScore {
  environmentId: number;
  projectId: number;
  projectName: string;
  envType: string;
  url: string;
  score: number;
  breakdown: {
    backupRecency: number;
    uptimePct: number;
    domainExpiry: number;
    pluginScanFreshness: number;
    jobFailureRate: number;
  };
}

export interface DailyTrendPoint {
  date: string;
  label: string;
  backupsOk: number;
  backupsFailed: number;
  syncOps: number;
  pluginUpdates: number;
  downEvents: number;
}

export interface Summary24h {
  backupsSucceeded: number;
  backupsFailed: number;
  monitorDownEvents: number;
  monitorDownMinutesTotal: number;
  syncOperations: number;
  pluginUpdates: number;
  dailyTrend?: DailyTrendPoint[];
}
