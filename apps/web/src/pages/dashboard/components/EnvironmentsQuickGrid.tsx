import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { ProjectMonogram } from "@/components/ProjectMonogram";
import { cn } from "@/lib/utils";
import {
  Globe,
  HardDrive,
  ExternalLink,
  Server,
  CheckCircle2,
  ArrowUpRight,
  RefreshCw,
  Search,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import {
  DashboardEnvironment,
  QuickBackupDialog,
} from "./QuickBackupDialog";

interface EnvironmentsQuickGridProps {
  environments: DashboardEnvironment[];
  isLoading?: boolean;
  activeEnvironmentIds?: number[];
}

type FleetFilter = "all" | "production" | "staging" | "attention" | "running";

const INITIAL_GRID_CAP = 8;

export function EnvironmentsQuickGrid({
  environments,
  isLoading,
  activeEnvironmentIds = [],
}: EnvironmentsQuickGridProps) {
  const [backupEnvId, setBackupEnvId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FleetFilter>("all");
  const [showAll, setShowAll] = useState(false);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (environments ?? []).filter((env) => {
      if (filter === "production" && env.type !== "production") return false;
      if (filter === "staging" && env.type !== "staging") return false;
      if (filter === "attention" && env.google_drive_folder_id) return false;
      if (filter === "running" && !activeEnvironmentIds.includes(env.id)) {
        return false;
      }
      if (!query) return true;
      return (
        env.project.name.toLowerCase().includes(query) ||
        env.url.toLowerCase().includes(query) ||
        env.server.name.toLowerCase().includes(query) ||
        env.type.toLowerCase().includes(query)
      );
    });
  }, [environments, search, filter, activeEnvironmentIds]);

  const missingDriveCount = useMemo(
    () => (environments ?? []).filter((e) => !e.google_drive_folder_id).length,
    [environments],
  );

  if (isLoading) {
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="h-5 w-44 rounded bg-muted animate-pulse" />
          <div className="h-8 w-24 rounded bg-muted animate-pulse" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-36 rounded-xl border border-border/50 bg-card/50 p-4 animate-pulse"
            />
          ))}
        </div>
      </div>
    );
  }

  if (!environments || environments.length === 0) {
    return null;
  }

  const isFiltered = filter !== "all" || search.trim().length > 0;
  const visibleEnvironments =
    showAll || isFiltered ? filtered : filtered.slice(0, INITIAL_GRID_CAP);
  const canToggleCap = !isFiltered && filtered.length > INITIAL_GRID_CAP;

  const filterChips: Array<{ id: FleetFilter; label: string; count?: number }> = [
    { id: "all", label: "All", count: environments.length },
    { id: "production", label: "Production" },
    { id: "staging", label: "Staging" },
    {
      id: "attention",
      label: "Needs Drive",
      count: missingDriveCount > 0 ? missingDriveCount : undefined,
    },
    ...(activeEnvironmentIds.length > 0
      ? [
          {
            id: "running" as const,
            label: "Running",
            count: activeEnvironmentIds.length,
          },
        ]
      : []),
  ];

  const clearFilters = () => {
    setSearch("");
    setFilter("all");
  };

  return (
    <>
      <div className="space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
              <Globe className="h-4 w-4 text-primary" />
              Active Environments
              <span className="text-xs font-normal text-muted-foreground tabular-nums">
                ({filtered.length}
                {isFiltered ? ` of ${environments.length}` : ""})
              </span>
            </h2>
            <p className="text-xs text-muted-foreground">
              Direct access to live sites, backup readiness, and server health
            </p>
          </div>
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="h-8 text-xs self-start sm:self-auto gap-1"
          >
            <Link to="/projects">
              View all projects{" "}
              <ArrowUpRight className="h-3.5 w-3.5 opacity-70" />
            </Link>
          </Button>
        </div>

        {/* Search & Quick Filter Toolbar */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="relative w-full md:max-w-xs">
            <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter environments by project, URL, or server…"
              aria-label="Filter environments"
              className="pl-8 text-xs bg-card/70"
            />
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {filterChips.map((chip) => {
              const active = filter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setFilter(chip.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "border-border/70 bg-card text-muted-foreground hover:text-foreground hover:border-border",
                  )}
                >
                  <span>{chip.label}</span>
                  {chip.count !== undefined && (
                    <span
                      className={cn(
                        "rounded-full px-1.5 py-0.5 text-xs leading-none tabular-nums",
                        active
                          ? "bg-primary/15 text-primary"
                          : "bg-muted text-muted-foreground",
                      )}
                    >
                      {chip.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {visibleEnvironments.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/70 bg-card/40 p-8 text-center space-y-2.5">
            <p className="text-sm font-medium text-foreground">
              No environments match your current filters
            </p>
            <p className="text-xs text-muted-foreground">
              Try clearing your search query or switching environment filters.
            </p>
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              onClick={clearFilters}
            >
              Clear filters
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {visibleEnvironments.map((env) => {
              const isRunning = activeEnvironmentIds.includes(env.id);

              return (
                <div
                  key={env.id}
                  className="group relative flex flex-col justify-between rounded-xl border border-border/75 bg-card p-4 shadow-2xs transition-[border-color,box-shadow] duration-150 hover:border-primary/40 hover:shadow-sm"
                >
                  <div className="space-y-3">
                    {/* Header: Project name & Environment Badge */}
                    <div className="flex items-start justify-between gap-2">
                      <Link
                        to={`/projects/${env.project.id}`}
                        className="font-semibold text-sm text-foreground hover:text-primary transition-colors flex items-center gap-2 truncate group/title"
                      >
                        <ProjectMonogram name={env.project.name} size="sm" />
                        <span className="truncate">{env.project.name}</span>
                      </Link>

                      <StatusBadge
                        status={env.type}
                        className="text-xs capitalize shrink-0"
                      />
                    </div>

                    {/* URL */}
                    <div className="flex items-center gap-1.5 text-xs">
                      <a
                        href={env.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 truncate text-muted-foreground hover:text-foreground transition-colors font-mono text-xs"
                        title={env.url}
                      >
                        <span className="truncate">
                          {env.url.replace(/^https?:\/\//, "")}
                        </span>
                        <ExternalLink className="h-3 w-3 opacity-60 shrink-0" />
                      </a>
                    </div>

                    {/* Meta: Server & Storage */}
                    <div className="space-y-1.5 pt-2 text-xs text-muted-foreground border-t border-border/50">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 truncate font-mono text-xs">
                          <Server className="h-3 w-3 opacity-75 shrink-0" />
                          <span className="truncate">{env.server.name}</span>
                          {env.php_version && (
                            <span className="text-[11px] text-muted-foreground/90 border border-border/60 rounded px-1 py-0 bg-muted/50 shrink-0">
                              PHP {env.php_version}
                            </span>
                          )}
                        </span>

                        {env.google_drive_folder_id ? (
                          <span
                            className="inline-flex items-center gap-1 text-xs text-success font-medium shrink-0"
                            title="Google Drive backup destination verified"
                          >
                            <CheckCircle2 className="h-3 w-3 shrink-0" />
                            <span>Drive Ready</span>
                          </span>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1 text-xs text-muted-foreground font-medium shrink-0"
                            title="Local storage or Google Drive folder not assigned"
                          >
                            <HardDrive className="h-3 w-3 shrink-0" />
                            <span>Local / Unset</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Footer Quick Actions */}
                  <div className="mt-4 pt-2.5 border-t border-border/50 flex items-center gap-2">
                    {isRunning ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-xs flex-1 gap-1.5 border-border/70 bg-muted/50 text-info cursor-not-allowed opacity-90"
                        disabled
                        title="An operation is currently in progress for this environment"
                      >
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        In Progress
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-xs flex-1 gap-1.5 border-border/80 hover:border-primary/50 hover:bg-primary/5 text-foreground"
                        onClick={() => setBackupEnvId(env.id)}
                      >
                        <HardDrive className="h-3.5 w-3.5 text-primary" />
                        Backup
                      </Button>
                    )}
                    <Button
                      asChild
                      size="sm"
                      variant="ghost"
                      className="text-xs flex-1 text-muted-foreground hover:text-foreground"
                    >
                      <Link to={`/projects/${env.project.id}`}>Project</Link>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {canToggleCap && (
          <div className="flex justify-center pt-1">
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs gap-1.5"
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  Show fewer
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  Show all ({filtered.length})
                </>
              )}
            </Button>
          </div>
        )}
      </div>

      {/* Target Backup Dialog */}
      {backupEnvId !== null && (
        <QuickBackupDialog
          open={true}
          onOpenChange={(open) => !open && setBackupEnvId(null)}
          environments={environments}
          initialEnvId={backupEnvId}
        />
      )}
    </>
  );
}
