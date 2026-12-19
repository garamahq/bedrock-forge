export interface Server {
  id: number;
  name: string;
  ip_address: string;
  ssh_port: number;
  ssh_user: string;
  provider: string | null;
  status: "online" | "offline" | "unknown";
  cyberpanel_version?: string | null;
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
}

export const STATUS_VARIANT: Record<
  string,
  "success" | "destructive" | "secondary"
> = {
  online: "success",
  offline: "destructive",
  unknown: "secondary",
};
