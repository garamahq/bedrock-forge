export interface AttentionTarget {
  type: string;
  projectId?: number;
  environmentId?: number;
  actionPayload?: Record<string, unknown>;
}

function readPositiveId(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return String(value);
  }
  if (typeof value === "string" && /^\d+$/.test(value) && Number(value) > 0) {
    return value;
  }
  return null;
}

/**
 * Resolves the canonical destination route for a dashboard/work-queue attention item.
 */
export function attentionHref(
  item: AttentionTarget,
  fallback = "/problems",
): string {
  const payload = item.actionPayload ?? {};

  if (typeof payload.domainName === "string" && payload.domainName.trim()) {
    return `/domains?search=${encodeURIComponent(payload.domainName)}`;
  }

  if (item.type === "monitor_down") {
    const monitorId = readPositiveId(payload.monitorId);
    return monitorId ? `/monitors/${monitorId}` : "/monitors";
  }

  if (item.type === "no_monitor") {
    return "/monitors";
  }

  if (item.projectId && item.environmentId) {
    let tab = "backups";
    switch (item.type) {
      case "plugin_scan_stale":
        tab = "plugins";
        break;
      case "no_security_schedule":
        tab = "security";
        break;
      case "sync_failed":
        tab = "sync";
        break;
      case "backup_overdue":
      case "no_backup_schedule":
      case "backup_failed":
      default:
        tab = "backups";
        break;
    }
    return `/projects/${item.projectId}?tab=${tab}&env=${item.environmentId}`;
  }

  if (item.projectId) {
    return `/projects/${item.projectId}`;
  }

  return fallback;
}
