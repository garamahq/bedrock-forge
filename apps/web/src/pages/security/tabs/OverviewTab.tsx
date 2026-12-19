import React from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  AlertCircle,
  ArrowRight,
  Bell,
  CheckCircle2,
  Database,
  Globe,
  KeyRound,
  Server,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import type { SecurityFeedsConfigResponse } from "@bedrock-forge/shared";
import { api } from "@/lib/api-client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { OverviewData } from "../types";
import { ScoreRing, SummaryBadges } from "../components";
import { SecurityScoreGauge } from "../components/SecurityScoreGauge";
import { SecurityTrendChart } from "../components/SecurityTrendChart";

interface ChannelSummaryItem {
  id: number;
  name: string;
  type: string;
  active: boolean;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export function OverviewTab({
  data,
  onNavigateTab,
}: {
  data: OverviewData;
  onNavigateTab?: (tab: string, extra?: Record<string, string>) => void;
}) {
  const { totals } = data;
  const urgentCount = totals.critical + totals.high;
  const hardeningCount = totals.medium + totals.low;

  const totalServers = data.servers.length;
  const totalWebsites = data.environments.length;
  const now = Date.now();

  const freshServers = data.servers.filter(
    (s) =>
      s.last_scanned_at &&
      now - new Date(s.last_scanned_at).getTime() <= SEVEN_DAYS_MS,
  ).length;
  const freshWebsites = data.environments.filter(
    (e) =>
      e.last_scanned_at &&
      now - new Date(e.last_scanned_at).getTime() <= SEVEN_DAYS_MS,
  ).length;
  const unscannedOrStaleCount =
    totalServers - freshServers + (totalWebsites - freshWebsites);

  const { data: feedsConfig } = useQuery<SecurityFeedsConfigResponse>({
    queryKey: ["security-feeds-status"],
    queryFn: () =>
      api.get<SecurityFeedsConfigResponse>("/settings/security-feeds"),
    staleTime: 60_000,
  });

  const { data: channels = [] } = useQuery<ChannelSummaryItem[]>({
    queryKey: ["notification-channels"],
    queryFn: () => api.get<ChannelSummaryItem[]>("/notifications/channels"),
    staleTime: 60_000,
  });

  const activeChannels = channels.filter((c) => c.active);
  const telegramCount = activeChannels.filter(
    (c) => c.type === "telegram",
  ).length;

  const topWebsites = [...data.environments]
    .filter((e) => e.last_scanned_at)
    .sort((a, b) => {
      const aUrgent =
        a.findings_summary.critical * 10 +
        a.findings_summary.high * 4 +
        a.findings_summary.medium;
      const bUrgent =
        b.findings_summary.critical * 10 +
        b.findings_summary.high * 4 +
        b.findings_summary.medium;
      if (bUrgent !== aUrgent) return bUrgent - aUrgent;
      return (a.score ?? 100) - (b.score ?? 100);
    })
    .filter(
      (e) =>
        e.findings_summary.critical +
          e.findings_summary.high +
          e.findings_summary.medium >
        0,
    )
    .slice(0, 5);

  const topServers = [...data.servers]
    .filter((s) => s.last_scanned_at)
    .sort((a, b) => {
      const aUrgent =
        a.findings_summary.critical * 10 +
        a.findings_summary.high * 4 +
        a.findings_summary.medium;
      const bUrgent =
        b.findings_summary.critical * 10 +
        b.findings_summary.high * 4 +
        b.findings_summary.medium;
      if (bUrgent !== aUrgent) return bUrgent - aUrgent;
      return (a.score ?? 100) - (b.score ?? 100);
    })
    .filter(
      (s) =>
        s.findings_summary.critical +
          s.findings_summary.high +
          s.findings_summary.medium >
        0,
    )
    .slice(0, 5);

  return (
    <div className="space-y-5">
      {/* 1. Plain-Language Executive Status Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Urgent Threats & Exploitable CVEs */}
        <Card
          className={`border shadow-2xs transition-colors ${
            urgentCount > 0
              ? "border-destructive/40 bg-destructive/[0.03]"
              : "border-success/35 bg-success/[0.03]"
          }`}
        >
          <CardContent className="p-5 flex flex-col justify-between h-full gap-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-muted-foreground">
                  Urgent Threats &amp; CVEs
                </p>
                <div className="flex items-baseline gap-2.5 mt-1.5">
                  <span
                    className={`text-3xl font-bold tracking-tight tabular-nums ${
                      urgentCount > 0 ? "text-destructive" : "text-success"
                    }`}
                  >
                    {urgentCount}
                  </span>
                  {urgentCount > 0 ? (
                    <span className="text-xs text-muted-foreground font-medium">
                      {totals.critical} critical · {totals.high} high
                    </span>
                  ) : (
                    <Badge variant="success" className="text-xs">
                      All Clear
                    </Badge>
                  )}
                </div>
              </div>
              <div
                className={`flex h-9 w-9 items-center justify-center rounded-lg shrink-0 ${
                  urgentCount > 0
                    ? "bg-destructive/10 text-destructive"
                    : "bg-success/15 text-success"
                }`}
              >
                {urgentCount > 0 ? (
                  <AlertCircle className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                )}
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/50">
              <p className="text-xs text-muted-foreground">
                {urgentCount > 0
                  ? "Exploitable CVEs, malware, exposed secrets, or unknown admins."
                  : "No active threats or critical CVEs on scanned targets."}
              </p>
              {urgentCount > 0 && onNavigateTab && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs text-destructive hover:text-destructive shrink-0"
                  onClick={() =>
                    onNavigateTab("findings", { intent: "urgent" })
                  }
                >
                  Review
                  <ArrowRight className="h-3 w-3 ml-1" />
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Preventive Hardening & Hygiene */}
        <Card className="border-border/70 bg-card shadow-2xs">
          <CardContent className="p-5 flex flex-col justify-between h-full gap-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-muted-foreground">
                  Preventive Hardening Tips
                </p>
                <div className="flex items-baseline gap-2.5 mt-1.5">
                  <span className="text-3xl font-bold tracking-tight tabular-nums text-foreground">
                    {hardeningCount}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {totals.medium} medium · {totals.low} low
                  </span>
                </div>
              </div>
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-warning/10 text-warning shrink-0">
                <Wrench className="h-4 w-4" aria-hidden="true" />
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/50">
              <p className="text-xs text-muted-foreground">
                Preventive headers &amp; config improvements — not active
                compromise.
              </p>
              {hardeningCount > 0 && onNavigateTab && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs shrink-0"
                  onClick={() =>
                    onNavigateTab("findings", { intent: "hardening" })
                  }
                >
                  Inspect
                  <ArrowRight className="h-3 w-3 ml-1" />
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Scan Coverage & Freshness */}
        <Card className="border-border/70 bg-card shadow-2xs">
          <CardContent className="p-5 flex flex-col justify-between h-full gap-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-muted-foreground">
                  Audit Coverage (&lt; 7 Days)
                </p>
                <div className="flex items-baseline gap-3 mt-1.5">
                  <span className="text-2xl font-bold tracking-tight tabular-nums">
                    {freshWebsites}/{totalWebsites}{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      sites
                    </span>
                  </span>
                  <span className="text-muted-foreground">·</span>
                  <span className="text-2xl font-bold tracking-tight tabular-nums">
                    {freshServers}/{totalServers}{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      servers
                    </span>
                  </span>
                </div>
              </div>
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-muted/75 text-foreground shrink-0">
                <Activity className="h-4 w-4" aria-hidden="true" />
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/50">
              <p className="text-xs text-muted-foreground">
                {unscannedOrStaleCount > 0
                  ? `${unscannedOrStaleCount} target(s) unscanned or older than 7 days.`
                  : "All registered sites and servers have recent scan data."}
              </p>
              {onNavigateTab && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs shrink-0"
                  onClick={() => onNavigateTab("projects")}
                >
                  Assets
                  <ArrowRight className="h-3 w-3 ml-1" />
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 2. Intelligence Feeds & Telegram Alerting Health Strip */}
      <Card className="border-border/75 bg-muted/20 shadow-2xs">
        <CardContent className="px-4 py-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <div className="flex items-center gap-1.5">
              <Database className="h-3.5 w-3.5 text-success shrink-0" />
              <span className="font-semibold text-foreground">
                WPVulnerability + Composer OSV:
              </span>
              <Badge
                variant={
                  feedsConfig?.wpvulnEnabled !== false ? "success" : "outline"
                }
                className="text-xs px-1.5 py-0"
              >
                {feedsConfig?.wpvulnEnabled !== false
                  ? "Connected · Free"
                  : "Disabled"}
              </Badge>
            </div>

            <div className="flex items-center gap-1.5">
              <KeyRound className="h-3.5 w-3.5 text-primary shrink-0" />
              <span className="font-semibold text-foreground">WPScan Key:</span>
              {feedsConfig?.hasWpscanKey ? (
                <>
                  <Badge
                    variant={
                      feedsConfig.wpscanStatus === "active"
                        ? "success"
                        : feedsConfig.wpscanStatus === "expiring_soon" ||
                            feedsConfig.wpscanStatus === "quota_exhausted"
                          ? "warning"
                          : "destructive"
                    }
                    className="text-xs px-1.5 py-0 capitalize"
                  >
                    {feedsConfig.wpscanStatus.replace("_", " ")}
                  </Badge>
                  {feedsConfig.wpscanRequestsRemaining !== null && (
                    <span className="text-muted-foreground font-mono">
                      {feedsConfig.wpscanRequestsRemaining < 0
                        ? "unlimited"
                        : `${feedsConfig.wpscanRequestsRemaining}${feedsConfig.wpscanRequestsLimit ? `/${feedsConfig.wpscanRequestsLimit}` : ""} today`}
                    </span>
                  )}
                  {feedsConfig.wpscanKeyDaysRemaining !== null && (
                    <span
                      className={
                        feedsConfig.wpscanKeyDaysRemaining <= 7
                          ? "text-warning font-semibold"
                          : "text-muted-foreground"
                      }
                    >
                      ·{" "}
                      {feedsConfig.wpscanKeyDaysRemaining <= 0
                        ? "expired"
                        : `${feedsConfig.wpscanKeyDaysRemaining}d left`}
                    </span>
                  )}
                </>
              ) : (
                <span className="text-muted-foreground">
                  Optional (WPVulnerability active)
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <Bell className="h-3.5 w-3.5 text-primary shrink-0" />
              <span className="font-semibold text-foreground">
                Alert Delivery:
              </span>
              {telegramCount > 0 ? (
                <Badge variant="success" className="text-xs px-1.5 py-0">
                  Telegram Active ({telegramCount})
                </Badge>
              ) : activeChannels.length > 0 ? (
                <Badge variant="secondary" className="text-xs px-1.5 py-0">
                  {activeChannels.length} channel(s) active
                </Badge>
              ) : (
                <Badge variant="warning" className="text-xs px-1.5 py-0">
                  No active channels
                </Badge>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onNavigateTab && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() => onNavigateTab("feeds")}
              >
                {feedsConfig?.wpscanStatus === "expiring_soon" ||
                feedsConfig?.wpscanStatus === "expired"
                  ? "Renew WPScan Key"
                  : "Manage Feeds"}
              </Button>
            )}
            <Button variant="outline" size="sm" className="h-7 text-xs" asChild>
              <Link to="/settings/integrations?subtab=messaging">
                {telegramCount > 0 ? "Alert Channels" : "Connect Telegram"}
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* 3. Global Posture Score + Historical Trend */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-1 overflow-hidden border-border/65 shadow-2xs bg-card">
          <CardContent className="p-6 flex flex-col items-center justify-center min-h-[240px]">
            <SecurityScoreGauge score={totals.global_score ?? 0} size={220} />
            <p className="text-xs text-muted-foreground text-center mt-2">
              {totals.servers_scanned} server(s) &amp;{" "}
              {totals.environments_scanned} website(s) audited
            </p>
          </CardContent>
        </Card>

        <div className="lg:col-span-2">
          <SecurityTrendChart data={data.history} />
        </div>
      </div>

      {/* 4. Websites & Servers Needing Attention */}
      {(topWebsites.length > 0 || topServers.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="border-border/75 bg-card shadow-2xs">
            <CardHeader className="pb-2.5 border-b border-border/50 flex flex-row items-center justify-between">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Globe className="h-4 w-4 text-primary" />
                Websites Needing Attention
              </CardTitle>
              {onNavigateTab && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => onNavigateTab("projects")}
                >
                  View all
                </Button>
              )}
            </CardHeader>
            <CardContent className="p-0">
              {topWebsites.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted-foreground flex flex-col items-center gap-1.5">
                  <CheckCircle2 className="h-6 w-6 text-success opacity-80" />
                  <span>All scanned websites are clear of major risks.</span>
                </div>
              ) : (
                <div className="divide-y divide-border/55">
                  {topWebsites.map((env) => (
                    <Link
                      key={env.id}
                      to={`/projects/${env.project.id}?tab=security&env=${env.id}`}
                      className="flex items-center gap-3.5 px-4 py-3 hover:bg-muted/40 transition-colors"
                    >
                      <ScoreRing score={env.score} />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="font-medium text-sm truncate">
                            {env.project.name}
                          </p>
                          <Badge
                            variant="outline"
                            className="text-xs px-1.5 py-0 capitalize"
                          >
                            {env.type}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground truncate">
                          {env.url}
                        </p>
                      </div>
                      <SummaryBadges summary={env.findings_summary} />
                    </Link>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="border-border/75 bg-card shadow-2xs">
            <CardHeader className="pb-2.5 border-b border-border/50 flex flex-row items-center justify-between">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Server className="h-4 w-4 text-primary" />
                Servers Needing Attention
              </CardTitle>
              {onNavigateTab && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => onNavigateTab("servers")}
                >
                  View all
                </Button>
              )}
            </CardHeader>
            <CardContent className="p-0">
              {topServers.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted-foreground flex flex-col items-center gap-1.5">
                  <CheckCircle2 className="h-6 w-6 text-success opacity-80" />
                  <span>All scanned servers are clear of major risks.</span>
                </div>
              ) : (
                <div className="divide-y divide-border/55">
                  {topServers.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => onNavigateTab?.("servers")}
                      className="w-full text-left flex items-center gap-3.5 px-4 py-3 hover:bg-muted/40 transition-colors"
                    >
                      <ScoreRing score={s.score} />
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-sm truncate">{s.name}</p>
                        <p className="text-xs text-muted-foreground font-mono">
                          {s.ip_address}
                        </p>
                      </div>
                      <SummaryBadges summary={s.findings_summary} />
                    </button>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {data.servers.length === 0 && data.environments.length === 0 && (
        <div className="text-center py-16 text-muted-foreground rounded-xl border border-border/75 bg-card">
          <ShieldAlert className="h-12 w-12 mx-auto mb-3 opacity-30" />
          <p className="font-medium text-foreground">No scans run yet</p>
          <p className="text-sm mt-1">
            Open Websites &amp; Servers to run your first non-intrusive security
            audit.
          </p>
        </div>
      )}
    </div>
  );
}
