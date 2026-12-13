import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  Plus,
  Activity,
  RefreshCw,
  HardDrive,
} from "lucide-react";
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { api } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { ProjectMonogram } from "@/components/ProjectMonogram";
import { PageHeader, ErrorState } from "@/components/crud";
import { ChartTooltip } from "@/components/charts/ChartTooltip";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";
import { useWebSocketEvent } from "@/lib/websocket";
import { toast } from "@/hooks/use-toast";
import { showEnhancedErrorToast } from "@/lib/error-explanation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  QuickBackupDialog,
  DashboardEnvironment,
} from "./dashboard/components/QuickBackupDialog";
import { EnvironmentsQuickGrid } from "./dashboard/components/EnvironmentsQuickGrid";
import { FailedJobsAssistant } from "./dashboard/components/FailedJobsAssistant";
import { DashboardKpiStrip } from "./dashboard/components/DashboardKpiStrip";
import { PriorityTriageCard } from "./dashboard/components/PriorityTriageCard";
import { FleetHealthVisualCard } from "./dashboard/components/FleetHealthVisualCard";
import { FleetCoverageVisualCard } from "./dashboard/components/FleetCoverageVisualCard";
import type {
  AttentionItem,
  DashboardSummary,
  HealthScore,
  JobItem,
  Summary24h,
} from "./dashboard/types";

const DASHBOARD_COLORS = {
  chartPrimary: "hsl(var(--chart-1))",
  info: "hsl(var(--chart-2))",
  success: "hsl(var(--chart-3))",
  warning: "hsl(var(--chart-4))",
  destructive: "hsl(var(--chart-5))",
  mutedForeground: "hsl(var(--muted-foreground))",
  border: "hsl(var(--border))",
};

const ACTIVITY_BAR_COLORS: Record<string, string> = {
  Backups: DASHBOARD_COLORS.success,
  Failed: DASHBOARD_COLORS.destructive,
  Down: DASHBOARD_COLORS.warning,
  Sync: DASHBOARD_COLORS.info,
  Updates: DASHBOARD_COLORS.chartPrimary,
};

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

export function DashboardPage(): React.ReactElement {
  const queryClient = useQueryClient();
  const [quickBackupOpen, setQuickBackupOpen] = useState(false);
  const [activityChartMode, setActivityChartMode] = useState<"24h" | "7d">(
    "24h",
  );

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

  const trendData = (summary24h?.dailyTrend ?? []).map((point) => ({
    label: point.label,
    backupsOk: point.backupsOk,
    automationOps: point.syncOps + point.pluginUpdates,
    incidents: point.backupsFailed + point.downEvents,
  }));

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
              label="Checking fleet…"
            />
          ) : (
            <StatusBadge
              status={hasIssues ? "failed" : "online"}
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

      {/* Compact KPI Fleet Strip with Micro-Meters */}
      <DashboardKpiStrip
        summary={summary}
        environments={envs ?? []}
        isLoading={isLoading}
      />

      {/* Calm Triage Digest Band */}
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

          <PriorityTriageCard
            attentionItems={attentionList}
            attentionError={attentionError}
            onRetryAttention={() => void refetchAttention()}
          />
        </section>
      )}

      {/* Operational Analytics & Fleet Health */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Activity Chart (2 columns) */}
        <Card className="lg:col-span-2 flex flex-col justify-between">
          <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-border/50">
            <div className="space-y-0.5">
              <CardTitle className="flex items-center gap-2 text-base">
                <Activity className="h-4 w-4 text-primary" />
                Operational Activity (Last 24 Hours)
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                {activityChartMode === "24h"
                  ? "Automated and manual operations by queue in the past 24 hours"
                  : "7-day daily trend of backups, sync/updates, and downtime events"}
              </p>
            </div>
            <div
              role="group"
              aria-label="Operational chart range"
              className="inline-flex items-center rounded-lg border border-border/75 bg-muted/40 p-0.5 shrink-0"
            >
              <Button
                type="button"
                size="sm"
                variant={activityChartMode === "24h" ? "secondary" : "ghost"}
                className="h-7 px-2.5 text-xs"
                onClick={() => setActivityChartMode("24h")}
              >
                24h Breakdown
              </Button>
              <Button
                type="button"
                size="sm"
                variant={activityChartMode === "7d" ? "secondary" : "ghost"}
                className="h-7 px-2.5 text-xs"
                onClick={() => setActivityChartMode("7d")}
              >
                7d Trend
              </Button>
            </div>
          </CardHeader>
          <CardContent className="pt-4 space-y-4">
            <div className="h-[230px] w-full">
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
              ) : activityChartMode === "7d" ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={trendData}
                    margin={{ top: 8, right: 12, bottom: 8, left: -8 }}
                  >
                    <defs>
                      <linearGradient id="dashBackupsGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={DASHBOARD_COLORS.success} stopOpacity={0.35} />
                        <stop offset="95%" stopColor={DASHBOARD_COLORS.success} stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="dashAutoGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={DASHBOARD_COLORS.chartPrimary} stopOpacity={0.3} />
                        <stop offset="95%" stopColor={DASHBOARD_COLORS.chartPrimary} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke={DASHBOARD_COLORS.border}
                      opacity={0.65}
                    />
                    <XAxis
                      dataKey="label"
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
                    <Tooltip content={<ChartTooltip />} />
                    <Area
                      type="monotone"
                      dataKey="backupsOk"
                      name="Backups OK"
                      stroke={DASHBOARD_COLORS.success}
                      strokeWidth={2}
                      fill="url(#dashBackupsGrad)"
                      isAnimationActive={!reducedMotion}
                    />
                    <Area
                      type="monotone"
                      dataKey="automationOps"
                      name="Sync & Updates"
                      stroke={DASHBOARD_COLORS.chartPrimary}
                      strokeWidth={2}
                      fill="url(#dashAutoGrad)"
                      isAnimationActive={!reducedMotion}
                    />
                    <Area
                      type="monotone"
                      dataKey="incidents"
                      name="Failures & Down"
                      stroke={DASHBOARD_COLORS.destructive}
                      strokeWidth={2}
                      fillOpacity={0}
                      isAnimationActive={!reducedMotion}
                    />
                  </AreaChart>
                </ResponsiveContainer>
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
                      radius={[6, 6, 0, 0]}
                      isAnimationActive={!reducedMotion}
                    >
                      {activityData.map((entry) => (
                        <Cell
                          key={entry.label}
                          fill={
                            ACTIVITY_BAR_COLORS[entry.label] ??
                            DASHBOARD_COLORS.chartPrimary
                          }
                        />
                      ))}
                    </Bar>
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

        {/* Fleet Health Score + Driver Breakdown (1 column) */}
        <FleetHealthVisualCard
          healthScores={healthScores}
          isLoading={healthScoresLoading}
          isError={healthScoresError}
          onRetry={() => void refetchHealthScores()}
          reducedMotion={reducedMotion}
        />
      </div>

      {/* Fleet Readiness Gauges & Live Operations Stream */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <FleetCoverageVisualCard
          environments={envs ?? []}
          monitorCount={summary?.monitors.total ?? 0}
          runningJobCount={runningJobs.length}
          isLoading={envsLoading}
        />

        {/* Live Operations Stream */}
        <Card className="lg:col-span-2">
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

                return (
                  <div
                    key={job.id}
                    className="flex items-center justify-between gap-4 px-5 py-3 hover:bg-muted/30 transition-colors text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {job.environment?.project?.name && (
                        <ProjectMonogram
                          name={job.environment.project.name}
                          size="sm"
                        />
                      )}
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
      </div>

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
