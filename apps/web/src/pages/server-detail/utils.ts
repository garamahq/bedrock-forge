export const SERVER_STATUS_VARIANT: Record<
  string,
  "success" | "destructive" | "secondary"
> = {
  online: "success",
  offline: "destructive",
  unknown: "secondary",
};

export function fmtUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function parseCyberPanelVersion(
  version: string | null | undefined,
): string | null {
  if (!version) return null;
  let trimmed = version.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed === "string") {
        trimmed = parsed.trim();
      }
    } catch {
      // ignore non-JSON string wrapper
    }
  }
  if (trimmed.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (
        parsed &&
        typeof parsed === "object" &&
        "version" in parsed &&
        typeof (parsed as { version?: unknown }).version === "string"
      ) {
        return (parsed as { version: string }).version;
      }
    } catch {
      // ignore malformed JSON
    }
  }
  return trimmed;
}
