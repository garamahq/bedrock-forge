import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  Server,
  FolderKanban,
  Plus,
  Activity,
  Globe,
  RefreshCw,
  AlertTriangle,
  ArrowUpRight,
  HardDrive,
  ShieldCheck,
} from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import { api } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { PageHeader, ErrorState } from "@/components/crud";
import { ChartTooltip } from "@/components/charts/ChartTooltip";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";
import { useWebSocketEvent } from "@/lib/websocket";
import { toast } from "@/hooks/use-toast";
import { showEnhancedErrorToast } from "@/lib/error-explanation";
import { attentionHref } from "@/lib/attention-href";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  QuickBackupDialog,
  DashboardEnvironment,
} from "./dashboard/components/QuickBackupDialog";
import { EnvironmentsQuickGrid } from "./dashboard/components/EnvironmentsQuickGrid";
import { FailedJobsAssistant } from "./dashboard/components/FailedJobsAssistant";

const DASHBOARD_COLORS = {
  chartPrimary: "hsl(var(--chart-1))",
  success: "hsl(var(--chart-3))",
  warning: "hsl(var(--chart-4))",
  destructive: "hsl(var(--chart-5))",
  muted: "hsl(var(--muted))",
  mutedForeground: "hsl(var(--muted-foreground))",
  border: "hsl(var(--border))",
  card: "hsl(var(--card))",
  cardForeground: "hsl(var(--card-foreground))",
};

const HEALTH_COLORS = [
  DASHBOARD_COLORS.success,
  DASHBOARD_COLORS.warning,
  DASHBOARD_COLORS.destructive,
];

interface JobItem {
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

interface DashboardSummary {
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

interface AttentionItem {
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

interface HealthScore {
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

interface Summary24h {
  backupsSucceeded: number;
  backupsFailed: number;
  monitorDownEvents: number;
  monitorDownMinutesTotal: number;
  syncOperations: number;
  pluginUpdates: number;
}

function getRetryEndpoint(
  job: JobItem,
): { url: string; body: Record<string, unknown> } | null {
  const p = job.payload ?? {};
  if (job.queue_name === "backups") {
    const envId =
      (p as { environmentId?: number; environment_id?: number }).environmentId ??
      (p as { environmentId?: number; environment_id?: number }).environment_id;
    if (!envId) return null;
    return {
      url: "/backups/create",
      body: {
        environmentId: envId,
        type: (p as { type?: string }).type ?? "full",
      },
    };
  }
  if (job.queue_name === "sync") {
    const sourceId =
      (p as { sourceEnvironmentId?: number; source_environment_id?: number })
        .sourceEnvironmentId ??
      (p as { sourceEnvironmentId?: number; source_environment_id?: number })
        .source_environment_id;
    const targetId =
      (p as { targetEnvironmentId?: number; target_environment_id?: number })
        .targetEnvironmentId ??
      (p as { targetEnvironmentId?: number; target_environment_id?: number })
        .target_environment_id;
    if (!sourceId || !targetId) return null;
    return {
      url: "/sync/clone",
      body: {
        source_environment_id: sourceId,
        target_environment_id: targetId,
      },
    };
  }
  return null;
}

function getCancelEndpoint(job: JobItem): string | null {
  if (job.status !== "active" && job.status !== "queued") return null;
  if (job.queue_name === "backups")
    return `/backups/execution/${job.id}/cancel`;
  if (job.queue_name === "sync") return `/sync/execution/${job.id}/cancel`;
  return null;
}

function formatJobTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const now = new Date();
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (isToday) return `Today, ${time}`;
  const datePart = d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
  return `${datePart}, ${time}`;
}

export function DashboardPage() {
  const queryClient = useQueryClient();
  const [quickBackupOpen, setQuickBackupOpen] = useState(false);

  const { data: envs, isLoading: envsLoading } = useQuery<
    DashboardEnvironment[]
  >({
    queryKey: ["environments-all"],
    queryFn: () => api.get<DashboardEnvironment[]>("/environments"),
    refetchInterval: 30_000,
  });

  const {
    data: summary,
    isLoading,
    isError: summaryError,
    refetch: refetchSummary,
  } = useQuery<DashboardSummary>({
    queryKey: ["dashboard-summary"],
    queryFn: () => api.get("/dashboard/summary"),
    refetchInterval: 15_000,
  });

  const {
    data: attentionItems,
    isError: attentionError,
    refetch: refetchAttention,
  } = useQuery<AttentionItem[]>({
    queryKey: ["dashboard-attention"],
    queryFn: () => api.get("/dashboard/attention"),
    refetchInterval: 60_000,
  });

  const {
    data: healthScores,
    isLoading: healthScoresLoading,
    isError: healthScoresError,
    refetch: refetchHealthScores,
  } = useQuery<HealthScore[]>({
    queryKey: ["dashboard-health-scores"],
    queryFn: () => api.get("/dashboard/health-scores"),
    refetchInterval: 120_000,
  });

  const reducedMotion = usePrefersReducedMotion();

  const {
    data: summary24h,
    isLoading: activityLoading,
    isError: activityError,
    refetch: refetchActivity,
  } = useQuery<Summary24h>({
    queryKey: ["dashboard-summary-24h"],
    queryFn: () => api.get("/dashboard/summary-24h"),
    refetchInterval: 60_000,
  });

  useWebSocketEvent("job:completed", () => {
    void queryClient.invalidateQueries({ queryKey: ["dashboard-summary"] });
  });
  useWebSocketEvent("job:failed", () => {
    void queryClient.invalidateQueries({ queryKey: ["dashboard-summary"] });
  });
  useWebSocketEvent("job:progress", () => {
    void queryClient.invalidateQueries({ queryKey: ["dashboard-summary"] });
  });

  const retryMutation = useMutation({
    mutationFn: (target: { url: string; body: Record<string, unknown> }) =>
      api.post(target.url, target.body),
    onSuccess: () => {
      toast({
        title: "Operation retried",
        description: "A new job was queued with the latest configurations.",
      });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-summary"] });
    },
    onError: (err: unknown) => {
      showEnhancedErrorToast(err, "Retry failed");
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (url: string) =>
      api.post<{ cancelled?: boolean; terminated?: boolean }>(url, {}),
    onSuccess: (res) => {
      toast({
        title:
          res?.terminated === false
            ? "Cancellation requested — waiting for worker to stop"
            : "Job cancelled",
      });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-summary"] });
    },
    onError: (err: unknown) => {
      showEnhancedErrorToast(err, "Cancel failed");
    },
  });

  const runningJobs = summary?.runningJobs ?? [];
  const failedJobs24h = summary?.failedJobs24h ?? [];
  const attentionList = attentionItems ?? [];

  const activityData = [
    { label: "Backups", count: summary24h?.backupsSucceeded ?? 0 },
    { label: "Failed", count: summary24h?.backupsFailed ?? 0 },
    { label: "Down", count: summary24h?.monitorDownEvents ?? 0 },
    { label: "Sync", count: summary24h?.syncOperations ?? 0 },
    { label: "Updates", count: summary24h?.pluginUpdates ?? 0 },
  ];

  const avgUptime = summary?.monitors.avgUptime ?? null;

  const healthyCount = (healthScores ?? []).filter((h) => h.score >= 80).length;
  const warningCount = (healthScores ?? []).filter(
    (h) => h.score >= 50 && h.score < 80,
  ).length;
  const criticalCount = (healthScores ?? []).filter((h) => h.score < 50).length;
  const hasHealthData = Boolean(healthScores && healthScores.length > 0);
  const avgHealthScore = hasHealthData
    ? Math.round(
        healthScores!.reduce((sum, item) => sum + item.score, 0) /
          healthScores!.length,
      )
    : null;

  const healthData = [
    { name: "Healthy", value: healthyCount },
    { name: "Warning", value: warningCount },
    { name: "Critical", value: criticalCount },
  ];
  const nonZeroHealthSlices = healthData.some((d) => d.value > 0);

  const issueCount = failedJobs24h.length + attentionList.length;
  const hasIssues = issueCount > 0;

  const activeEnvironmentIds = runningJobs
    .map(
      (j) =>
        j.environment?.id ??
        ((j.payload as { environmentId?: number; environment_id?: number })
          ?.environmentId ??
          (j.payload as { environmentId?: number; environment_id?: number })
            ?.environment_id),
    )
    .filter((id): id is number => typeof id === "number");

  const monitorSubtext = summary?.monitors.total
    ? `${summary.monitors.up}/${summary.monitors.total} monitors up`
    : "No active monitors configured";

  const uptimeValueColor =
    avgUptime === null
      ? "text-muted-foreground"
      : avgUptime < 99
        ? "text-warning"
        : "text-success";

  return (
    <div className="space-y-6">
      {/* Header + Single Unified Operational Pulse */}
      <PageHeader
        title="Dashboard"
        description="Real-time fleet overview of servers, WordPress sites, and automated jobs."
        className="border-b border-border/50 pb-5"
        badge={
          isLoading ? (
            <StatusBadge
              status="pending"
              showDot
              pulse
              label="Checking fleet…"
            />
          ) : (
            <StatusBadge
              status={hasIssues ? "failed" : "online"}
              showDot
              pulse={hasIssues}
              label={
                hasIssues
                  ? `${issueCount} Attention Needed`
                  : "All Systems Operational"
              }
            />
          )
        }
      >
        <Button
          size="sm"
          variant="outline"
          className="h-9 gap-1.5 text-xs font-medium"
          onClick={() => setQuickBackupOpen(true)}
        >
          <HardDrive className="h-3.5 w-3.5 text-primary" />
          Quick Backup
        </Button>
        <Button
          asChild
          size="sm"
          className="h-9 gap-1.5 text-xs font-medium shadow-xs"
        >
          <Link to="/projects?create=1">
            <Plus className="h-3.5 w-3.5" />
            New Project
          </Link>
        </Button>
      </PageHeader>

      {summaryError && (
        <ErrorState
          title="Could not load fleet summary"
          onRetry={() => void refetchSummary()}
        />
      )}

      {/* KPI Fleet Strip (4 Restrained Cards) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <ModernStatCard
          label="Active Projects"
          value={summary?.projects.total}
          isLoading={isLoading}
          href="/projects"
          icon={<FolderKanban className="h-4 w-4 text-primary" />}
          subtext="Production & staging apps"
        />
        <ModernStatCard
          label="Managed Servers"
          value={summary?.servers.total}
          isLoading={isLoading}
          href="/servers"
          icon={<Server className="h-4 w-4 text-foreground" />}
          subtext={
            (summary?.servers.total ?? 0) > 0
              ? "SSH targets configured"
              : "No servers registered"
          }
          indicator={(summary?.servers.total ?? 0) > 0 ? "online" : undefined}
        />
        <ModernStatCard
          label="Monitor Uptime"
          value={avgUptime !== null ? `${avgUptime}%` : "—"}
          isLoading={isLoading}
          href="/monitors"
          icon={<Activity className="h-4 w-4 text-foreground" />}
          subtext={monitorSubtext}
          valueClassName={uptimeValueColor}
        />
        <ModernStatCard
          label="Domains Expiring"
          value={summary?.domains.expiringSoon ?? 0}
          isLoading={isLoading}
          href="/domains"
          icon={<Globe className="h-4 w-4 text-foreground" />}
          subtext={
            summary?.domains.expiringSoon
              ? "Action needed in 30 days"
              : "No renewals needed in 30d"
          }
          valueClassName={
            (summary?.domains.expiringSoon ?? 0) > 0 ? "text-warning" : ""
          }
        />
      </div>

      {/* Urgent Triage Band (Conditional: only when failures or attention items exist) */}
      {(hasIssues || attentionError) && (
        <section
          data-testid="urgent-triage-band"
          aria-label="Urgent Triage"
          className="space-y-3"
        >
          {failedJobs24h.length > 0 && (
            <FailedJobsAssistant
              failedJobs={failedJobs24h}
              onRetry={(job) => {
                const endp = getRetryEndpoint(job);
                if (endp) retryMutation.mutate(endp);
              }}
              isRetrying={retryMutation.isPending}
            />
          )}

          {attentionError ? (
            <ErrorState
              title="Priority attention queue unavailable"
              onRetry={() => void refetchAttention()}
            />
          ) : (
            attentionList.length > 0 && (
              <Card className="border-warning/30 bg-warning/5">
                <CardHeader className="flex flex-row items-center justify-between pb-3 border-b border-warning/15">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-warning" />
                    Priority Attention
                    <StatusBadge
                      status="warning"
                      label={`${attentionList.length} pending`}
                      className="text-xs"
                    />
                  </CardTitle>
                  <Button
                    asChild
                    variant="ghost"
                    size="sm"
                    className="text-xs"
                  >
                    <Link to="/problems">Work queue</Link>
                  </Button>
                </CardHeader>
                <CardContent className="pt-3 grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {attentionList.slice(0, 4).map((item) => (
                    <div
                      key={item.id}
                      className="flex items-start justify-between gap-3 p-3 rounded-lg border border-border/75 bg-card hover:border-border transition-colors text-xs"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <StatusBadge
                            status={item.severity}
                            className="text-xs"
                          />
                          <p className="font-medium text-foreground truncate">
                            {item.title}
                          </p>
                        </div>
                        <p className="text-xs text-muted-foreground line-clamp-1">
                          {item.description}
                        </p>
                      </div>
                      <Button
                        asChild
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 p-0 shrink-0"
                        aria-label={`Inspect ${item.title}`}
                      >
                        <Link to={attentionHref(item, "/problems")}>
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </Link>
                      </Button>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )
          )}
        </section>
      )}

      {/* Operational Analytics & Fleet Health */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Activity Chart (2 columns) */}
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between pb-3 border-b border-border/50">
            <div className="space-y-0.5">
              <CardTitle className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-primary" />
                Operational Activity (Last 24 Hours)
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                Distribution of automated and manual jobs across queues
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="h-2 w-2 rounded-full bg-primary" />
              <span>Operations</span>
            </div>
          </CardHeader>
          <CardContent className="pt-4 space-y-4">
            <div className="h-[220px] w-full">
              {activityLoading ? (
                <div className="flex h-full items-end gap-4 px-4 pb-2 pt-6">
                  {[45, 75, 30, 85, 55].map((h, i) => (
                    <Skeleton
                      key={i}
                      className="flex-1 rounded-t-md"
                      style={{ height: `${h}%` }}
                    />
                  ))}
                </div>
              ) : activityError ? (
                <ErrorState
                  title="Activity could not be loaded"
                  onRetry={() => void refetchActivity()}
                  className="py-6"
                />
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={activityData}
                    margin={{ top: 8, right: 12, bottom: 8, left: -8 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke={DASHBOARD_COLORS.border}
                      opacity={0.7}
                    />
                    <XAxis
                      dataKey="label"
                      interval={0}
                      axisLine={false}
                      tickLine={false}
                      tick={{
                        fontSize: 12,
                        fill: DASHBOARD_COLORS.mutedForeground,
                      }}
                    />
                    <YAxis
                      allowDecimals={false}
                      axisLine={false}
                      tickLine={false}
                      tick={{
                        fontSize: 12,
                        fill: DASHBOARD_COLORS.mutedForeground,
                      }}
                    />
                    <Tooltip
                      cursor={{ fill: "hsl(var(--muted) / 0.45)" }}
                      content={<ChartTooltip />}
                    />
                    <Bar
                      dataKey="count"
                      name="Executions"
                      fill={DASHBOARD_COLORS.chartPrimary}
                      radius={[4, 4, 0, 0]}
                      isAnimationActive={!reducedMotion}
                    />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>

            {/* Summary Metrics Strip (Interactive drill-downs) */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-3 border-t border-border/50 text-center">
              <Link
                to="/backups"
                className="rounded-lg bg-muted/45 hover:bg-muted/75 p-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="block text-xs text-muted-foreground">
                  Backups OK
                </span>
                <span className="text-sm font-semibold text-success tabular-nums">
                  {summary24h?.backupsSucceeded ?? 0}
                </span>
              </Link>
              <Link
                to="/activity"
                className="rounded-lg bg-muted/45 hover:bg-muted/75 p-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="block text-xs text-muted-foreground">
                  Sync Ops
                </span>
                <span className="text-sm font-semibold text-info tabular-nums">
                  {summary24h?.syncOperations ?? 0}
                </span>
              </Link>
              <Link
                to="/activity"
                className="rounded-lg bg-muted/45 hover:bg-muted/75 p-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="block text-xs text-muted-foreground">
                  Plugin Updates
                </span>
                <span className="text-sm font-semibold text-primary tabular-nums">
                  {summary24h?.pluginUpdates ?? 0}
                </span>
              </Link>
              <Link
                to="/monitors"
                className="rounded-lg bg-muted/45 hover:bg-muted/75 p-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="block text-xs text-muted-foreground">
                  Down Incidents
                </span>
                <span
                  className={cn(
                    "text-sm font-semibold tabular-nums",
                    (summary24h?.monitorDownEvents ?? 0) > 0
                      ? "text-destructive"
                      : "text-foreground",
                  )}
                >
                  {summary24h?.monitorDownEvents ?? 0}
                </span>
              </Link>
            </div>
          </CardContent>
        </Card>

        {/* Fleet Health Score (1 column, 3 tiers, truthful zero-safe fallback) */}
        <Card className="flex flex-col justify-between">
          <CardHeader className="pb-3 border-b border-border/50">
            <CardTitle className="flex items-center justify-between">
              <span className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-success" />
                Fleet Health Score
              </span>
              <span className="text-xs font-normal text-muted-foreground tabular-nums">
                {healthScoresLoading ? "…" : `${healthScores?.length ?? 0} scored`}
              </span>
            </CardTitle>
          </CardHeader>

          <CardContent className="pt-4 flex-1 flex flex-col justify-center">
            {healthScoresLoading ? (
              <div className="space-y-4">
                <div className="flex justify-center py-1">
                  <Skeleton className="h-[140px] w-[140px] rounded-full" />
                </div>
                <div className="space-y-1.5">
                  <Skeleton className="h-8 w-full rounded-lg" />
                  <Skeleton className="h-8 w-full rounded-lg" />
                  <Skeleton className="h-8 w-full rounded-lg" />
                </div>
              </div>
            ) : healthScoresError ? (
              <ErrorState
                title="Health scores unavailable"
                onRetry={() => void refetchHealthScores()}
                className="py-6"
              />
            ) : (
              <div className="space-y-4">
                <div className="relative flex justify-center py-1">
                  <div className="h-[140px] w-[140px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        {nonZeroHealthSlices && (
                          <Tooltip content={<ChartTooltip />} />
                        )}
                        <Pie
                          data={
                            nonZeroHealthSlices
                              ? healthData
                              : [{ name: "Unscored", value: 1 }]
                          }
                          cx="50%"
                          cy="50%"
                          innerRadius={46}
                          outerRadius={62}
                          paddingAngle={nonZeroHealthSlices ? 3 : 0}
                          dataKey="value"
                          isAnimationActive={!reducedMotion}
                        >
                          {nonZeroHealthSlices ? (
                            healthData.map((slice, index) => (
                              <Cell
                                key={slice.name}
                                fill={
                                  HEALTH_COLORS[index % HEALTH_COLORS.length]
                                }
                              />
                            ))
                          ) : (
                            <Cell fill={DASHBOARD_COLORS.muted} />
                          )}
                        </Pie>
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                      <span className="text-xl font-bold text-foreground tabular-nums">
                        {avgHealthScore !== null ? avgHealthScore : "—"}
                      </span>
                      <span className="text-xs text-muted-foreground font-medium">
                        Avg Score
                      </span>
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between p-2 rounded-lg bg-muted/40">
                    <span className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-success" />
                      <span>Healthy (80+)</span>
                    </span>
                    <span className="font-semibold text-foreground tabular-nums">
                      {healthyCount}
                    </span>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-muted/40">
                    <span className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-warning" />
                      <span>Warning (50–79)</span>
                    </span>
                    <span className="font-semibold text-foreground tabular-nums">
                      {warningCount}
                    </span>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-muted/40">
                    <span className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-destructive" />
                      <span>Critical (&lt;50)</span>
                    </span>
                    <span className="font-semibold text-foreground tabular-nums">
                      {criticalCount}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Live Operations Stream */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-3 border-b border-border/50">
          <CardTitle className="flex items-center gap-2">
            <RefreshCw
              className={cn(
                "h-4 w-4 text-primary",
                runningJobs.length > 0 && "animate-spin",
              )}
            />
            Recent Operations Stream
          </CardTitle>
          <Button asChild variant="ghost" size="sm" className="text-xs">
            <Link to="/activity">Full log</Link>
          </Button>
        </CardHeader>
        <CardContent className="pt-2 px-0">
          {(summary?.recentJobs || []).length === 0 ? (
            <div className="text-center py-8 text-muted-foreground text-xs">
              No recent operations recorded.
            </div>
          ) : (
            <div className="divide-y divide-border/40">
              {(summary?.recentJobs || []).slice(0, 6).map((job) => {
                const cancelUrl = getCancelEndpoint(job);
                const isLive =
                  job.status === "active" || job.status === "queued";

                return (
                  <div
                    key={job.id}
                    className="flex items-center justify-between gap-4 px-5 py-3 hover:bg-muted/30 transition-colors text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="font-medium text-foreground truncate capitalize">
                            {job.job_type?.replace(":", " ") || job.queue_name}
                          </p>
                          {job.environment?.project?.name && (
                            <Link
                              to={`/projects/${job.environment.project.id}`}
                              className="text-xs text-muted-foreground hover:text-primary hover:underline truncate"
                            >
                              · {job.environment.project.name}
                            </Link>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {formatJobTimestamp(job.created_at)}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      {job.status === "active" && (
                        <div className="hidden sm:flex items-center gap-2">
                          <Progress
                            value={Math.min(100, Math.max(0, job.progress ?? 0))}
                            className="w-20 h-1.5"
                          />
                          <span className="text-xs text-muted-foreground tabular-nums w-8 text-right">
                            {job.progress ?? 0}%
                          </span>
                        </div>
                      )}

                      {cancelUrl && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="px-2.5 text-xs text-destructive hover:text-destructive hover:bg-destructive/10"
                          disabled={cancelMutation.isPending}
                          onClick={() => cancelMutation.mutate(cancelUrl)}
                        >
                          Cancel
                        </Button>
                      )}

                      <StatusBadge
                        status={job.status}
                        showDot
                        pulse={isLive}
                        className="text-xs"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Managed Environments Direct Access Fleet (Secondary to Triage & Stream) */}
      <EnvironmentsQuickGrid
        environments={envs ?? []}
        isLoading={envsLoading}
        activeEnvironmentIds={activeEnvironmentIds}
      />

      <QuickBackupDialog
        open={quickBackupOpen}
        onOpenChange={setQuickBackupOpen}
        environments={envs ?? []}
      />
    </div>
  );
}

export default DashboardPage;

function ModernStatCard({
  label,
  value,
  href,
  icon,
  subtext,
  indicator,
  valueClassName = "",
  isLoading = false,
}: {
  label: string;
  value?: number | string;
  href?: string;
  icon: React.ReactNode;
  subtext?: string;
  indicator?: "online" | "warning";
  valueClassName?: string;
  isLoading?: boolean;
}) {
  const content = (
    <div className="group relative overflow-hidden rounded-xl border border-border/75 bg-card p-4 shadow-2xs transition-[border-color,box-shadow] duration-150 hover:border-primary/40 hover:shadow-sm">
      <div className="flex items-center justify-between">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted/70 text-foreground transition-colors group-hover:bg-primary/10 group-hover:text-primary">
          {icon}
        </div>
        <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground opacity-55 group-hover:opacity-100 group-hover:text-primary transition-[color,opacity,transform] duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
      </div>

      <div className="mt-3">
        <div className="flex items-baseline gap-2">
          <div
            className={cn(
              "text-2xl font-bold tracking-tight text-foreground tabular-nums",
              valueClassName,
            )}
          >
            {isLoading ? <Skeleton className="h-7 w-12" /> : (value ?? "—")}
          </div>
          {indicator === "online" && (
            <span
              className="h-2 w-2 rounded-full bg-success shrink-0"
              aria-hidden="true"
            />
          )}
        </div>
        <p className="text-xs font-medium text-muted-foreground mt-0.5">
          {label}
        </p>
      </div>

      {subtext && (
        <div className="mt-2.5 pt-2 border-t border-border/50 text-xs text-muted-foreground truncate font-medium">
          {subtext}
        </div>
      )}
    </div>
  );

  if (href) return <Link to={href}>{content}</Link>;
  return content;
}
