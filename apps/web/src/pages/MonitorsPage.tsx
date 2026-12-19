import { useCallback, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { isMonitorWorking } from "@bedrock-forge/shared";
import { formatRelativeTime } from "@/lib/utils";
import {
  Activity,
  Calendar,
  Gauge,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  DataTable,
  PageHeader,
  Pagination,
  SearchBar,
  type Column,
} from "@/components/crud";
import { ActionIconButton } from "@/components/ui/action-icon-button";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { BulkActionsBar } from "@/components/ui/bulk-actions-bar";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useAuthStore } from "@/store/auth.store";
import {
  DnsBadge,
  KeywordBadge,
  SslBadge,
  StatusDot,
} from "./monitors/components/MonitorBadges";
import {
  CreateMonitorDialog,
  EditMonitorDialog,
} from "./monitors/components/MonitorDialogs";
import { useMonitorsMutations, useMonitorsQueries } from "./monitors/hooks";
import { MONITOR_PAGE_LIMIT, type Monitor } from "./monitors/types";

export function MonitorsPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const isAdmin = useAuthStore(
    (state) => state.user?.roles?.includes("admin") ?? false,
  );
  const [searchParams, setSearchParams] = useSearchParams();
  const search = searchParams.get("search") ?? "";
  const [searchInputDraft, setSearchInputDraft] = useState<string | null>(null);
  const searchInput = searchInputDraft ?? search;
  const [pageState, setPageState] = useState<{ key: string; page: number }>({
    key: search,
    page: 1,
  });
  const page = pageState.key === search ? pageState.page : 1;

  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Monitor | null>(null);
  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<Monitor | null>(null);
  const [quickFilter, setQuickFilter] = useState<"all" | "issues" | "paused">("all");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  const { monitorsQuery, environmentsQuery } = useMonitorsQueries(page, search);
  const { data, isLoading, isError, refetch } = monitorsQuery;
  const environments = environmentsQuery.data ?? [];
  const monitors = useMemo(() => data?.items ?? [], [data?.items]);
  const totalPages = data ? Math.ceil(data.total / MONITOR_PAGE_LIMIT) : 1;

  const issuesCount = useMemo(
    () =>
      monitors.filter(
        (m) =>
          (m.last_status !== null || m.last_is_up != null) &&
          !isMonitorWorking(m),
      ).length,
    [monitors],
  );
  const pausedCount = useMemo(
    () => monitors.filter((m) => !m.enabled).length,
    [monitors],
  );

  const displayedMonitors = useMemo(() => {
    if (quickFilter === "issues") {
      return monitors.filter(
        (m) =>
          (m.last_status !== null || m.last_is_up != null) &&
          !isMonitorWorking(m),
      );
    }
    if (quickFilter === "paused") {
      return monitors.filter((m) => !m.enabled);
    }
    return monitors;
  }, [monitors, quickFilter]);

  const visibleSelectedIds = useMemo(() => {
    const visibleIds = new Set(displayedMonitors.map((monitor) => monitor.id));
    return new Set([...selectedIds].filter((id) => visibleIds.has(id)));
  }, [displayedMonitors, selectedIds]);

  const visibleSelectedIdsArray = useMemo(
    () => Array.from(visibleSelectedIds),
    [visibleSelectedIds],
  );

  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);
  const handleSelectionChange = useCallback((ids: (string | number)[]) => {
    setSelectedIds(new Set(ids.map(Number)));
  }, []);

  const {
    toggleMutation,
    deleteMutation,
    bulkDeleteMutation,
    bulkActivateMutation,
    bulkDeactivateMutation,
    editMutation,
    triggerMutation,
  } = useMonitorsMutations({
    onDeleted: () => setDeleteTarget(null),
    onBulkDeleted: (failedIds) => {
      setSelectedIds(new Set(failedIds));
      setBulkDeleteConfirmOpen(false);
    },
    onBulkActivated: clearSelection,
    onBulkDeactivated: clearSelection,
    onEdited: () => setEditTarget(null),
  });

  const columns: Column<Monitor>[] = [
    {
      header: "Status",
      sortable: true,
      sortValue: (m) =>
        m.last_status === null && m.last_is_up == null
          ? 1
          : isMonitorWorking(m)
            ? 2
            : 0,
      render: (m) => {
        const isPending = m.last_status === null && m.last_is_up == null;
        const working = isMonitorWorking(m);
        return (
          <div className="flex flex-col gap-0.5">
            <Link
              to={`/monitors/${m.id}`}
              className="inline-flex items-center gap-1.5 hover:underline w-fit"
            >
              <StatusDot status={m.last_status} isUp={m.last_is_up} />
              <span
                className={`text-xs font-medium tabular-nums ${
                  isPending
                    ? "text-muted-foreground"
                    : working
                      ? "text-success"
                      : "text-destructive"
                }`}
              >
                {isPending
                  ? "pending"
                  : !working && m.last_status === 200
                    ? "200 (Fatal)"
                    : (m.last_status ?? "DOWN")}
              </span>
            </Link>
            {!working && m.last_error && (
              <p
                className="text-xs text-destructive truncate max-w-[240px]"
                title={m.last_error}
              >
                {m.last_error}
              </p>
            )}
          </div>
        );
      },
    },
    {
      header: "Environment",
      sortable: true,
      sortValue: (m) => m.environment.url,
      render: (m) => (
        <div className="space-y-0.5 min-w-0">
          <Link
            to={`/monitors/${m.id}`}
            className="font-mono text-xs font-medium text-primary hover:underline truncate max-w-[220px] block"
          >
            {m.environment.url}
          </Link>
          <span className="text-[11px] text-muted-foreground capitalize block">
            {m.environment.type.toLowerCase()}
          </span>
        </div>
      ),
    },
    {
      header: "Checks",
      render: (m) => {
        const hasChecks =
          m.check_ssl || m.check_dns || (m.check_keyword && m.keyword);
        if (!hasChecks) {
          return <span className="text-xs text-muted-foreground">—</span>;
        }
        return (
          <div className="flex items-center gap-2">
            <SslBadge monitor={m} />
            <DnsBadge monitor={m} />
            <KeywordBadge monitor={m} />
          </div>
        );
      },
    },
    {
      header: "Response",
      sortable: true,
      sortValue: (m) => m.last_response_ms ?? Number.MAX_SAFE_INTEGER,
      render: (m) => (
        <span className="font-mono text-xs text-muted-foreground tabular-nums">
          {m.last_response_ms !== null ? `${m.last_response_ms}ms` : "—"}
        </span>
      ),
    },
    {
      header: "Interval",
      sortable: true,
      sortValue: (m) => m.interval_seconds,
      render: (m) => (
        <span className="text-xs text-muted-foreground tabular-nums">
          {m.interval_seconds}s
        </span>
      ),
    },
    {
      header: "Uptime",
      sortable: true,
      sortValue: (m) => parseFloat(String(m.uptime_pct ?? 0)),
      render: (m) => {
        const pct = parseFloat(String(m.uptime_pct ?? 0));
        return (
          <span
            className={`font-mono text-xs font-medium tabular-nums ${pct >= 99 ? "text-success" : pct >= 95 ? "text-warning" : "text-destructive"}`}
          >
            {pct.toFixed(2)}%
          </span>
        );
      },
    },
    {
      header: "Last Check",
      sortable: true,
      sortValue: (m) =>
        m.last_checked_at ? new Date(m.last_checked_at).getTime() : 0,
      render: (m) => (
        <span
          className="text-muted-foreground text-xs tabular-nums"
          title={
            m.last_checked_at
              ? new Date(m.last_checked_at).toLocaleString()
              : undefined
          }
        >
          {m.last_checked_at ? formatRelativeTime(m.last_checked_at) : "—"}
        </span>
      ),
    },
    {
      header: "Active",
      render: (m) => (
        <button
          type="button"
          aria-label={m.enabled ? "Deactivate monitor" : "Activate monitor"}
          onClick={() =>
            toggleMutation.mutate({ id: m.id, enabled: m.enabled })
          }
          disabled={toggleMutation.isPending}
          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors disabled:opacity-50 ${m.enabled ? "bg-primary" : "bg-muted"}`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-card shadow-sm transition-transform ${m.enabled ? "translate-x-4" : "translate-x-1"}`}
          />
        </button>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Monitors"
        onCreate={() => setCreateOpen(true)}
        createLabel="New Monitor"
      >
        <Button
          variant="outline"
          size="sm"
          onClick={() => navigate("/lighthouse")}
        >
          <Gauge className="h-3.5 w-3.5 mr-1.5" />
          Lighthouse
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => navigate("/maintenance-windows")}
        >
          <Calendar className="h-3.5 w-3.5 mr-1.5" />
          Maintenance
        </Button>
      </PageHeader>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Monitor health filters"
        >
          <Button
            type="button"
            size="sm"
            variant={quickFilter === "all" ? "default" : "outline"}
            aria-pressed={quickFilter === "all"}
            onClick={() => setQuickFilter("all")}
            className="h-8 text-xs"
          >
            All
          </Button>
          <Button
            type="button"
            size="sm"
            variant={quickFilter === "issues" ? "default" : "outline"}
            aria-pressed={quickFilter === "issues"}
            onClick={() => setQuickFilter("issues")}
            className="h-8 gap-1.5 text-xs"
          >
            <span>Issues</span>
            {issuesCount > 0 && (
              <Badge
                variant={quickFilter === "issues" ? "secondary" : "destructive"}
                className="h-4 px-1.5 text-[10px] tabular-nums"
              >
                {issuesCount}
              </Badge>
            )}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={quickFilter === "paused" ? "default" : "outline"}
            aria-pressed={quickFilter === "paused"}
            onClick={() => setQuickFilter("paused")}
            className="h-8 gap-1.5 text-xs"
          >
            <span>Paused</span>
            {pausedCount > 0 && (
              <Badge
                variant="secondary"
                className="h-4 px-1.5 text-[10px] tabular-nums"
              >
                {pausedCount}
              </Badge>
            )}
          </Button>
        </div>

        <SearchBar
          value={searchInput}
          onChange={(value) => setSearchInputDraft(value)}
          onSearch={() => {
            const trimmed = searchInput.trim();
            setSearchInputDraft(null);
            setPageState({ key: trimmed, page: 1 });
            setSearchParams((previous) => {
              const next = new URLSearchParams(previous);
              if (trimmed) next.set("search", trimmed);
              else next.delete("search");
              return next;
            });
          }}
          onClear={() => {
            setSearchInputDraft(null);
            setPageState({ key: "", page: 1 });
            setSearchParams((previous) => {
              const next = new URLSearchParams(previous);
              next.delete("search");
              return next;
            });
          }}
          placeholder="Search by URL…"
          totalCount={data?.total ?? 0}
          totalLabel="total monitors"
        />
      </div>

      {!isLoading && !isError && monitors.length === 0 ? (
        <EmptyState
          icon={Activity}
          title="No monitors found"
          description="You haven’t added any monitors yet. Add your first monitor to start tracking your project uptime."
          action={{
            label: "Add Monitor",
            onClick: () => setCreateOpen(true),
            icon: Activity,
          }}
          className="py-20"
        />
      ) : (
        <DataTable
          columns={columns}
          data={displayedMonitors}
          isLoading={isLoading}
          isError={isError}
          onRetry={refetch}
          rowKey={(m) => m.id}
          selectedIds={visibleSelectedIdsArray}
          onSelectionChange={handleSelectionChange}
          emptyMessage="No monitors match this filter"
          emptyDescription="Switch back to All monitors to see the full list."
          emptyAction={
            quickFilter !== "all" ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setQuickFilter("all")}
              >
                Show all monitors
              </Button>
            ) : undefined
          }
          renderActions={(m) => {
            const isPending =
              triggerMutation.isPending && triggerMutation.variables === m.id;
            return (
              <div className="flex items-center gap-0.5">
                <ActionIconButton
                  icon={RefreshCw}
                  label="Trigger monitor check now"
                  tooltip="Trigger check now"
                  tone="primary"
                  loading={isPending}
                  disabled={triggerMutation.isPending}
                  onClick={() => triggerMutation.mutate(m.id)}
                />
                <ActionIconButton
                  icon={Pencil}
                  label="Edit monitor"
                  tooltip="Edit monitor"
                  onClick={() => setEditTarget(m)}
                />
                {isAdmin && (
                  <ActionIconButton
                    icon={Trash2}
                    label="Delete monitor"
                    tooltip="Delete monitor"
                    tone="destructive"
                    onClick={() => setDeleteTarget(m)}
                  />
                )}
              </div>
            );
          }}
        />
      )}

      {totalPages > 1 && (
        <Pagination
          page={page}
          totalPages={totalPages}
          onPageChange={(nextPage) => setPageState({ key: search, page: nextPage })}
        />
      )}

      <CreateMonitorDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        environments={environments}
        onSuccess={() => void qc.invalidateQueries({ queryKey: ["monitors"] })}
      />

      <EditMonitorDialog
        key={editTarget?.id ?? "none"}
        monitor={editTarget}
        onOpenChange={(o) => !o && setEditTarget(null)}
        onSave={(id, payload) => editMutation.mutate({ id, ...payload })}
      />

      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Delete Monitor"
        description={`The monitor for "${deleteTarget?.environment.url}" will be permanently deleted.`}
        confirmLabel="Delete"
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
        isPending={deleteMutation.isPending}
      />

      <AlertDialog
        open={bulkDeleteConfirmOpen}
        onOpenChange={(open) =>
          !bulkDeleteMutation.isPending && setBulkDeleteConfirmOpen(open)
        }
        title="Delete Selected Monitors"
        description={`Permanently delete ${visibleSelectedIds.size} selected monitor(s)? This stops uptime and SSL checks for those environments.`}
        confirmLabel="Delete"
        confirmVariant="destructive"
        isPending={bulkDeleteMutation.isPending}
        onConfirm={() =>
          bulkDeleteMutation.mutate(Array.from(visibleSelectedIds))
        }
      />

      <BulkActionsBar
        selectedCount={visibleSelectedIds.size}
        onClear={clearSelection}
        actions={[
          {
            label: "Activate",
            icon: Play,
            onClick: () => {
              bulkActivateMutation.mutate(Array.from(visibleSelectedIds));
            },
          },
          {
            label: "Deactivate",
            icon: Pause,
            onClick: () => {
              bulkDeactivateMutation.mutate(Array.from(visibleSelectedIds));
            },
          },
          ...(isAdmin
            ? [
                {
                  label: "Delete",
                  icon: Trash2,
                  variant: "destructive" as const,
                  onClick: () => setBulkDeleteConfirmOpen(true),
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}
