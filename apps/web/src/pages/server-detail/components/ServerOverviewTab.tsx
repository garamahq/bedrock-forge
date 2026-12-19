import React, { useState } from "react";
import {
  Activity,
  AlertTriangle,
  Cpu,
  HardDrive,
  MemoryStick,
  RefreshCw,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useServerOverviewQueries } from "../hooks";
import type { ServerAlert, ServerDetail } from "../types";

type OverviewModalKind =
  | "processes"
  | "disk"
  | "hardware"
  | "updates"
  | "services"
  | null;

function StatCard({
  label,
  value,
  unit,
  icon: Icon,
  percent,
  valueTone = "default",
  subtext,
  subtextTone = "muted",
  warningIcon = false,
}: {
  label: string;
  value: string | number;
  unit?: string;
  icon: React.ElementType;
  percent?: number;
  valueTone?: "default" | "success" | "warning" | "destructive";
  subtext?: string;
  subtextTone?: "muted" | "warning" | "destructive";
  warningIcon?: boolean;
}): React.ReactElement {
  const toneClass =
    valueTone === "destructive"
      ? "text-destructive"
      : valueTone === "warning"
        ? "text-warning"
        : valueTone === "success"
          ? "text-success"
          : "text-foreground";

  const subClass =
    subtextTone === "destructive"
      ? "text-destructive font-medium"
      : subtextTone === "warning"
        ? "text-warning font-medium"
        : "text-muted-foreground";

  return (
    <div className="bg-card border border-border/75 rounded-xl p-4 space-y-2.5 shadow-2xs hover:border-border transition-colors">
      <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
        <span className="flex items-center gap-2">
          <span className="inline-flex p-1.5 rounded-lg bg-primary/10 text-primary border border-primary/20">
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          {label}
        </span>
        {warningIcon && (
          <AlertTriangle
            className={`h-4 w-4 ${valueTone === "destructive" ? "text-destructive" : "text-warning"}`}
            aria-label={`${label} warning`}
          />
        )}
      </div>

      <div className="flex items-baseline gap-2 pt-0.5 flex-wrap">
        <span
          className={`text-2xl font-bold tracking-tight tabular-nums ${toneClass}`}
        >
          {value}
        </span>
        {unit && (
          <span className="text-xs text-muted-foreground font-medium">
            {unit}
          </span>
        )}
      </div>

      {percent !== undefined && (
        <div className="w-full bg-muted/60 rounded-full h-2 overflow-hidden">
          <div
            className={`h-2 rounded-full transition-[width] duration-500 ${
              percent >= 90
                ? "bg-destructive"
                : percent >= 75
                  ? "bg-warning"
                  : "bg-primary"
            }`}
            style={{ width: `${Math.min(percent, 100)}%` }}
          />
        </div>
      )}

      {subtext && (
        <p className={`text-xs truncate tabular-nums ${subClass}`}>
          {subtext}
        </p>
      )}
    </div>
  );
}

function getAlertActionMeta(type: ServerAlert["type"]): {
  label: string;
  modal?: Exclude<OverviewModalKind, null>;
  isConnectionTest?: boolean;
} {
  switch (type) {
    case "disk":
      return { label: "Disk Usage", modal: "disk" };
    case "raid":
      return { label: "Hardware Details", modal: "hardware" };
    case "updates":
      return { label: "Update Summary", modal: "updates" };
    case "services":
      return { label: "Failed Units", modal: "services" };
    case "offline":
      return { label: "Test Connection", isConnectionTest: true };
    case "cpu":
    case "memory":
    default:
      return { label: "View Processes", modal: "processes" };
  }
}

export function ServerOverviewTab({
  server,
  onTestConnection,
  isTestingConnection = false,
}: {
  server: ServerDetail;
  onTestConnection?: () => void;
  isTestingConnection?: boolean;
}): React.ReactElement {
  const [metricRange, setMetricRange] = useState<"1h" | "24h" | "7d">("24h");
  const [activeModal, setActiveModal] = useState<OverviewModalKind>(null);

  const prefersReducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const { statsQuery, metricsQuery } = useServerOverviewQueries(
    server.id,
    metricRange,
  );

  const stats = statsQuery.data;
  const metricsHistory = metricsQuery.data;

  const cpuPct =
    stats?.cpu_usage !== null && stats?.cpu_usage !== undefined
      ? Math.round(stats.cpu_usage)
      : null;
  const memPct =
    stats?.memory_used_mb !== null &&
    stats?.memory_used_mb !== undefined &&
    stats?.memory_total_mb
      ? Math.round((stats.memory_used_mb / stats.memory_total_mb) * 100)
      : null;
  const diskPct =
    stats?.disk_used_gb !== null &&
    stats?.disk_used_gb !== undefined &&
    stats?.disk_total_gb
      ? Math.round((stats.disk_used_gb / stats.disk_total_gb) * 100)
      : null;

  const cpuCores = stats?.cpu_cores ?? server.cpu_cores;
  const raidStatus = stats?.raid_status ?? server.raid_status;
  const raidDetail = stats?.raid_detail ?? server.raid_detail;
  const smartStatus = stats?.smart_status ?? server.smart_status;
  const pendingUpdates = stats?.pending_updates ?? server.pending_updates;
  const securityUpdates =
    stats?.pending_security_updates ?? server.pending_security_updates ?? 0;
  const rebootRequired = Boolean(
    stats?.reboot_required ?? server.reboot_required,
  );
  const failedServicesCount =
    stats?.failed_services_count ?? server.failed_services_count ?? 0;
  const failedServices = stats?.failed_services ?? server.failed_services ?? [];

  // Deduplicate telemetry alerts by type and synthesize a systemd alert only if services actually failed.
  const deduplicatedAlerts = Array.from(
    (stats?.alerts ?? []).reduce<Map<ServerAlert["type"], ServerAlert>>(
      (acc, alert) => {
        if (!acc.has(alert.type)) acc.set(alert.type, alert);
        return acc;
      },
      new Map(),
    ),
  ).map(([, alert]) => alert);

  if (
    failedServicesCount > 0 &&
    !deduplicatedAlerts.some((a) => a.type === "services")
  ) {
    deduplicatedAlerts.push({
      type: "services",
      level: "critical",
      message: `${failedServicesCount} systemd unit${failedServicesCount === 1 ? "" : "s"} failed`,
    });
  }

  const diskSubtext = (() => {
    const usageText =
      stats?.disk_used_gb !== null &&
      stats?.disk_used_gb !== undefined &&
      stats?.disk_total_gb
        ? `${stats.disk_used_gb.toFixed(0)} / ${stats.disk_total_gb.toFixed(0)} GB`
        : null;
    const hwText =
      raidStatus === "degraded"
        ? "RAID degraded"
        : raidStatus === "healthy"
          ? "RAID healthy"
          : smartStatus
            ? `SMART ${smartStatus}`
            : null;
    return [usageText, hwText].filter(Boolean).join(" · ") || undefined;
  })();

  const memSubtext = (() => {
    const usageText =
      stats?.memory_used_mb !== null &&
      stats?.memory_used_mb !== undefined &&
      stats?.memory_total_mb
        ? `${(stats.memory_used_mb / 1024).toFixed(1)} / ${(stats.memory_total_mb / 1024).toFixed(1)} GB`
        : null;
    const swapText =
      stats?.swap_total_mb && stats.swap_total_mb > 0
        ? `Swap ${((stats.swap_used_mb ?? 0) / 1024).toFixed(1)}/${(stats.swap_total_mb / 1024).toFixed(1)} GB`
        : null;
    return [usageText, swapText].filter(Boolean).join(" · ") || undefined;
  })();

  return (
    <div className="space-y-5">
      {deduplicatedAlerts.length > 0 && (
        <div className="space-y-2">
          {deduplicatedAlerts.map((alert) => {
            const action = getAlertActionMeta(alert.type);
            const hideProcsAction =
              action.modal === "processes" &&
              !(stats?.top_processes && stats.top_processes.length > 0);
            const hideConnectionAction =
              action.isConnectionTest && !onTestConnection;

            return (
              <div
                key={alert.type}
                role="alert"
                className={`flex items-center gap-3 px-4 py-3 rounded-xl border text-sm font-medium ${
                  alert.level === "critical"
                    ? "border-destructive/40 bg-destructive/10 text-destructive"
                    : "border-warning/40 bg-warning/10 text-warning"
                }`}
              >
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span className="flex-1 min-w-0">{alert.message}</span>
                {!hideProcsAction && !hideConnectionAction && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 text-xs bg-background/80 shrink-0"
                    disabled={action.isConnectionTest && isTestingConnection}
                    onClick={() => {
                      if (action.isConnectionTest) {
                        onTestConnection?.();
                      } else if (action.modal) {
                        setActiveModal(action.modal);
                      }
                    }}
                  >
                    {action.label}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {statsQuery.isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-32 rounded-xl" />
          ))}
        </div>
      ) : stats ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            label="CPU"
            value={cpuPct !== null ? `${cpuPct}%` : "—"}
            unit={cpuCores ? `${cpuCores} vCPU` : undefined}
            icon={Cpu}
            percent={cpuPct ?? undefined}
            valueTone={
              cpuPct !== null && cpuPct >= 90
                ? "destructive"
                : cpuPct !== null && cpuPct >= 75
                  ? "warning"
                  : "default"
            }
            subtext={
              stats.load_average
                ? `Load ${stats.load_average.map((v) => v.toFixed(2)).join(" · ")}`
                : "No load sample"
            }
          />

          <StatCard
            label="Memory"
            value={memPct !== null ? `${memPct}%` : "—"}
            icon={MemoryStick}
            percent={memPct ?? undefined}
            valueTone={
              memPct !== null && memPct >= 90
                ? "destructive"
                : memPct !== null && memPct >= 75
                  ? "warning"
                  : "default"
            }
            subtext={memSubtext}
          />

          <StatCard
            label="Disk"
            value={diskPct !== null ? `${diskPct}%` : "—"}
            icon={HardDrive}
            percent={diskPct ?? undefined}
            warningIcon={
              (diskPct !== null && diskPct >= 75) || raidStatus === "degraded"
            }
            valueTone={
              (diskPct !== null && diskPct >= 90) || raidStatus === "degraded"
                ? "destructive"
                : diskPct !== null && diskPct >= 75
                  ? "warning"
                  : "default"
            }
            subtext={diskSubtext}
            subtextTone={raidStatus === "degraded" ? "destructive" : "muted"}
          />

          <StatCard
            label="Updates"
            value={
              securityUpdates > 0
                ? `${securityUpdates} security`
                : pendingUpdates !== null && pendingUpdates !== undefined
                  ? pendingUpdates === 0
                    ? "Up to date"
                    : `${pendingUpdates} pending`
                  : "Checked"
            }
            unit={
              securityUpdates > 0 &&
              pendingUpdates !== null &&
              pendingUpdates !== undefined
                ? `/ ${pendingUpdates} total`
                : undefined
            }
            icon={RefreshCw}
            warningIcon={securityUpdates > 0 || rebootRequired}
            valueTone={
              securityUpdates > 0
                ? "destructive"
                : pendingUpdates && pendingUpdates > 0
                  ? "warning"
                  : pendingUpdates === 0
                    ? "success"
                    : "default"
            }
            subtext={`Reboot required: ${rebootRequired ? "Yes" : "No"}`}
            subtextTone={rebootRequired ? "warning" : "muted"}
          />
        </div>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 bg-card border border-border/75 rounded-xl p-4 space-y-4 shadow-2xs">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                Resource Usage History
              </h3>
              <p className="text-xs text-muted-foreground">
                CPU and Memory utilization over time
              </p>
            </div>
            <div className="flex items-center gap-1 bg-muted p-0.5 rounded-md self-start sm:self-auto">
              {(["1h", "24h", "7d"] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setMetricRange(r)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                    metricRange === r
                      ? "bg-background text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <div className="h-64 w-full">
            {metricsHistory && metricsHistory.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={metricsHistory}>
                  <defs>
                    <linearGradient id="cpuGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop
                        offset="5%"
                        stopColor="hsl(var(--primary))"
                        stopOpacity={0.35}
                      />
                      <stop
                        offset="95%"
                        stopColor="hsl(var(--primary))"
                        stopOpacity={0.0}
                      />
                    </linearGradient>
                    <linearGradient id="memGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop
                        offset="5%"
                        stopColor="hsl(var(--success))"
                        stopOpacity={0.35}
                      />
                      <stop
                        offset="95%"
                        stopColor="hsl(var(--success))"
                        stopOpacity={0.0}
                      />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                  <XAxis
                    dataKey="timestamp"
                    tickFormatter={(val: string) => {
                      try {
                        const d = new Date(val);
                        return metricRange === "7d"
                          ? d.toLocaleDateString([], {
                              month: "short",
                              day: "numeric",
                            })
                          : d.toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            });
                      } catch {
                        return "";
                      }
                    }}
                    tick={{ fontSize: 12 }}
                  />
                  <YAxis unit="%" domain={[0, 100]} tick={{ fontSize: 12 }} />
                  <RechartsTooltip
                    contentStyle={{
                      backgroundColor: "hsl(var(--card))",
                      borderColor: "hsl(var(--border))",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="cpu_usage"
                    name="CPU %"
                    stroke="hsl(var(--primary))"
                    strokeWidth={2}
                    fill="url(#cpuGrad)"
                    isAnimationActive={!prefersReducedMotion}
                  />
                  <Area
                    type="monotone"
                    dataKey="memory_pct"
                    name="Memory %"
                    stroke="hsl(var(--success))"
                    strokeWidth={2}
                    fill="url(#memGrad)"
                    isAnimationActive={!prefersReducedMotion}
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center text-muted-foreground text-xs p-6 border border-dashed rounded-lg">
                <Activity className="h-8 w-8 mb-2 opacity-40 text-primary" />
                <p className="font-medium">No history points yet</p>
                <p className="max-w-sm mt-1">
                  Snapshots are stored during periodic health checks and manual
                  refreshes.
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="bg-card border border-border/75 rounded-xl p-4 space-y-3 flex flex-col shadow-2xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-foreground">
              Top Processes
            </h3>
            {stats?.top_processes && stats.top_processes.length > 0 && (
              <Badge variant="outline" className="text-xs">
                {stats.top_processes.length} active
              </Badge>
            )}
          </div>

          {stats?.top_processes && stats.top_processes.length > 0 ? (
            <div className="space-y-2 flex-1 overflow-y-auto max-h-64 text-xs font-mono">
              {stats.top_processes.map((p, idx) => (
                <div
                  key={`${p.pid}-${idx}`}
                  className="flex items-center justify-between p-2.5 rounded-lg bg-muted/40 hover:bg-muted/70 transition-colors"
                >
                  <div className="min-w-0 flex-1 pr-2">
                    <p className="font-semibold text-foreground truncate">
                      {p.command}
                    </p>
                    <p className="text-muted-foreground">
                      PID {p.pid} · {p.user}
                    </p>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <span className="font-semibold text-primary">{p.cpu}</span>
                    <span className="text-muted-foreground ml-1.5">
                      {p.mem}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center text-muted-foreground text-xs p-4 border border-dashed rounded-lg">
              <Cpu className="h-6 w-6 mb-2 opacity-40" />
              <p>No active processes reported</p>
            </div>
          )}
        </div>
      </div>

      {/* Processes Modal */}
      <Dialog
        open={activeModal === "processes"}
        onOpenChange={(open) => !open && setActiveModal(null)}
      >
        <DialogContent className="sm:max-w-2xl max-h-[85vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Cpu className="h-5 w-5 text-primary" />
              Active Processes ({server.name})
            </DialogTitle>
            <DialogDescription>
              Sorted by CPU and memory utilization.
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto space-y-2 py-2">
            {stats?.top_processes && stats.top_processes.length > 0 ? (
              <div className="border rounded-md divide-y font-mono text-xs">
                <div className="grid grid-cols-12 gap-2 px-3 py-2 bg-muted/60 font-semibold text-muted-foreground">
                  <span className="col-span-2">PID</span>
                  <span className="col-span-2">USER</span>
                  <span className="col-span-2 text-right">CPU</span>
                  <span className="col-span-2 text-right">MEM</span>
                  <span className="col-span-4">COMMAND</span>
                </div>
                {stats.top_processes.map((p, idx) => (
                  <div
                    key={`${p.pid}-${idx}`}
                    className="grid grid-cols-12 gap-2 px-3 py-2 hover:bg-muted/30 items-center"
                  >
                    <span className="col-span-2 text-muted-foreground">
                      {p.pid}
                    </span>
                    <span className="col-span-2 truncate">{p.user}</span>
                    <span className="col-span-2 text-right font-semibold text-primary">
                      {p.cpu}
                    </span>
                    <span className="col-span-2 text-right text-muted-foreground">
                      {p.mem}
                    </span>
                    <span
                      className="col-span-4 truncate font-medium text-foreground"
                      title={p.command}
                    >
                      {p.command}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground text-center py-6">
                No processes reported.
              </p>
            )}
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setActiveModal(null)}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Disk Usage & Hardware Modal */}
      <Dialog
        open={activeModal === "disk" || activeModal === "hardware"}
        onOpenChange={(open) => !open && setActiveModal(null)}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <HardDrive className="h-5 w-5 text-primary" />
              {activeModal === "hardware"
                ? `Storage Hardware (${server.name})`
                : `Disk Usage (${server.name})`}
            </DialogTitle>
            <DialogDescription>
              Storage capacity, RAID array state, and SMART disk health.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-sm">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border p-3 space-y-1">
                <p className="text-xs text-muted-foreground">Used / Total</p>
                <p className="font-mono font-semibold tabular-nums">
                  {stats?.disk_used_gb !== null &&
                  stats?.disk_used_gb !== undefined &&
                  stats?.disk_total_gb
                    ? `${stats.disk_used_gb.toFixed(1)} / ${stats.disk_total_gb.toFixed(1)} GB (${diskPct}%)`
                    : "—"}
                </p>
              </div>
              <div className="rounded-lg border p-3 space-y-1">
                <p className="text-xs text-muted-foreground">Free Space</p>
                <p className="font-mono font-semibold tabular-nums">
                  {stats?.disk_used_gb !== null &&
                  stats?.disk_used_gb !== undefined &&
                  stats?.disk_total_gb
                    ? `${Math.max(0, stats.disk_total_gb - stats.disk_used_gb).toFixed(1)} GB`
                    : "—"}
                </p>
              </div>
            </div>

            <div className="rounded-lg border p-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">RAID Status</span>
                <Badge
                  variant={
                    raidStatus === "degraded"
                      ? "destructive"
                      : raidStatus === "healthy"
                        ? "success"
                        : "secondary"
                  }
                  className="text-xs"
                >
                  {raidStatus ?? "Not detected"}
                </Badge>
              </div>
              {raidDetail && (
                <p className="text-xs font-mono text-muted-foreground break-all">
                  {raidDetail}
                </p>
              )}
              <div className="flex items-center justify-between text-xs pt-1 border-t border-border/50">
                <span className="text-muted-foreground">SMART Status</span>
                <span className="font-mono font-medium">
                  {smartStatus ?? "Not available"}
                </span>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setActiveModal(null)}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Updates Modal */}
      <Dialog
        open={activeModal === "updates"}
        onOpenChange={(open) => !open && setActiveModal(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <RefreshCw className="h-5 w-5 text-primary" />
              Package Updates ({server.name})
            </DialogTitle>
            <DialogDescription>
              Pending OS security and package updates detected on last probe.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-sm">
            <div className="flex items-center justify-between rounded-lg border p-3">
              <span className="text-muted-foreground">Security updates</span>
              <span className="font-mono font-semibold text-destructive tabular-nums">
                {securityUpdates}
              </span>
            </div>
            <div className="flex items-center justify-between rounded-lg border p-3">
              <span className="text-muted-foreground">Total pending</span>
              <span className="font-mono font-semibold tabular-nums">
                {pendingUpdates ?? 0}
              </span>
            </div>
            <div className="flex items-center justify-between rounded-lg border p-3">
              <span className="text-muted-foreground">Reboot required</span>
              <Badge
                variant={rebootRequired ? "warning" : "secondary"}
                className="text-xs"
              >
                {rebootRequired ? "Yes" : "No"}
              </Badge>
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setActiveModal(null)}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Failed Systemd Units Modal */}
      <Dialog
        open={activeModal === "services"}
        onOpenChange={(open) => !open && setActiveModal(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              Failed Systemd Units ({failedServicesCount})
            </DialogTitle>
            <DialogDescription>
              Services currently in a failed state on {server.name}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 py-2">
            {failedServices.length > 0 ? (
              <ul className="space-y-1.5 font-mono text-xs">
                {failedServices.map((unit) => (
                  <li
                    key={unit}
                    className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-destructive"
                  >
                    {unit}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                No failed systemd unit names reported.
              </p>
            )}
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setActiveModal(null)}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
