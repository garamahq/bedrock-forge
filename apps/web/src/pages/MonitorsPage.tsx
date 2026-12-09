import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { isMonitorWorking } from "@bedrock-forge/shared";
import {
  Activity,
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
import { AlertDialog } from "@/components/ui/alert-dialog";
import { BulkActionsBar } from "@/components/ui/bulk-actions-bar";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  const { monitorsQuery, environmentsQuery } = useMonitorsQueries(page, search);
  const { data, isLoading, isError, refetch } = monitorsQuery;
  const environments = environmentsQuery.data ?? [];
  const monitors = data?.items ?? [];
  const totalPages = data ? Math.ceil(data.total / MONITOR_PAGE_LIMIT) : 1;

  const visibleSelectedIds = useMemo(() => {
    const visibleIds = new Set(monitors.map((monitor) => monitor.id));
    return new Set([...selectedIds].filter((id) => visibleIds.has(id)));
  }, [monitors, selectedIds]);

  const clearSelection = () => setSelectedIds(new Set());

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

  const toggleSelect = (id: number) => {
    const next = new Set(visibleSelectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const isAllSelected =
    monitors.length > 0 && monitors.every((m) => visibleSelectedIds.has(m.id));

  const toggleAll = () => {
    const next = new Set(visibleSelectedIds);
    if (isAllSelected) {
      monitors.forEach((m) => next.delete(m.id));
    } else {
      monitors.forEach((m) => next.add(m.id));
    }
    setSelectedIds(next);
  };

  const columns: Column<Monitor>[] = [
    {
      header: "",
      headerClassName: "w-10 px-4 py-3",
      render: (m) => (
        <Checkbox
          checked={visibleSelectedIds.has(m.id)}
          aria-label={`Select monitor ${m.environment.url}`}
          onCheckedChange={() => toggleSelect(m.id)}
        />
      ),
    },
    {
      header: "Status",
      render: (m) => {
        const isPending = m.last_status === null && m.last_is_up == null;
        const working = isMonitorWorking(m);
        return (
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="flex items-center gap-1.5"
                onClick={() => navigate(`/monitors/${m.id}`)}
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
              </button>
              <div className="flex items-center gap-1">
                <SslBadge monitor={m} />
                <DnsBadge monitor={m} />
                <KeywordBadge monitor={m} />
              </div>
            </div>
            {!working && m.last_error && (
              <p
                className="text-[11px] text-destructive truncate max-w-[260px]"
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
      header: "URL",
      render: (m) => (
        <button
          type="button"
          className="font-mono text-xs text-primary underline truncate max-w-[200px] block text-left"
          onClick={() => navigate(`/monitors/${m.id}`)}
        >
          {m.environment.url}
        </button>
      ),
    },
    {
      header: "Type",
      render: (m) => (
        <span className="capitalize">{m.environment.type.toLowerCase()}</span>
      ),
    },
    { header: "Interval", render: (m) => <span>{m.interval_seconds}s</span> },
    {
      header: "Uptime",
      render: (m) => {
        const pct = parseFloat(String(m.uptime_pct ?? 0));
        return (
          <span
            className={`font-mono tabular-nums ${pct >= 99 ? "text-success" : pct >= 95 ? "text-warning" : "text-destructive"}`}
          >
            {pct.toFixed(2)}%
          </span>
        );
      },
    },
    {
      header: "Last Check",
      render: (m) => (
        <span className="text-muted-foreground text-xs">
          {m.last_checked_at
            ? new Date(m.last_checked_at).toLocaleString()
            : "—"}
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
      />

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

      {!isLoading && monitors.length === 0 ? (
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
          data={monitors}
          isLoading={isLoading}
          isError={isError}
          onRetry={refetch}
          rowKey={(m) => m.id}
          actionsHeader={
            <Checkbox
              checked={isAllSelected}
              aria-label="Select all monitors"
              onCheckedChange={toggleAll}
            />
          }
          renderActions={(m) => {
            const isPending =
              triggerMutation.isPending && triggerMutation.variables === m.id;
            return (
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-muted-foreground hover:text-foreground"
                  onClick={() => triggerMutation.mutate(m.id)}
                  disabled={triggerMutation.isPending}
                  title="Trigger check now"
                  aria-label="Trigger monitor check now"
                >
                  <RefreshCw
                    className={`h-4 w-4 ${isPending ? "animate-spin" : ""}`}
                  />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-muted-foreground hover:text-foreground"
                  onClick={() => setEditTarget(m)}
                  title="Edit monitor"
                  aria-label="Edit monitor"
                >
                  <Pencil className="h-4 w-4" />
                </Button>
                {isAdmin && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-destructive hover:text-destructive"
                    onClick={() => setDeleteTarget(m)}
                    title="Delete monitor"
                    aria-label="Delete monitor"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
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
