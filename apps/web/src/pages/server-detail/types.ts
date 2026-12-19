export interface ServerEnvironment {
  id: number;
  type: string;
  url: string | null;
  root_path: string;
  google_drive_folder_id: string | null;
  project: {
    id: number;
    name: string;
    client: { id: number; name: string };
  };
}

export interface ServerDetail {
  id: number;
  name: string;
  ip_address: string;
  ssh_port: number;
  ssh_user: string;
  provider: string | null;
  status: "online" | "offline" | "unknown";
  cyberpanel_version: string | null;
  os_name?: string | null;
  kernel_version?: string | null;
  ols_version?: string | null;
  cpu_cores?: number | null;
  cpu_usage?: number | null;
  load_1m?: number | null;
  memory_used_mb?: number | null;
  memory_total_mb?: number | null;
  swap_used_mb?: number | null;
  swap_total_mb?: number | null;
  disk_used_gb?: number | null;
  disk_total_gb?: number | null;
  uptime_seconds?: number | null;
  last_reboot_at?: string | null;
  reboot_required?: boolean;
  pending_updates?: number | null;
  pending_security_updates?: number | null;
  raid_status?: string | null;
  raid_detail?: string | null;
  smart_status?: string | null;
  failed_services_count?: number | null;
  failed_services?: string[];
  telemetry_updated_at?: string | null;
  created_at: string;
  environments: ServerEnvironment[];
  _count: { environments: number };
}

export interface SshHealth {
  active: number;
  idle: number;
  total: number;
  maxConnections: number;
  status: "healthy" | "busy" | "empty";
}

export interface TopProcess {
  pid: string;
  user: string;
  cpu: string;
  mem: string;
  command: string;
}

export interface ServerAlert {
  type: "cpu" | "memory" | "disk" | "raid" | "services" | "updates" | "offline";
  level: "warning" | "critical";
  message: string;
}

export interface SystemStats {
  cpu_cores?: number | null;
  cpu_usage: number | null;
  memory_used_mb: number | null;
  memory_total_mb: number | null;
  swap_used_mb?: number | null;
  swap_total_mb?: number | null;
  disk_used_gb: number | null;
  disk_total_gb: number | null;
  uptime_seconds: number | null;
  last_reboot_at?: string | null;
  load_average: [number, number, number] | null;
  ping_ms: number | null;
  os_name?: string | null;
  kernel_version?: string | null;
  cyberpanel_version?: string | null;
  ols_version?: string | null;
  reboot_required?: boolean;
  pending_updates?: number | null;
  pending_security_updates?: number | null;
  raid_status?: string | null;
  raid_detail?: string | null;
  smart_status?: string | null;
  failed_services_count?: number;
  failed_services?: string[];
  top_processes?: TopProcess[];
  alerts?: ServerAlert[];
}

export interface MetricPoint {
  timestamp: string;
  cpu_usage: number | null;
  memory_pct: number | null;
  disk_pct: number | null;
  load_1m: number | null;
  ping_ms: number | null;
}

export type { PanelCredentials } from "@/components/servers/PanelCredentialsDialog";
