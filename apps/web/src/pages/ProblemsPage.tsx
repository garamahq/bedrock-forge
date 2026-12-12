import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  AlertCircle,
  Info,
  ExternalLink,
  Search,
  ShieldAlert,
  X,
} from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "@/lib/api-client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/skeleton";
import { Pagination, ErrorState, PageHeader } from "@/components/crud";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAuthStore } from "@/store/auth.store";
import { attentionHref } from "@/lib/attention-href";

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

interface SecurityFindingRecord {
  id: number;
  severity: string;
  status: string;
  title: string;
  description: string;
  category: string;
  resource?: string | null;
  incident_id?: number | null;
  server?: { id: number; name: string } | null;
  environment?: {
    id: number;
    type: string;
    url: string;
    project?: { id: number; name: string } | null;
  } | null;
}

interface SecurityIncidentRecord {
  id: number;
  severity: string;
  status: string;
  title: string;
  summary: string | null;
  detected_at: string;
  server?: { id: number; name: string } | null;
}

interface WorkQueueItem extends AttentionItem {
  source: "Operations" | "Security findings" | "Security incidents";
  status?: string;
  href: string;
  targetName?: string;
}

const SEVERITY_ORDER = { critical: 0, warning: 1, info: 2 } as const;

function queueSeverity(severity: string): AttentionItem["severity"] {
  if (severity === "critical") return "critical";
  if (severity === "high" || severity === "medium") return "warning";
  return "info";
}

const SEVERITY_CONFIG = {
  critical: {
    icon: AlertCircle,
    label: "Critical",
    badgeVariant: "destructive" as const,
    rowClass: "border-l-4 border-l-destructive",
    iconClass: "text-destructive",
  },
  warning: {
    icon: AlertTriangle,
    label: "Warning",
    badgeVariant: "warning" as const,
    rowClass: "border-l-4 border-l-warning",
    iconClass: "text-warning",
  },
  info: {
    icon: Info,
    label: "Info",
    badgeVariant: "secondary" as const,
    rowClass: "border-l-4 border-l-muted-foreground",
    iconClass: "text-muted-foreground",
  },
};

export function ProblemsPage() {
  const [page, setPage] = useState(1);
  const [severityFilter, setSeverityFilter] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const PAGE_SIZE = 20;
  const roles = useAuthStore((state) => state.user?.roles ?? []);
  const canViewSecurity = roles.includes("admin") || roles.includes("manager");
  const attentionQuery = useQuery<AttentionItem[]>({
    queryKey: ["attention"],
    queryFn: () => api.get("/dashboard/attention"),
    staleTime: 30_000,
  });

  const findingsQuery = useQuery<{
    data: SecurityFindingRecord[];
    total: number;
  }>({
    queryKey: ["work-queue", "security-findings"],
    queryFn: () => api.get("/security/findings?limit=100"),
    enabled: canViewSecurity,
    staleTime: 30_000,
  });

  const incidentsQuery = useQuery<{
    items: SecurityIncidentRecord[];
    truncated: boolean;
  }>({
    queryKey: ["work-queue", "security-incidents"],
    queryFn: async () => {
      const statuses = ["open", "investigating", "contained"];
      const results = await Promise.all(
        statuses.map((status) =>
          api.get<{ data: SecurityIncidentRecord[]; total: number }>(
            `/security/incidents?status=${status}&limit=100`,
          ),
        ),
      );
      return {
        items: results.flatMap((result) => result.data),
        truncated: results.some((result) => result.total > result.data.length),
      };
    },
    enabled: canViewSecurity,
    staleTime: 30_000,
  });

  const operations: WorkQueueItem[] = (attentionQuery.data ?? []).map(
    (item) => ({
      ...item,
      source: "Operations",
      href: attentionHref(item, "/dashboard"),
    }),
  );
  const findingItems: WorkQueueItem[] = (findingsQuery.data?.data ?? [])
    .filter(
      (finding) =>
        !finding.incident_id &&
        (!finding.status ||
          ["new", "investigating", "acknowledged"].includes(finding.status)),
    )
    .map((finding) => {
      const project = finding.environment?.project;
      const environment = finding.environment;
      const target = project
        ? `${project.name} · ${environment?.type ?? "environment"}`
        : (finding.server?.name ?? "Security finding");
      return {
        id: `security-finding-${finding.id}`,
        severity: queueSeverity(finding.severity),
        type: `security_${finding.category}`,
        title: finding.title,
        description: [finding.description, finding.resource, target]
          .filter(Boolean)
          .join(" · "),
        projectId: project?.id,
        projectName: project?.name,
        environmentId: environment?.id,
        action: "review-security-finding",
        actionPayload: { findingId: finding.id },
        source: "Security findings",
        status: finding.status,
        targetName: project ? undefined : finding.server?.name,
        href: `/security?tab=findings&findingId=${finding.id}`,
      };
    });
  const incidentItems: WorkQueueItem[] = (incidentsQuery.data?.items ?? []).map(
    (incident) => ({
      id: `security-incident-${incident.id}`,
      severity: queueSeverity(incident.severity),
      type: "security_incident",
      title: incident.title,
      description: incident.summary ?? "Security incident needs review.",
      projectId: undefined,
      action: "review-security-incident",
      actionPayload: { incidentId: incident.id },
      source: "Security incidents",
      status: incident.status,
      targetName: incident.server?.name,
      href: `/security?tab=incidents&incidentId=${incident.id}`,
    }),
  );

  const items = [...operations, ...findingItems, ...incidentItems];
  const isLoading =
    attentionQuery.isLoading ||
    (canViewSecurity && (findingsQuery.isLoading || incidentsQuery.isLoading));
  const isError = attentionQuery.isError;
  const securityError =
    canViewSecurity && (findingsQuery.isError || incidentsQuery.isError);
  const securityQueueTruncated =
    (findingsQuery.data?.total ?? 0) > (findingsQuery.data?.data.length ?? 0) ||
    incidentsQuery.data?.truncated === true;

  const query = searchQuery.trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (severityFilter && item.severity !== severityFilter) return false;
    if (sourceFilter !== "all" && item.source !== sourceFilter) return false;
    if (!query) return true;
    return [
      item.title,
      item.description,
      item.projectName,
      item.targetName,
      item.type,
      item.status,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(query);
  });

  const sorted = [...filtered].sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity],
  );

  const totalPages = Math.ceil(sorted.length / PAGE_SIZE);
  const paged = sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const counts = {
    critical: items.filter((i) => i.severity === "critical").length,
    warning: items.filter((i) => i.severity === "warning").length,
    info: items.filter((i) => i.severity === "info").length,
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Work Queue"
        description="Open operational issues and security findings, linked directly to their source records."
        icon={<ShieldAlert className="h-4 w-4" />}
      />

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            type="search"
            value={searchQuery}
            onChange={(event) => {
              setSearchQuery(event.target.value);
              setPage(1);
            }}
            placeholder="Search issues, sites, resources…"
            className="pl-9 pr-8"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setPage(1);
              }}
              aria-label="Clear work queue search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
        <Select
          value={sourceFilter}
          onValueChange={(value) => {
            setSourceFilter(value);
            setPage(1);
          }}
        >
          <SelectTrigger className="sm:w-52">
            <SelectValue placeholder="All sources" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All sources</SelectItem>
            <SelectItem value="Operations">Operations</SelectItem>
            {canViewSecurity && (
              <>
                <SelectItem value="Security findings">
                  Security findings
                </SelectItem>
                <SelectItem value="Security incidents">
                  Security incidents
                </SelectItem>
              </>
            )}
          </SelectContent>
        </Select>
      </div>

      {securityError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-warning/35 bg-warning/10 p-3 text-sm">
          <p className="text-muted-foreground">
            Security findings or incidents could not be loaded. Operational
            issues are still available.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void findingsQuery.refetch();
              void incidentsQuery.refetch();
            }}
          >
            Retry
          </Button>
        </div>
      )}
      {securityQueueTruncated && (
        <p className="text-xs text-muted-foreground">
          The queue shows up to 100 findings and incidents per status. Open
          Security to review the full lists.
        </p>
      )}

      {/* Summary badges and filters */}
      {!isLoading && !isError && items.length > 0 && (
        <div className="flex items-center gap-4 flex-wrap">
          <div
            className="inline-flex flex-wrap gap-1 bg-muted/70 border border-border/70 p-1 rounded-xl"
            role="group"
            aria-label="Filter by severity"
          >
            {(
              [
                { value: null, label: "All" },
                { value: "critical" as const, label: "Critical" },
                { value: "warning" as const, label: "Warning" },
                { value: "info" as const, label: "Info" },
              ] as const
            ).map((opt) => {
              const active = severityFilter === opt.value;
              return (
                <Button
                  key={opt.label}
                  variant={active ? "outline" : "ghost"}
                  size="sm"
                  className={
                    active
                      ? "bg-card text-foreground shadow-2xs border-border/80 hover:bg-card"
                      : "text-muted-foreground hover:text-foreground"
                  }
                  onClick={() => {
                    setSeverityFilter(opt.value);
                    setPage(1);
                  }}
                >
                  {opt.label}
                </Button>
              );
            })}
          </div>

          <div className="flex gap-2.5 flex-wrap">
            {counts.critical > 0 && (
              <Badge variant="destructive">{counts.critical} critical</Badge>
            )}
            {counts.warning > 0 && (
              <Badge variant="warning">
                {counts.warning} warning{counts.warning !== 1 ? "s" : ""}
              </Badge>
            )}
            {counts.info > 0 && (
              <Badge variant="secondary">{counts.info} info</Badge>
            )}
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-16 rounded-xl" />
          ))}
        </div>
      ) : isError ? (
        <ErrorState
          title="Problems could not be loaded"
          description="The attention feed is unavailable. Retry to check current status."
          onRetry={() => void attentionQuery.refetch()}
        />
      ) : sorted.length === 0 ? (
        <EmptyState
          icon={AlertTriangle}
          title="No queue items match"
          description="Try another search or clear the selected filters."
        />
      ) : (
        <>
          <div className="border border-border/75 rounded-xl divide-y divide-border/50 overflow-hidden shadow-2xs bg-card">
            {paged.map((item) => {
              const cfg = SEVERITY_CONFIG[item.severity];
              const SeverityIcon = cfg.icon;
              return (
                <div
                  key={item.id}
                  className={`flex flex-col sm:flex-row sm:items-start justify-between gap-3 px-4 py-3.5 bg-card hover:bg-muted/30 transition-colors ${cfg.rowClass}`}
                >
                  <div className="flex items-start gap-3 flex-1 min-w-0">
                    <SeverityIcon
                      className={`h-4 w-4 shrink-0 mt-0.5 ${cfg.iconClass}`}
                      aria-hidden="true"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-sm text-foreground">
                          {item.title}
                        </span>
                        <Badge variant={cfg.badgeVariant} className="text-xs capitalize">
                          {item.type
                            .replace(/^(security_|backup_|monitor_)/, "")
                            .replace(/_/g, " ")}
                        </Badge>
                        <Badge variant="outline" className="text-xs">
                          {item.source}
                        </Badge>
                        {item.status && (
                          <Badge
                            variant="secondary"
                            className="text-xs capitalize"
                          >
                            {item.status.replace(/_/g, " ")}
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1 line-clamp-2">
                        {item.description}
                      </p>
                      {(item.projectName || item.targetName) && (
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-xs text-muted-foreground">
                          {item.projectName && (
                            <span>
                              Project:{" "}
                              {item.projectId ? (
                                <Link
                                  to={`/projects/${item.projectId}`}
                                  className="text-primary hover:underline inline-flex items-center gap-0.5"
                                >
                                  {item.projectName}
                                  <ExternalLink className="h-3 w-3" />
                                </Link>
                              ) : (
                                item.projectName
                              )}
                            </span>
                          )}
                          {item.targetName && (
                            <span>Target: {item.targetName}</span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    <Badge
                      variant={cfg.badgeVariant}
                      className="text-xs capitalize"
                    >
                      {cfg.label}
                    </Badge>
                    <Button asChild variant="outline" size="sm">
                      <Link to={item.href}>
                        <ShieldAlert className="h-3.5 w-3.5 mr-1.5" />
                        Review
                      </Link>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
          <Pagination
            page={page}
            totalPages={totalPages}
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
}
