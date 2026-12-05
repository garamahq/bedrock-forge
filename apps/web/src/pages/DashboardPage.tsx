import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import {
  Server,
  FolderKanban,
  Plus,
  Activity,
  Globe,
  CheckCircle2,
  RefreshCw,
  AlertTriangle,
  Zap,
  ArrowUpRight,
  HardDrive,
  ShieldCheck,
  Check,
  Clock,
  Sparkles,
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
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { useWebSocketEvent } from "@/lib/websocket";
import { toast } from "@/hooks/use-toast";
import { showEnhancedErrorToast } from "@/lib/error-explanation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorState } from "@/components/crud";
import {
  QuickBackupDialog,
  DashboardEnvironment,
} from "./dashboard/components/QuickBackupDialog";
import { EnvironmentsQuickGrid } from "./dashboard/components/EnvironmentsQuickGrid";
import { FailedJobsAssistant } from "./dashboard/components/FailedJobsAssistant";

const DASHBOARD_COLORS = {
  info: "hsl(var(--info))",
  success: "hsl(var(--success))",
  warning: "hsl(var(--warning))",
  destructive: "hsl(var(--destructive))",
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

export function DashboardPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [quickBackupOpen, setQuickBackupOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"activity" | "attention">("activity");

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
    isLoading: attentionLoading,
    isError: attentionError,
    refetch: refetchAttention,
  } = useQuery<AttentionItem[]>({
    queryKey: ["dashboard-attention"],
    queryFn: () => api.get("/dashboard/attention"),
    refetchInterval: 60_000,
  });

  const {
    data: healthScores,
    isError: healthScoresError,
    refetch: refetchHealthScores,
  } = useQuery<HealthScore[]>({
    queryKey: ["dashboard-health-scores"],
    queryFn: () => api.get("/dashboard/health-scores"),
    refetchInterval: 120_000,
  });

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

  const runningJobs = summary?.runningJobs || [];
  const failedJobs24h = summary?.failedJobs24h || [];

  const activityData = [
    { label: "Backups OK", count: summary24h?.backupsSucceeded ?? 0 },
    { label: "Backups Fail", count: summary24h?.backupsFailed ?? 0 },
    { label: "Down Events", count: summary24h?.monitorDownEvents ?? 0 },
    { label: "Sync Ops", count: summary24h?.syncOperations ?? 0 },
    { label: "Plugin Upd", count: summary24h?.pluginUpdates ?? 0 },
  ];

  const avgUptime = summary?.monitors.avgUptime;

  const healthData = healthScores
    ? [
        {
          name: "Healthy",
          value: healthScores.filter((h) => h.score >= 80).length,
        },
        {
          name: "Warning",
          value: healthScores.filter((h) => h.score >= 50 && h.score < 80).length,
        },
        {
          name: "Critical",
          value: healthScores.filter((h) => h.score < 50).length,
        },
      ]
    : [];

  const hasIssues = failedJobs24h.length > 0 || (attentionItems && attentionItems.length > 0);

  const activeEnvironmentIds = (summary?.runningJobs || [])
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
    <div className="space-y-6 max-w-7xl mx-auto pb-10">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border/40 pb-5">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              Dashboard
            </h1>
            {hasIssues ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border border-rose-500/30 bg-rose-500/10 text-rose-500 dark:text-rose-400">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse" />
                Action Required
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                All Systems Operational
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Real-time fleet overview of servers, WordPress sites, and automated jobs.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Button
            size="sm"
            variant="outline"
            className="h-9 gap-1.5 border-border/60 hover:bg-accent text-foreground shadow-xs text-xs font-medium"
            onClick={() => setQuickBackupOpen(true)}
          >
            <HardDrive className="h-3.5 w-3.5 text-primary" />
            Quick Backup
          </Button>
          <Button
            size="sm"
            className="h-9 gap-1.5 bg-primary hover:bg-primary/90 text-primary-foreground shadow-sm text-xs font-medium"
            onClick={() => navigate("/projects")}
          >
            <Plus className="h-3.5 w-3.5" />
            New Project
          </Button>
        </div>
      </div>

      {/* Modern Balanced Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <ModernStatCard
          label="Active Projects"
          value={summary?.projects.total}
          isLoading={isLoading}
          href="/projects"
          icon={<FolderKanban className="h-4 w-4 text-blue-500" />}
          iconBg="bg-blue-500/10 dark:bg-blue-500/15"
          subtext="Production & staging apps"
        />
        <ModernStatCard
          label="Managed Servers"
          value={summary?.servers.total}
          isLoading={isLoading}
          href="/servers"
          icon={<Server className="h-4 w-4 text-emerald-500" />}
          iconBg="bg-emerald-500/10 dark:bg-emerald-500/15"
          subtext="Connected targets healthy"
          indicator="online"
        />
        <ModernStatCard
          label="Monitor Uptime"
          value={
            avgUptime !== null && avgUptime !== undefined
              ? `${avgUptime}%`
              : "100%"
          }
          isLoading={isLoading}
          href="/monitors"
          icon={<Activity className="h-4 w-4 text-teal-500" />}
          iconBg="bg-teal-500/10 dark:bg-teal-500/15"
          subtext="Average across checks"
          valueClassName={
            avgUptime !== null && avgUptime !== undefined && avgUptime < 99
              ? "text-amber-500"
              : "text-emerald-500"
          }
        />
        <ModernStatCard
          label="Domains Expiring"
          value={summary?.domains.expiringSoon ?? 0}
          isLoading={isLoading}
          href="/domains"
          icon={<Globe className="h-4 w-4 text-indigo-500" />}
          iconBg="bg-indigo-500/10 dark:bg-indigo-500/15"
          subtext={
            summary?.domains.expiringSoon
              ? "Action needed in 30 days"
              : "No renewals needed in 30d"
          }
          valueClassName={summary?.domains.expiringSoon ? "text-amber-500" : ""}
        />
      </div>

      {/* Calm, Dismissible Action Alert (Only shows if there are failed jobs) */}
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

      {/* Managed Environments Direct Access Fleet */}
      <EnvironmentsQuickGrid
        environments={envs ?? []}
        isLoading={envsLoading}
        activeEnvironmentIds={activeEnvironmentIds}
      />

      {/* Operational Analytics & Activity Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Activity Chart (2 columns) */}
        <Card className="lg:col-span-2 border-border/60 bg-card/60 shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-3 border-b border-border/30">
            <div className="space-y-0.5">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Activity className="h-4 w-4 text-primary" />
                Operational Activity (Last 24 Hours)
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                Distribution of automated and manual jobs across queues
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-blue-500" />
                Operations
              </span>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            <div className="h-[220px] w-full">
              {activityLoading ? (
                <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                  Loading activity telemetry…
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
                    margin={{ top: 8, right: 12, bottom: 8, left: -20 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke={DASHBOARD_COLORS.border}
                      opacity={0.4}
                    />
                    <XAxis
                      dataKey="label"
                      axisLine={false}
                      tickLine={false}
                      tick={{
                        fontSize: 11,
                        fill: DASHBOARD_COLORS.mutedForeground,
                      }}
                    />
                    <YAxis
                      allowDecimals={false}
                      axisLine={false}
                      tickLine={false}
                      tick={{
                        fontSize: 11,
                        fill: DASHBOARD_COLORS.mutedForeground,
                      }}
                    />
                    <Tooltip
                      contentStyle={{
                        borderRadius: "8px",
                        border: `1px solid ${DASHBOARD_COLORS.border}`,
                        backgroundColor: DASHBOARD_COLORS.card,
                        color: DASHBOARD_COLORS.cardForeground,
                        fontSize: "12px",
                      }}
                    />
                    <Bar
                      dataKey="count"
                      name="Executions"
                      fill="hsl(var(--primary))"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>

            {/* Quick summary badges */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-4 border-t border-border/30 text-center">
              <div className="rounded-lg bg-muted/40 p-2">
                <span className="block text-xs text-muted-foreground">Backups OK</span>
                <span className="text-sm font-semibold text-emerald-500">
                  {summary24h?.backupsSucceeded ?? 0}
                </span>
              </div>
              <div className="rounded-lg bg-muted/40 p-2">
                <span className="block text-xs text-muted-foreground">Sync Ops</span>
                <span className="text-sm font-semibold text-blue-500">
                  {summary24h?.syncOperations ?? 0}
                </span>
              </div>
              <div className="rounded-lg bg-muted/40 p-2">
                <span className="block text-xs text-muted-foreground">Plugin Updates</span>
                <span className="text-sm font-semibold text-purple-500">
                  {summary24h?.pluginUpdates ?? 0}
                </span>
              </div>
              <div className="rounded-lg bg-muted/40 p-2">
                <span className="block text-xs text-muted-foreground">Down Incidents</span>
                <span className="text-sm font-semibold text-foreground">
                  {summary24h?.monitorDownEvents ?? 0}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Environment Health & Fleet Status (1 column) */}
        <Card className="border-border/60 bg-card/60 shadow-xs flex flex-col justify-between">
          <CardHeader className="pb-3 border-b border-border/30">
            <CardTitle className="text-sm font-semibold flex items-center justify-between">
              <span className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-500" />
                Fleet Health Score
              </span>
              <span className="text-xs font-normal text-muted-foreground">
                {healthScores?.length || envs?.length || 0} sites
              </span>
            </CardTitle>
          </CardHeader>

          <CardContent className="pt-4 flex-1 flex flex-col justify-center">
            {healthScoresError ? (
              <ErrorState
                title="Health scores unavailable"
                onRetry={() => void refetchHealthScores()}
                className="py-6"
              />
            ) : (
              <div className="space-y-4">
                <div className="relative flex justify-center py-2">
                  <div className="h-[140px] w-[140px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={
                            healthData.length > 0
                              ? healthData
                              : [{ name: "Healthy", value: 1 }]
                          }
                          cx="50%"
                          cy="50%"
                          innerRadius={46}
                          outerRadius={62}
                          paddingAngle={4}
                          dataKey="value"
                        >
                          {healthData.length > 0 ? (
                            healthData.map((_, index) => (
                              <Cell
                                key={`cell-${index}`}
                                fill={HEALTH_COLORS[index % HEALTH_COLORS.length]}
                              />
                            ))
                          ) : (
                            <Cell fill="hsl(var(--success))" />
                          )}
                        </Pie>
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                      <span className="text-xl font-bold text-foreground">
                        {healthScores?.length || envs?.length || 0}
                      </span>
                      <span className="text-[10px] text-muted-foreground uppercase font-medium">
                        Sites
                      </span>
                    </div>
                  </div>
                </div>

                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between p-2 rounded-lg bg-muted/30">
                    <span className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-emerald-500" />
                      <span>Fully Healthy (Score 80+)</span>
                    </span>
                    <span className="font-semibold text-foreground">
                      {healthData.find((d) => d.name === "Healthy")?.value || envs?.length || 0}
                    </span>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-muted/30">
                    <span className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-amber-500" />
                      <span>Needs Review</span>
                    </span>
                    <span className="font-semibold text-foreground">
                      {healthData.find((d) => d.name === "Warning")?.value || 0}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Bottom Section: Priority Attention & Recent Operations */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Priority Attention */}
        <Card className="border-border/60 bg-card/60 shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-3 border-b border-border/30">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              Priority Attention
            </CardTitle>
            <Button asChild variant="ghost" size="sm" className="h-7 text-xs">
              <Link to="/problems">Work queue</Link>
            </Button>
          </CardHeader>
          <CardContent className="pt-3 space-y-2.5">
            {attentionLoading ? (
              <p className="text-xs text-muted-foreground text-center py-6">
                Scanning attention queue…
              </p>
            ) : attentionItems && attentionItems.length > 0 ? (
              attentionItems.slice(0, 4).map((item) => (
                <div
                  key={item.id}
                  className="flex items-start justify-between gap-3 p-3 rounded-lg border border-border/40 bg-card/40 hover:bg-card transition-colors text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-medium text-foreground truncate">{item.title}</p>
                    <p className="text-[11px] text-muted-foreground line-clamp-1">
                      {item.description}
                    </p>
                  </div>
                  <Link to={item.projectId ? `/projects/${item.projectId}` : "#"}>
                    <Button variant="ghost" size="sm" className="h-7 w-7 p-0 shrink-0">
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </Button>
                  </Link>
                </div>
              ))
            ) : (
              <div className="text-center py-8 text-muted-foreground">
                <CheckCircle2 className="h-7 w-7 mx-auto mb-2 text-emerald-500/60" />
                <p className="text-xs">No pending attention items across projects.</p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Live Operations Stream */}
        <Card className="border-border/60 bg-card/60 shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-3 border-b border-border/30">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <RefreshCw className={`h-4 w-4 text-primary ${runningJobs.length > 0 ? "animate-spin" : ""}`} />
              Recent Operations Stream
            </CardTitle>
            <Button asChild variant="ghost" size="sm" className="h-7 text-xs">
              <Link to="/activity">Full log</Link>
            </Button>
          </CardHeader>
          <CardContent className="pt-2 px-0">
            {(summary?.recentJobs || []).length === 0 ? (
              <div className="text-center py-8 text-muted-foreground text-xs">
                No recent operations recorded.
              </div>
            ) : (
              <div className="divide-y divide-border/30">
                {(summary?.recentJobs || []).slice(0, 4).map((job) => (
                  <div
                    key={job.id}
                    className="flex items-center justify-between px-5 py-2.5 hover:bg-muted/30 transition-colors text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`h-2 w-2 rounded-full shrink-0 ${
                          job.status === "completed"
                            ? "bg-emerald-500"
                            : job.status === "failed"
                              ? "bg-rose-500"
                              : "bg-blue-500 animate-pulse"
                        }`}
                      />
                      <div className="min-w-0">
                        <p className="font-medium text-foreground truncate capitalize">
                          {job.job_type?.replace(":", " ") || job.queue_name}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          {new Date(job.created_at).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {(() => {
                        const cancelUrl = getCancelEndpoint(job);
                        return cancelUrl ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 px-2 text-[10px] text-rose-600 hover:text-rose-700 hover:bg-rose-500/10"
                            disabled={cancelMutation.isPending}
                            onClick={() => cancelMutation.mutate(cancelUrl)}
                          >
                            Cancel
                          </Button>
                        ) : null;
                      })()}
                      <Badge
                        variant="outline"
                        className="text-[10px] font-medium uppercase px-1.5 py-0"
                      >
                        {job.status}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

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
  iconBg,
  subtext,
  indicator,
  valueClassName = "",
  isLoading = false,
}: {
  label: string;
  value?: number | string;
  href?: string;
  icon: React.ReactNode;
  iconBg: string;
  subtext?: string;
  indicator?: "online" | "warning";
  valueClassName?: string;
  isLoading?: boolean;
}) {
  const content = (
    <div className="group relative overflow-hidden rounded-xl border border-border/60 bg-card/70 p-4 transition-all duration-200 hover:border-primary/40 hover:bg-card hover:shadow-md">
      <div className="flex items-center justify-between">
        <div
          className={`flex h-8 w-8 items-center justify-center rounded-lg ${iconBg} transition-transform group-hover:scale-105`}
        >
          {icon}
        </div>
        <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground/40 opacity-0 group-hover:opacity-100 group-hover:text-primary transition-all duration-150 transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
      </div>

      <div className="mt-3">
        <div className="flex items-baseline gap-2">
          <p
            className={`text-2xl font-bold tracking-tight text-foreground tabular-nums ${valueClassName}`}
          >
            {isLoading ? <Skeleton className="h-7 w-12" /> : (value ?? "—")}
          </p>
          {indicator === "online" && (
            <span className="flex h-2 w-2 relative">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
            </span>
          )}
        </div>
        <p className="text-xs font-medium text-muted-foreground mt-0.5">
          {label}
        </p>
      </div>

      {subtext && (
        <div className="mt-2.5 pt-2 border-t border-border/30 text-[11px] text-muted-foreground/75 truncate font-medium">
          {subtext}
        </div>
      )}
    </div>
  );

  if (href) return <Link to={href}>{content}</Link>;
  return content;
}
