import React, { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  Eye,
  Flame,
  Globe,
  Info,
  Search,
  Server as ServerIcon,
  ShieldAlert,
  ShieldCheck,
  Wrench,
  XCircle,
} from "lucide-react";
import {
  SECURITY_CATEGORY_META,
  type SecurityFindingCategory,
  type SecurityFindingIntentGroup,
} from "@bedrock-forge/shared";
import { ActionIconButton } from "@/components/ui/action-icon-button";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api } from "@/lib/api-client";
import { toast } from "@/hooks/use-toast";
import type {
  ServerSummary,
  EnvironmentSummary,
  FindingStatus,
  Severity,
  SecurityFindingItem,
} from "../types";
import { SEVERITY_LEVELS } from "../constants";
import { FindingDetailDrawer } from "./FindingDetailDrawer";
import { RemediationModal } from "./RemediationModal";
import { HardenDialog } from "../dialogs";
import {
  SECURITY_SEVERITY_CLASSES,
  SECURITY_STATUS_CLASSES,
} from "../components";
import { ErrorState, Pagination } from "@/components/crud";

type FindingListItem = SecurityFindingItem & {
  server_name?: string | null;
  project_name?: string | null;
};

type QuickPresetId =
  | "open"
  | "urgent"
  | "cves"
  | "threats"
  | "exposures"
  | "hardening"
  | "resolved"
  | "ignored"
  | "all";

const OPEN_STATUSES = "new,investigating,acknowledged";

function categoriesForIntent(intent: SecurityFindingIntentGroup): string {
  return (
    Object.entries(SECURITY_CATEGORY_META) as Array<
      [SecurityFindingCategory, { group: SecurityFindingIntentGroup }]
    >
  )
    .filter(([, meta]) => meta.group === intent)
    .map(([key]) => key)
    .join(",");
}

const PRESET_CATEGORIES: Record<
  "cves" | "threats" | "exposures" | "hardening",
  string
> = {
  cves: categoriesForIntent("vulnerability"),
  threats: categoriesForIntent("active_threat"),
  exposures: categoriesForIntent("exposure"),
  hardening: categoriesForIntent("hardening"),
};

function getCategoryMeta(category: string) {
  return (
    SECURITY_CATEGORY_META[category as SecurityFindingCategory] ?? {
      label: category.replace(/_/g, " "),
      group: "hardening" as SecurityFindingIntentGroup,
      summary: "",
    }
  );
}

function extractEvidenceHighlights(evidence: unknown): {
  cve?: string;
  cvss?: number;
  installedVersion?: string;
  fixedIn?: string;
  source?: string;
} {
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)) {
    return {};
  }
  const rec = evidence as Record<string, unknown>;
  const cve =
    typeof rec.cve === "string"
      ? rec.cve
      : Array.isArray(rec.cves) && typeof rec.cves[0] === "string"
        ? rec.cves[0]
        : undefined;
  const cvss =
    typeof rec.cvss === "number"
      ? rec.cvss
      : typeof rec.cvssScore === "number"
        ? rec.cvssScore
        : undefined;
  const installedVersion =
    typeof rec.installedVersion === "string"
      ? rec.installedVersion
      : typeof rec.version === "string"
        ? rec.version
        : undefined;
  const fixedIn =
    typeof rec.fixedIn === "string"
      ? rec.fixedIn
      : typeof rec.fixed_in === "string"
        ? rec.fixed_in
        : undefined;
  const source = typeof rec.source === "string" ? rec.source : undefined;
  return { cve, cvss, installedVersion, fixedIn, source };
}

function SeverityIcon({ severity }: { severity: Severity }) {
  switch (severity) {
    case "critical":
      return <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />;
    case "high":
      return <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />;
    case "medium":
      return <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />;
    default:
      return <Info className="h-3 w-3 shrink-0" aria-hidden="true" />;
  }
}

export function FindingsTab({
  servers,
  environments,
}: {
  servers: ServerSummary[];
  environments: EnvironmentSummary[];
}) {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedFindingId = searchParams.get("findingId") ?? "";
  const requestedIntent = searchParams.get("intent") ?? "";

  const initialPreset: QuickPresetId =
    requestedIntent === "urgent"
      ? "urgent"
      : requestedIntent === "hardening"
        ? "hardening"
        : requestedIntent === "cves"
          ? "cves"
          : "open";

  const [preset, setPreset] = useState<QuickPresetId>(initialPreset);
  const [sevFilter, setSevFilter] = useState<Severity[]>(
    initialPreset === "urgent" ? ["critical", "high"] : [],
  );
  const [statusFilter, setStatusFilter] = useState<string>(OPEN_STATUSES);
  const [categoryFilter, setCategoryFilter] = useState<string>(
    initialPreset === "hardening"
      ? PRESET_CATEGORIES.hardening
      : initialPreset === "cves"
        ? PRESET_CATEGORIES.cves
        : "",
  );
  const [sourceFilter, setSourceFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [selectedFindingId, setSelectedFindingId] = useState<number | null>(
    null,
  );
  const [remediatingFinding, setRemediatingFinding] =
    useState<SecurityFindingItem | null>(null);
  const [page, setPage] = useState(1);
  const [fixDialog, setFixDialog] = useState<{
    targetType: "server" | "environment";
    targetId: number;
    targetName: string;
    initialActions: string[];
  } | null>(null);

  useEffect(() => {
    if (requestedIntent === "urgent") {
      applyPreset("urgent");
    } else if (requestedIntent === "hardening") {
      applyPreset("hardening");
    } else if (requestedIntent === "cves") {
      applyPreset("cves");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedIntent]);

  function applyPreset(nextPreset: QuickPresetId) {
    setPreset(nextPreset);
    setPage(1);
    setSelectedIds([]);
    switch (nextPreset) {
      case "open":
        setStatusFilter(OPEN_STATUSES);
        setCategoryFilter("");
        setSevFilter([]);
        break;
      case "urgent":
        setStatusFilter(OPEN_STATUSES);
        setCategoryFilter("");
        setSevFilter(["critical", "high"]);
        break;
      case "cves":
        setStatusFilter(OPEN_STATUSES);
        setCategoryFilter(PRESET_CATEGORIES.cves);
        setSevFilter([]);
        break;
      case "threats":
        setStatusFilter(OPEN_STATUSES);
        setCategoryFilter(PRESET_CATEGORIES.threats);
        setSevFilter([]);
        break;
      case "exposures":
        setStatusFilter(OPEN_STATUSES);
        setCategoryFilter(PRESET_CATEGORIES.exposures);
        setSevFilter([]);
        break;
      case "hardening":
        setStatusFilter(OPEN_STATUSES);
        setCategoryFilter(PRESET_CATEGORIES.hardening);
        setSevFilter([]);
        break;
      case "resolved":
        setStatusFilter("resolved,remediated");
        setCategoryFilter("");
        setSevFilter([]);
        break;
      case "ignored":
        setStatusFilter("ignored,false_positive");
        setCategoryFilter("");
        setSevFilter([]);
        break;
      case "all":
        setStatusFilter("all");
        setCategoryFilter("");
        setSevFilter([]);
        break;
    }
  }

  const params = new URLSearchParams({ page: String(page), limit: "15" });
  if (sevFilter.length > 0) params.set("severity", sevFilter.join(","));
  if (statusFilter !== "all") params.set("status", statusFilter);
  if (categoryFilter) params.set("category", categoryFilter);
  if (searchQuery.trim()) params.set("search", searchQuery.trim());
  if (sourceFilter.startsWith("server:"))
    params.set("server_id", sourceFilter.slice(7));
  if (sourceFilter.startsWith("environment:"))
    params.set("environment_id", sourceFilter.slice(12));

  const { data, isFetching, isError, refetch } = useQuery<{
    data: FindingListItem[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }>({
    queryKey: [
      "security",
      "findings",
      sevFilter,
      statusFilter,
      categoryFilter,
      sourceFilter,
      searchQuery,
      page,
    ],
    queryFn: () =>
      api.get<{
        data: FindingListItem[];
        total: number;
        page: number;
        limit: number;
        totalPages: number;
      }>(`/security/findings?${params}`),
  });

  useEffect(() => {
    setSelectedFindingId(
      /^[1-9]\d*$/.test(requestedFindingId) ? Number(requestedFindingId) : null,
    );
  }, [requestedFindingId]);

  function openFinding(id: number) {
    setSelectedFindingId(id);
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set("tab", "findings");
      next.set("findingId", String(id));
      return next;
    });
  }

  function closeFinding() {
    setSelectedFindingId(null);
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("findingId");
      return next;
    });
  }

  const toggleSev = (s: Severity) => {
    setSevFilter((prev) =>
      prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s],
    );
    setPage(1);
    setSelectedIds([]);
  };

  const quickStatusMutation = useMutation<
    { status?: FindingStatus },
    Error,
    { id: number; status: FindingStatus }
  >({
    mutationFn: ({ id, status }: { id: number; status: FindingStatus }) =>
      api.post(`/security/findings/${id}/transition`, { status }),
    onSuccess: (res) => {
      toast({
        title: `Finding marked as ${(res?.status || "updated").replace("_", " ")}`,
      });
      void queryClient.invalidateQueries({
        queryKey: ["security", "findings"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["security", "overview"],
      });
    },
    onError: (err) =>
      toast({
        title: "Failed to update finding",
        description: err.message,
        variant: "destructive",
      }),
  });

  const bulkStatusMutation = useMutation<
    { updatedCount: number; status: FindingStatus },
    Error,
    { ids: number[]; status: FindingStatus; note?: string }
  >({
    mutationFn: (payload) =>
      api.post("/security/findings/bulk-transition", payload),
    onSuccess: (res) => {
      setSelectedIds([]);
      toast({
        title: `${res.updatedCount} finding(s) marked as ${res.status.replace("_", " ")}`,
      });
      void queryClient.invalidateQueries({
        queryKey: ["security", "findings"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["security", "overview"],
      });
    },
    onError: (err) =>
      toast({
        title: "Bulk update failed",
        description: err.message,
        variant: "destructive",
      }),
  });

  const selectablePageIds = useMemo(
    () =>
      (data?.data ?? [])
        .map((item) => item.id)
        .filter((id): id is number => typeof id === "number"),
    [data?.data],
  );

  const allPageSelected =
    selectablePageIds.length > 0 &&
    selectablePageIds.every((id) => selectedIds.includes(id));

  const toggleSelectAllOnPage = () => {
    if (allPageSelected) {
      setSelectedIds((prev) =>
        prev.filter((id) => !selectablePageIds.includes(id)),
      );
    } else {
      setSelectedIds((prev) =>
        Array.from(new Set([...prev, ...selectablePageIds])),
      );
    }
  };

  const toggleSelectOne = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const quickPresets: Array<{
    id: QuickPresetId;
    label: string;
    icon?: React.ReactNode;
  }> = [
    { id: "open", label: "All Open" },
    {
      id: "urgent",
      label: "Urgent (Critical & High)",
      icon: <Flame className="h-3 w-3" />,
    },
    { id: "cves", label: "Plugin & Theme CVEs" },
    { id: "threats", label: "Malware & Threats" },
    { id: "exposures", label: "Admins, DB & Exposures" },
    {
      id: "hardening",
      label: "Hardening Tips",
      icon: <Wrench className="h-3 w-3" />,
    },
    { id: "resolved", label: "Resolved" },
    { id: "ignored", label: "Ignored / FP" },
  ];

  return (
    <div className="space-y-4">
      {/* 1. Quick Triage Filter Pills */}
      <div className="bg-card p-4 rounded-xl border border-border/75 space-y-3.5 shadow-2xs">
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Finding quick filters"
        >
          {quickPresets.map((item) => {
            const active = preset === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => applyPreset(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium border transition-colors ${
                  active
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-muted/35 text-muted-foreground border-border/70 hover:bg-muted/70 hover:text-foreground"
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Detailed Filter Controls */}
        <div className="flex flex-wrap gap-3 items-end justify-between pt-2 border-t border-border/50">
          <div className="flex flex-wrap gap-3 items-end">
            {/* Search Input */}
            <div className="space-y-1 w-64">
              <Label className="text-xs font-medium">Search</Label>
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  placeholder="CVE, plugin, file path, title..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                  className="pl-8 h-8 text-xs"
                />
              </div>
            </div>

            {/* Status Filter */}
            <div className="space-y-1">
              <Label className="text-xs font-medium">Lifecycle Status</Label>
              <Select
                value={statusFilter}
                onValueChange={(v) => {
                  setPreset("all");
                  setStatusFilter(v);
                  setPage(1);
                  setSelectedIds([]);
                }}
              >
                <SelectTrigger className="w-44 h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={OPEN_STATUSES}>
                    Open (New / Active)
                  </SelectItem>
                  <SelectItem value="all">All Statuses</SelectItem>
                  <SelectItem value="new">New Only</SelectItem>
                  <SelectItem value="investigating">Investigating</SelectItem>
                  <SelectItem value="acknowledged">Acknowledged</SelectItem>
                  <SelectItem value="resolved,remediated">
                    Resolved / Remediated
                  </SelectItem>
                  <SelectItem value="ignored,false_positive">
                    Ignored / False Positive
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Source Target */}
            <div className="space-y-1">
              <Label className="text-xs font-medium">Asset Target</Label>
              <Select
                value={sourceFilter || "all"}
                onValueChange={(v) => {
                  setSourceFilter(v === "all" ? "" : v);
                  setPage(1);
                  setSelectedIds([]);
                }}
              >
                <SelectTrigger className="w-48 h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Websites &amp; Servers</SelectItem>
                  {environments.length > 0 && (
                    <>
                      <div className="px-2 pt-1.5 pb-0.5 text-xs text-muted-foreground font-semibold">
                        Websites
                      </div>
                      {environments.map((e) => (
                        <SelectItem
                          key={`environment:${e.id}`}
                          value={`environment:${e.id}`}
                        >
                          {e.project?.name || "Project"} ({e.type})
                        </SelectItem>
                      ))}
                    </>
                  )}
                  {servers.length > 0 && (
                    <>
                      <div className="px-2 pt-1.5 pb-0.5 text-xs text-muted-foreground font-semibold">
                        Servers
                      </div>
                      {servers.map((s) => (
                        <SelectItem
                          key={`server:${s.id}`}
                          value={`server:${s.id}`}
                        >
                          {s.name}
                        </SelectItem>
                      ))}
                    </>
                  )}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Severity Badges Filter */}
          <div className="space-y-1">
            <Label className="text-xs font-medium">Severity</Label>
            <div className="flex gap-1 flex-wrap">
              {SEVERITY_LEVELS.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={sevFilter.includes(s)}
                  onClick={() => toggleSev(s)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${SECURITY_SEVERITY_CLASSES[s]} ${
                    sevFilter.length > 0 && !sevFilter.includes(s)
                      ? "opacity-40"
                      : "opacity-100 ring-1 ring-border"
                  }`}
                >
                  {s.toUpperCase()}
                </button>
              ))}
              {sevFilter.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSevFilter([]);
                    setPage(1);
                  }}
                  className="px-2.5 py-1 rounded-md text-xs border border-border text-muted-foreground hover:text-foreground"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 2. Result Count & Bulk Triage Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-1">
        <div className="flex items-center gap-3">
          {selectablePageIds.length > 0 && (
            <label className="inline-flex items-center gap-2 cursor-pointer text-muted-foreground hover:text-foreground">
              <Checkbox
                checked={allPageSelected}
                onCheckedChange={toggleSelectAllOnPage}
                aria-label="Select all findings on this page"
              />
              <span>Select page</span>
            </label>
          )}
          <span className="text-muted-foreground">
            {isFetching
              ? "Loading findings..."
              : `${data?.total ?? 0} matching finding${(data?.total ?? 0) !== 1 ? "s" : ""}`}
          </span>
        </div>

        {selectedIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-1.5">
            <span className="font-semibold text-foreground">
              {selectedIds.length} selected
            </span>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              disabled={bulkStatusMutation.isPending}
              onClick={() =>
                bulkStatusMutation.mutate({
                  ids: selectedIds,
                  status: "acknowledged",
                })
              }
            >
              Acknowledge
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              disabled={bulkStatusMutation.isPending}
              onClick={() =>
                bulkStatusMutation.mutate({
                  ids: selectedIds,
                  status: "resolved",
                })
              }
            >
              Resolve
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-xs text-muted-foreground hover:text-foreground"
              disabled={bulkStatusMutation.isPending}
              onClick={() =>
                bulkStatusMutation.mutate({
                  ids: selectedIds,
                  status: "ignored",
                  note: "Permanently muted via bulk triage",
                })
              }
            >
              Ignore Permanently
            </Button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="text-xs text-muted-foreground hover:text-foreground underline ml-1"
            >
              Clear
            </button>
          </div>
        )}
      </div>

      {isError && (
        <ErrorState
          title="Findings could not be loaded"
          description="The request failed. The empty state below is not evidence that there are no findings."
          onRetry={() => void refetch()}
        />
      )}

      {/* Empty State */}
      {!isError && data?.data.length === 0 && !isFetching && (
        <div className="text-center py-16 text-muted-foreground bg-card rounded-xl border border-border/75">
          <ShieldCheck className="h-12 w-12 mx-auto mb-3 opacity-45 text-success" />
          <p className="font-semibold text-base text-foreground">
            No findings match this view
          </p>
          <p className="text-sm mt-1">
            All findings in this filter are resolved, muted, or clean across your
            recent scans.
          </p>
        </div>
      )}

      {/* 3. Findings List */}
      <div className="space-y-2.5">
        {data?.data.map((item) => {
          const findingId = item.id;
          const severity = (item.severity || "info") as Severity;
          const status = (item.status || "new") as FindingStatus;
          const catMeta = getCategoryMeta(item.category);
          const highlights = extractEvidenceHighlights(item.evidence);

          const targetName =
            item.server?.name ||
            (item.environment
              ? `${item.environment.project?.name || "Project"} (${item.environment.type})`
              : item.server_name || item.project_name || "Unknown");

          const targetType =
            item.server_id || item.server ? "server" : "environment";

          const isSelected =
            typeof findingId === "number" && selectedIds.includes(findingId);

          return (
            <div
              key={findingId || `${item.scan_id}-${item.title}`}
              className={`bg-card p-4 rounded-xl border transition-colors shadow-2xs space-y-3 cursor-pointer group ${
                isSelected
                  ? "border-primary/60 bg-primary/[0.02]"
                  : "border-border/75 hover:border-border"
              }`}
              onClick={() =>
                typeof findingId === "number" && openFinding(findingId)
              }
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  {typeof findingId === "number" && (
                    <div
                      className="pt-0.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Checkbox
                        checked={isSelected}
                        onCheckedChange={() => toggleSelectOne(findingId)}
                        aria-label={`Select finding ${item.title}`}
                      />
                    </div>
                  )}

                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge
                        variant="outline"
                        className={`text-xs font-semibold capitalize gap-1 ${
                          SECURITY_SEVERITY_CLASSES[severity] ||
                          SECURITY_SEVERITY_CLASSES.info
                        }`}
                      >
                        <SeverityIcon severity={severity} />
                        {severity}
                      </Badge>

                      <Badge
                        variant="outline"
                        className={`text-xs capitalize ${
                          SECURITY_STATUS_CLASSES[status] ||
                          SECURITY_STATUS_CLASSES.new
                        }`}
                      >
                        {status.replace("_", " ")}
                      </Badge>

                      <Badge variant="secondary" className="text-xs font-medium">
                        {catMeta.label}
                      </Badge>

                      {highlights.cve && (
                        <Badge
                          variant="destructive"
                          className="text-xs font-mono"
                        >
                          {highlights.cve}
                          {highlights.cvss !== undefined
                            ? ` · CVSS ${highlights.cvss}`
                            : ""}
                        </Badge>
                      )}

                      {highlights.fixedIn && (
                        <Badge
                          variant="outline"
                          className="text-xs font-mono border-success/40 text-success"
                        >
                          {highlights.installedVersion
                            ? `v${highlights.installedVersion} → `
                            : "Fix: "}
                          v{highlights.fixedIn}
                        </Badge>
                      )}

                      {highlights.source && (
                        <span className="text-xs text-muted-foreground font-medium">
                          via {highlights.source}
                        </span>
                      )}

                      <span className="text-xs text-muted-foreground">•</span>
                      <span className="text-xs text-muted-foreground flex items-center gap-1">
                        {targetType === "server" ? (
                          <ServerIcon className="h-3 w-3" />
                        ) : (
                          <Globe className="h-3 w-3" />
                        )}
                        {targetName}
                      </span>
                    </div>

                    <h3 className="text-sm font-semibold text-foreground group-hover:text-primary transition-colors">
                      {item.title}
                    </h3>
                    <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                      {item.description}
                    </p>
                  </div>
                </div>

                <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-foreground shrink-0 mt-1" />
              </div>

              {/* Resource & Quick Actions footer */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/50 text-xs">
                <div className="text-muted-foreground truncate max-w-md font-mono text-xs">
                  {item.resource ? (
                    <span className="bg-muted/40 px-1.5 py-0.5 rounded border border-border/40">
                      {item.resource}
                    </span>
                  ) : item.first_seen_at ? (
                    <span>
                      Last seen:{" "}
                      {new Date(
                        item.last_seen_at || item.first_seen_at,
                      ).toLocaleDateString()}
                    </span>
                  ) : null}
                </div>

                <div
                  className="flex items-center gap-1"
                  onClick={(e) => e.stopPropagation()}
                >
                  {typeof findingId === "number" &&
                    status !== "investigating" &&
                    status !== "resolved" &&
                    status !== "ignored" && (
                      <ActionIconButton
                        size="xs"
                        icon={Eye}
                        label="Investigate"
                        tooltip="Mark as investigating"
                        tone="primary"
                        onClick={() =>
                          quickStatusMutation.mutate({
                            id: findingId,
                            status: "investigating",
                          })
                        }
                      />
                    )}
                  {typeof findingId === "number" && status !== "ignored" && (
                    <ActionIconButton
                      size="xs"
                      icon={XCircle}
                      label="Ignore"
                      tooltip="Ignore finding"
                      tone="warning"
                      onClick={() =>
                        quickStatusMutation.mutate({
                          id: findingId,
                          status: "ignored",
                        })
                      }
                    />
                  )}
                  {typeof findingId === "number" && status !== "resolved" && (
                    <ActionIconButton
                      size="xs"
                      icon={CheckCircle2}
                      label="Resolve"
                      tooltip="Mark as resolved"
                      tone="success"
                      onClick={() =>
                        quickStatusMutation.mutate({
                          id: findingId,
                          status: "resolved",
                        })
                      }
                    />
                  )}
                  <ActionIconButton
                    variant="outline"
                    size="xs"
                    icon={ExternalLink}
                    label="Details"
                    tooltip="View finding details"
                    onClick={() =>
                      typeof findingId === "number" && openFinding(findingId)
                    }
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Pagination */}
      {data && data.totalPages > 1 && (
        <Pagination
          page={page}
          totalPages={data.totalPages}
          onPageChange={(nextPage) => {
            setPage(nextPage);
            setSelectedIds([]);
          }}
        />
      )}

      {/* Detail & Lifecycle Drawer */}
      <FindingDetailDrawer
        findingId={selectedFindingId}
        onClose={closeFinding}
        onRemediateClick={(f) => {
          setRemediatingFinding(f);
        }}
      />

      {/* Safe Remediation Execution Modal */}
      <RemediationModal
        finding={remediatingFinding}
        open={!!remediatingFinding}
        onOpenChange={(isOpen) => {
          if (!isOpen) setRemediatingFinding(null);
        }}
      />

      {/* Hardening & Remediation Dialog */}
      {fixDialog && (
        <HardenDialog
          open
          onClose={() => setFixDialog(null)}
          targetType={fixDialog.targetType}
          targetId={fixDialog.targetId}
          targetName={fixDialog.targetName}
          initialActions={fixDialog.initialActions}
        />
      )}
    </div>
  );
}
