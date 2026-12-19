export function formatShortUptime(seconds?: number | null): string {
  if (seconds === null || seconds === undefined || seconds < 0) return "—";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${Math.max(1, m)}m`;
}

export function MiniUsageBar({ pct }: { pct: number }) {
  const tone =
    pct >= 90 ? "bg-destructive" : pct >= 78 ? "bg-warning" : "bg-primary";
  return (
    <div className="w-20 bg-muted/70 rounded-full h-1.5 overflow-hidden">
      <div
        className={`h-1.5 rounded-full ${tone}`}
        style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
      />
    </div>
  );
}
