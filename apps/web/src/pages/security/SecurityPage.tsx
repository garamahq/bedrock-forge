import React, { useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  BellRing,
  Calendar,
  Database,
  FileSearch,
  Flame,
  Globe,
  LayoutDashboard,
  RefreshCw,
  Server,
  Shield,
  ShieldAlert,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ErrorState, PageHeader } from "@/components/crud";
import { SecurityFeedsPanel } from "@/components/security/SecurityFeedsPanel";
import { api } from "@/lib/api-client";
import type { OverviewData } from "./types";
import { OverviewTab } from "./tabs/OverviewTab";
import { ServerSecurityTab } from "./tabs/ServerSecurityTab";
import { ProjectSecurityTab } from "./tabs/ProjectSecurityTab";
import { FindingsTab } from "./tabs/FindingsTab";
import { BaselineDriftTab } from "./tabs/BaselineDriftTab";
import { IncidentsTab } from "./tabs/IncidentsTab";
import { AlertRulesTab } from "./tabs/AlertRulesTab";
import { WatcherTab } from "./tabs/WatcherTab";
import { ServerSchedulesTab, ProjectSchedulesTab } from "./tabs/ScheduleTabs";
import { SecurityScanProgress } from "./components/SecurityScanProgress";

type WorkspaceId = "overview" | "issues" | "assets" | "automation";

type SubTabId =
  | "overview"
  | "findings"
  | "incidents"
  | "projects"
  | "servers"
  | "watcher"
  | "baseline"
  | "alert-rules"
  | "schedules"
  | "feeds";

const TAB_TO_WORKSPACE: Record<SubTabId, WorkspaceId> = {
  overview: "overview",
  findings: "issues",
  incidents: "issues",
  projects: "assets",
  servers: "assets",
  watcher: "assets",
  baseline: "assets",
  "alert-rules": "automation",
  schedules: "automation",
  feeds: "automation",
};

const DEFAULT_SUBTAB_FOR_WORKSPACE: Record<WorkspaceId, SubTabId> = {
  overview: "overview",
  issues: "findings",
  assets: "projects",
  automation: "alert-rules",
};

/**
 * Resolves any current or legacy `?tab=` value (from bookmarks, notification links,
 * search results, or ProblemsPage) to its canonical sub-tab without breaking deep links.
 */
export function resolveSecuritySubTab(rawTab: string | null): SubTabId {
  if (!rawTab) return "overview";
  const normalized = rawTab.trim().toLowerCase();
  if (normalized === "issues") return "findings";
  if (normalized === "assets") return "projects";
  if (normalized === "monitoring" || normalized === "live-defense")
    return "watcher";
  if (normalized === "settings" || normalized === "security-feeds")
    return normalized === "security-feeds" ? "feeds" : "alert-rules";
  if (normalized in TAB_TO_WORKSPACE) {
    return normalized as SubTabId;
  }
  return "overview";
}

function SubNavPills({
  items,
  active,
  onSelect,
}: {
  items: Array<{
    id: SubTabId;
    label: string;
    icon: React.ReactNode;
    description?: string;
  }>;
  active: SubTabId;
  onSelect: (tab: SubTabId) => void;
}) {
  return (
    <div
      className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-border/60 bg-muted/40 p-1"
      role="navigation"
      aria-label="Section view switcher"
    >
      {items.map((item) => {
        const isActive = item.id === active;
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={isActive}
            onClick={() => onSelect(item.id)}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
              isActive
                ? "bg-background text-primary shadow-2xs border border-border/60"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function SecurityPage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeSubTab = resolveSecuritySubTab(searchParams.get("tab"));
  const activeWorkspace = TAB_TO_WORKSPACE[activeSubTab];

  const {
    data: overview,
    isFetching,
    refetch,
  } = useQuery<OverviewData>({
    queryKey: ["security", "overview"],
    queryFn: () => api.get("/security/overview"),
    refetchInterval: 30_000,
  });

  const urgentCount =
    (overview?.totals.critical ?? 0) + (overview?.totals.high ?? 0);

  const handleRefresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["security"] });
    void queryClient.invalidateQueries({ queryKey: ["security-feeds-status"] });
  }, [queryClient]);

  const navigateToSubTab = useCallback(
    (tab: string, extra?: Record<string, string>) => {
      const resolved = resolveSecuritySubTab(tab);
      setSearchParams((previous) => {
        const next = new URLSearchParams(previous);
        next.delete("findingId");
        next.delete("incidentId");
        next.delete("intent");
        if (resolved === "overview") {
          next.delete("tab");
        } else {
          next.set("tab", resolved);
        }
        if (extra) {
          for (const [k, v] of Object.entries(extra)) {
            next.set(k, v);
          }
        }
        return next;
      });
    },
    [setSearchParams],
  );

  const handleWorkspaceChange = useCallback(
    (workspace: string) => {
      const targetSubTab =
        DEFAULT_SUBTAB_FOR_WORKSPACE[workspace as WorkspaceId] ?? "overview";
      navigateToSubTab(targetSubTab);
    },
    [navigateToSubTab],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Security Center"
        icon={<Shield className="h-4 w-4" />}
      >
        <Button
          variant="outline"
          size="sm"
          onClick={handleRefresh}
          disabled={isFetching}
        >
          <RefreshCw
            className={`h-3.5 w-3.5 mr-1.5 ${isFetching ? "animate-spin" : ""}`}
          />
          Refresh
        </Button>
      </PageHeader>

      <SecurityScanProgress />

      <Tabs value={activeWorkspace} onValueChange={handleWorkspaceChange}>
        {/* Mobile selector preserves quick direct jump to any sub-area */}
        <div className="md:hidden">
          <Select value={activeSubTab} onValueChange={(v) => navigateToSubTab(v)}>
            <SelectTrigger className="w-full" aria-label="Security area">
              <SelectValue placeholder="Choose a security area" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectLabel>Overview</SelectLabel>
                <SelectItem value="overview">Overview</SelectItem>
              </SelectGroup>
              <SelectGroup>
                <SelectLabel>Action Queue</SelectLabel>
                <SelectItem value="findings">Findings &amp; CVEs</SelectItem>
                <SelectItem value="incidents">Correlated Incidents</SelectItem>
              </SelectGroup>
              <SelectGroup>
                <SelectLabel>Assets &amp; Watcher</SelectLabel>
                <SelectItem value="projects">Websites / Projects</SelectItem>
                <SelectItem value="servers">Servers</SelectItem>
                <SelectItem value="watcher">Threat Watcher</SelectItem>
                <SelectItem value="baseline">Baseline &amp; Drift</SelectItem>
              </SelectGroup>
              <SelectGroup>
                <SelectLabel>Automation</SelectLabel>
                <SelectItem value="alert-rules">Alert Rules</SelectItem>
                <SelectItem value="schedules">Scan Schedules</SelectItem>
                <SelectItem value="feeds">
                  Vulnerability Feeds &amp; WPScan Key
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        {/* Streamlined 4-Workspace Desktop Bar */}
        <TabsList
          aria-label="Security workspace"
          className="hidden md:flex flex-nowrap h-auto gap-1 w-full justify-start"
        >
          <TabsTrigger value="overview" className="text-xs gap-1.5">
            <LayoutDashboard className="h-3.5 w-3.5" />
            Overview
          </TabsTrigger>
          <TabsTrigger value="issues" className="text-xs gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5" />
            Action Queue
            {urgentCount > 0 && (
              <Badge
                variant="destructive"
                className="ml-0.5 h-5 px-1.5 text-xs leading-none tabular-nums"
              >
                {urgentCount}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="assets" className="text-xs gap-1.5">
            <Globe className="h-3.5 w-3.5" />
            Assets &amp; Watcher
          </TabsTrigger>
          <TabsTrigger value="automation" className="text-xs gap-1.5">
            <BellRing className="h-3.5 w-3.5" />
            Automation
          </TabsTrigger>
        </TabsList>

        <div className="mt-4">
          {/* 1. OVERVIEW */}
          <TabsContent value="overview">
            {overview ? (
              <OverviewTab data={overview} onNavigateTab={navigateToSubTab} />
            ) : isFetching ? (
              <div
                className="flex justify-center py-16"
                role="status"
                aria-label="Loading security overview"
              >
                <RefreshCw className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : (
              <ErrorState
                title="Security overview could not be loaded"
                description="Retry this overview. Issues, incidents, and alert settings remain available from the tabs above."
                onRetry={() => void refetch()}
              />
            )}
          </TabsContent>

          {/* 2. ACTION QUEUE (Findings + Correlated Incidents) */}
          <TabsContent value="issues" className="space-y-4">
            <SubNavPills
              active={activeSubTab === "incidents" ? "incidents" : "findings"}
              onSelect={navigateToSubTab}
              items={[
                {
                  id: "findings",
                  label: "Findings & CVEs",
                  icon: <ShieldAlert className="h-3.5 w-3.5" />,
                },
                {
                  id: "incidents",
                  label: "Correlated Incidents",
                  icon: <Flame className="h-3.5 w-3.5" />,
                },
              ]}
            />
            {activeSubTab === "incidents" ? (
              <IncidentsTab servers={overview?.servers ?? []} />
            ) : (
              <FindingsTab
                servers={overview?.servers ?? []}
                environments={overview?.environments ?? []}
              />
            )}
          </TabsContent>

          {/* 3. ASSETS & WATCHER (Websites, Servers, Threat Watcher, Baseline Drift) */}
          <TabsContent value="assets" className="space-y-4">
            <SubNavPills
              active={
                activeSubTab === "servers" ||
                activeSubTab === "watcher" ||
                activeSubTab === "baseline"
                  ? activeSubTab
                  : "projects"
              }
              onSelect={navigateToSubTab}
              items={[
                {
                  id: "projects",
                  label: `Websites (${overview?.environments.length ?? 0})`,
                  icon: <Globe className="h-3.5 w-3.5" />,
                },
                {
                  id: "servers",
                  label: `Servers (${overview?.servers.length ?? 0})`,
                  icon: <Server className="h-3.5 w-3.5" />,
                },
                {
                  id: "watcher",
                  label: "Threat Watcher",
                  icon: <Activity className="h-3.5 w-3.5" />,
                },
                {
                  id: "baseline",
                  label: "Baseline & Drift",
                  icon: <FileSearch className="h-3.5 w-3.5" />,
                },
              ]}
            />
            {activeSubTab === "servers" ? (
              overview ? (
                <ServerSecurityTab data={overview} />
              ) : (
                <ErrorState
                  title="Server security data is unavailable"
                  onRetry={() => void refetch()}
                />
              )
            ) : activeSubTab === "watcher" ? (
              <WatcherTab servers={overview?.servers ?? []} />
            ) : activeSubTab === "baseline" ? (
              <BaselineDriftTab
                servers={overview?.servers ?? []}
                environments={overview?.environments ?? []}
              />
            ) : overview ? (
              <ProjectSecurityTab data={overview} />
            ) : (
              <ErrorState
                title="Website security data is unavailable"
                onRetry={() => void refetch()}
              />
            )}
          </TabsContent>

          {/* 4. AUTOMATION (Rules, Schedules, Feeds & WPScan Key) */}
          <TabsContent value="automation" className="space-y-4">
            <SubNavPills
              active={
                activeSubTab === "schedules" || activeSubTab === "feeds"
                  ? activeSubTab
                  : "alert-rules"
              }
              onSelect={navigateToSubTab}
              items={[
                {
                  id: "alert-rules",
                  label: "Alert Rules",
                  icon: <BellRing className="h-3.5 w-3.5" />,
                },
                {
                  id: "schedules",
                  label: "Scan Schedules",
                  icon: <Calendar className="h-3.5 w-3.5" />,
                },
                {
                  id: "feeds",
                  label: "Vulnerability Feeds & WPScan Key",
                  icon: <Database className="h-3.5 w-3.5" />,
                },
              ]}
            />
            {activeSubTab === "schedules" ? (
              overview ? (
                <div className="space-y-8">
                  <section className="space-y-3">
                    <h2 className="text-base font-semibold">Server schedules</h2>
                    <ServerSchedulesTab data={overview} />
                  </section>
                  <section className="space-y-3">
                    <h2 className="text-base font-semibold">
                      Website schedules
                    </h2>
                    <ProjectSchedulesTab data={overview} />
                  </section>
                </div>
              ) : (
                <ErrorState
                  title="Security schedule data is unavailable"
                  onRetry={() => void refetch()}
                />
              )
            ) : activeSubTab === "feeds" ? (
              <SecurityFeedsPanel />
            ) : (
              <AlertRulesTab servers={overview?.servers ?? []} />
            )}
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
