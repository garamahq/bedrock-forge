import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  AlertCircle,
  Ban,
  CheckCircle2,
  Info,
  ExternalLink,
  Layers,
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
import { StatusBadge } from "@/components/ui/status-badge";
import { Pagination, ErrorState, PageHeader } from "@/components/crud";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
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
    statusKey: "critical",
    iconBoxClass: "bg-destructive/10 text-destructive",
  },
  warning: {
    icon: AlertTriangle,
    label: "Warning",
    statusKey: "warning",
    iconBoxClass: "bg-warning/10 text-warning",
  },
  info: {
    icon: Info,
    label: "Info",
    statusKey: "info",
    iconBoxClass: "bg-muted text-muted-foreground",
  },
};

export function ProblemsPage() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [severityFilter, setSeverityFilter] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [dismissingId, setDismissingId] = useState<string | null>(null);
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

  const dismissMutation = useMutation<void, Error, WorkQueueItem>({
    mutationFn: async (item) => {
      if (item.action === "review-security-finding") {
        const findingId = item.actionPayload.findingId;
        await api.post(`/security/findings/${findingId}/transition`, {
          status: "false_positive",
          note: "Marked as false positive from Work Queue",
        });
        return;
      }
      if (item.action === "review-security-incident") {
        const incidentId = item.actionPayload.incidentId;
        await api.patch(`/security/incidents/${incidentId}/status`, {
          status: "false_positive",
        });
      }
    },
    onMutate: (item) => {
      setDismissingId(item.id);
    },
    onSettled: () => {
      setDismissingId(null);
    },
    onSuccess: (_data, item) => {
      toast({
        title: "Marked as false positive",
        description: item.title,
      });
      void queryClient.invalidateQueries({ queryKey: ["work-queue"] });
      void queryClient.invalidateQueries({ queryKey: ["security"] });
      void queryClient.invalidateQueries({ queryKey: ["attention"] });
    },
    onError: (err) => {
      toast({
        title: "Failed to dismiss item",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const totalPages = Math.ceil(sorted.length / PAGE_SIZE);
  const paged = sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const counts = {
    all: items.length,
    critical: items.filter((i) => i.severity === "critical").length,
    warning: items.filter((i) => i.severity === "warning").length,
    info: items.filter((i) => i.severity === "info").length,
  };

  const rangeStart = sorted.length === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(page * PAGE_SIZE, sorted.length);
  const hasActiveFilters =
    severityFilter !== null ||
    sourceFilter !== "all" ||
    searchQuery.trim().length > 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Work Queue"
        description="Open operational issues and security findings, linked directly to their source records."
        icon={<ShieldAlert className="h-4 w-4" />}
      />

      {/* Summary KPI & Quick Severity Filter Strip */}
      {!isLoading && !isError && (
        <div
          className="grid grid-cols-2 lg:grid-cols-4 gap-3.5"
          role="group"
          aria-label="Filter by severity"
        >
          {(
            [
              {
                value: null,
                label: "All Open",
                count: counts.all,
                subtext: `${operations.length} ops · ${findingItems.length + incidentItems.length} security`,
                icon: Layers,
                iconBox: "bg-muted/80 text-foreground",
                valueColor: "text-foreground",
              },
              {
                value: "critical" as const,
                label: "Critical",
                count: counts.critical,
                subtext: "Immediate triage",
                icon: AlertCircle,
                iconBox: "bg-destructive/10 text-destructive",
                valueColor:
                  counts.critical > 0 ? "text-destructive" : "text-foreground",
              },
              {
                value: "warning" as const,
                label: "Warnings",
                count: counts.warning,
                subtext: "Overdue or medium/high",
                icon: AlertTriangle,
                iconBox: "bg-warning/10 text-warning",
                valueColor:
                  counts.warning > 0 ? "text-warning" : "text-foreground",
              },
              {
                value: "info" as const,
                label: "Info & Hygiene",
                count: counts.info,
                subtext: "Schedules & posture",
                icon: Info,
                iconBox: "bg-muted text-muted-foreground",
                valueColor: "text-muted-foreground",
              },
            ] as const
          ).map((card) => {
            const active = severityFilter === card.value;
            const CardIcon = card.icon;
            return (
              <button
                key={card.label}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setSeverityFilter(card.value);
                  setPage(1);
                }}
                className={cn(
                  "text-left rounded-xl border bg-card p-3.5 shadow-2xs transition-[border-color,box-shadow,background-color] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active
                    ? "border-primary/50 ring-1 ring-primary/30 bg-primary/[0.03]"
                    : "border-border/65 hover:border-border hover:shadow-sm",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-muted-foreground">
                      {card.label}
                    </p>
                    <p
                      className={cn(
                        "mt-1 text-2xl font-bold tracking-tight tabular-nums leading-none",
                        card.valueColor,
                      )}
                    >
                      {card.count}
                    </p>
                  </div>
                  <div
                    className={cn(
                      "flex h-8 w-8 items-center justify-center rounded-lg shrink-0",
                      card.iconBox,
                    )}
                  >
                    <CardIcon className="h-4 w-4" aria-hidden="true" />
                  </div>
                </div>
                <p className="mt-2.5 text-xs text-muted-foreground truncate">
                  {card.subtext}
                </p>
              </button>
            );
          })}
        </div>
      )}

      {/* Search & Source Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border border-border/75 bg-card p-3 shadow-2xs">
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
            className="pl-9 pr-8 bg-background/60"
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
          <SelectTrigger className="sm:w-52 bg-background/60">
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
        {!isLoading && !isError && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground px-1 shrink-0 tabular-nums">
            <span>
              {sorted.length === 0
                ? "0 items"
                : `${rangeStart}–${rangeEnd} of ${sorted.length}`}
            </span>
            {hasActiveFilters && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => {
                  setSeverityFilter(null);
                  setSourceFilter("all");
                  setSearchQuery("");
                  setPage(1);
                }}
              >
                Reset
              </Button>
            )}
          </div>
        )}
      </div>

      {securityError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/40 p-3 text-sm">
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

      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-20 rounded-xl" />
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
          icon={items.length === 0 ? CheckCircle2 : AlertTriangle}
          title={items.length === 0 ? "Queue is clear" : "No queue items match"}
          description={
            items.length === 0
              ? "No open operational alerts or security findings need attention right now."
              : "Try another search or clear the selected filters."
          }
        />
      ) : (
        <>
          <div className="border border-border/75 rounded-xl divide-y divide-border/55 overflow-hidden shadow-2xs bg-card">
            {paged.map((item) => {
              const cfg = SEVERITY_CONFIG[item.severity];
              const SeverityIcon = cfg.icon;
              const isSecurityItem =
                canViewSecurity &&
                (item.action === "review-security-finding" ||
                  item.action === "review-security-incident");
              const typeLabel = item.type
                .replace(/^(security_|backup_|monitor_)/, "")
                .replace(/_/g, " ");
              const showWorkflowStatus =
                item.status &&
                item.status !== "new" &&
                item.status !== "open";

              return (
                <div
                  key={item.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5 bg-card hover:bg-muted/25 transition-colors"
                >
                  <div className="flex items-start gap-3 flex-1 min-w-0">
                    <div
                      className={cn(
                        "flex h-8 w-8 items-center justify-center rounded-lg shrink-0 mt-0.5",
                        cfg.iconBoxClass,
                      )}
                    >
                      <SeverityIcon className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-sm text-foreground">
                          {item.title}
                        </span>
                        <StatusBadge
                          status={cfg.statusKey}
                          label={cfg.label}
                          className="text-xs"
                        />
                        <Badge
                          variant="outline"
                          className="text-xs capitalize text-muted-foreground border-border/70 bg-muted/35"
                        >
                          {typeLabel}
                        </Badge>
                        <span className="text-xs text-muted-foreground/85">
                          · {item.source}
                        </span>
                        {showWorkflowStatus && (
                          <Badge
                            variant="secondary"
                            className="text-xs capitalize"
                          >
                            {item.status?.replace(/_/g, " ")}
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1 line-clamp-2 leading-relaxed">
                        {item.description}
                      </p>
                      {(item.projectName || item.targetName) && (
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1.5 text-xs text-muted-foreground">
                          {item.projectName && (
                            <span>
                              Project:{" "}
                              {item.projectId ? (
                                <Link
                                  to={`/projects/${item.projectId}`}
                                  className="text-primary hover:underline inline-flex items-center gap-0.5 font-medium"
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
                    {isSecurityItem && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={dismissingId === item.id}
                        onClick={() => dismissMutation.mutate(item)}
                        className="text-muted-foreground hover:text-foreground"
                        title="Mark as false positive"
                      >
                        <Ban className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                        False Positive
                      </Button>
                    )}
                    <Button asChild variant="outline" size="sm">
                      <Link to={item.href}>Review</Link>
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
