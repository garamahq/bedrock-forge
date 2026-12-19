import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Calendar,
  ExternalLink,
  Pencil,
  Plug,
  Server as ServerIcon,
  Trash2,
} from "lucide-react";
import { api } from "@/lib/api-client";
import { toast } from "@/hooks/use-toast";
import { useAuthStore } from "@/store/auth.store";
import { ActionIconButton } from "@/components/ui/action-icon-button";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { AlertDialog } from "@/components/ui/alert-dialog";
import {
  PageHeader,
  SearchBar,
  DataTable,
  type Column,
  Pagination,
} from "@/components/crud";
import { Checkbox } from "@/components/ui/checkbox";
import { BulkActionsBar } from "@/components/ui/bulk-actions-bar";
import {
  PanelCredentialsDialog,
  type PanelCredentials,
} from "@/components/servers/PanelCredentialsDialog";
import { ServerFormDialog } from "./servers/ServerFormDialog";
import { formatShortUptime, MiniUsageBar } from "./servers/ServerMetricCells";
import { STATUS_VARIANT, type Server } from "./servers/types";

export { ServerFormDialog };
export type { Server };

export function ServersPage() {
  const qc = useQueryClient();
  const isAdmin = useAuthStore(
    (s) => s.user?.roles?.includes("admin") ?? false,
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<Server | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Server | null>(null);
  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [panelCredsModal, setPanelCredsModal] = useState<{
    serverName: string;
    creds: PanelCredentials;
  } | null>(null);

  // ── Selection State ──────────────────────────────────────────────────────
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["servers", page, search],
    queryFn: () =>
      api.get<{ items: Server[]; total: number }>(
        `/servers?page=${page}&limit=10${search ? `&search=${encodeURIComponent(search)}` : ""}`,
      ),
  });

  const servers = data?.items ?? [];

  useEffect(() => {
    const visibleIds = new Set(servers.map((server) => server.id));
    setSelectedIds((previous) => {
      const next = new Set(
        [...previous].filter((serverId) => visibleIds.has(serverId)),
      );
      return next.size === previous.size ? previous : next;
    });
  }, [servers]);
  const totalPages = data ? Math.ceil(data.total / 10) : 1;

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/servers/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["servers"] });
      setDeleteTarget(null);
      toast({ title: "Server deleted" });
    },
    onError: () => toast({ title: "Delete failed", variant: "destructive" }),
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: async (ids: number[]) => {
      for (const id of ids) {
        await api.delete(`/servers/${id}`);
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["servers"] });
      clearSelection();
      setBulkDeleteConfirmOpen(false);
      toast({ title: "Servers deleted" });
    },
  });

  const testConnection = useMutation({
    mutationFn: (id: number) =>
      api.post<{
        success: boolean;
        message: string;
        cyberpanelVersion?: string;
      }>(`/servers/${id}/test-connection`, {}),
    onSuccess: (result, id) => {
      qc.invalidateQueries({ queryKey: ["servers"] });
      qc.invalidateQueries({ queryKey: ["ssh-health", id] });
      if (!result.success) {
        toast({
          title: `Server #${id} is unreachable`,
          description: result.message || "SSH connection test failed.",
          variant: "destructive",
        });
        return;
      }
      const versionLine = result.cyberpanelVersion
        ? ` · CyberPanel ${result.cyberpanelVersion}`
        : "";
      toast({ title: `Server #${id} is reachable${versionLine}` });
    },
    onError: (err) =>
      toast({
        title: "Connection test failed",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      }),
  });

  const bulkTestConnection = useMutation({
    mutationFn: async (ids: number[]) => {
      const results = [];
      for (const id of ids) {
        try {
          const res = await api.post<{
            success: boolean;
            message: string;
            cyberpanelVersion?: string;
          }>(`/servers/${id}/test-connection`, {});
          results.push({
            id,
            success: Boolean(res.success),
            message: res.message,
            version: res.cyberpanelVersion,
          });
        } catch (err) {
          results.push({
            id,
            success: false,
            message: err instanceof Error ? err.message : "Request failed",
          });
        }
      }
      return results;
    },
    onSuccess: (results) => {
      qc.invalidateQueries({ queryKey: ["servers"] });
      clearSelection();
      const failedCount = results.filter((r) => !r.success).length;
      if (failedCount === 0) {
        toast({ title: `Tested ${results.length} servers: All reachable` });
      } else {
        const firstErr = results.find((r) => !r.success)?.message;
        toast({
          title: `Tested ${results.length} servers`,
          description: `${results.length - failedCount} reachable, ${failedCount} unreachable${firstErr ? ` (${firstErr})` : ""}`,
          variant: failedCount === results.length ? "destructive" : "default",
        });
      }
    },
    onError: () =>
      toast({
        title: "Bulk connection test failed",
        variant: "destructive",
      }),
  });

  function invalidate() {
    qc.invalidateQueries({ queryKey: ["servers"] });
  }

  async function handleOpenPanel(server: Server) {
    try {
      const creds = await api.get<PanelCredentials>(
        `/servers/${server.id}/cyberpanel/credentials`,
      );
      setPanelCredsModal({ serverName: server.name, creds });
      if (creds?.password) {
        try {
          await navigator.clipboard.writeText(creds.password);
        } catch {
          /* clipboard not available */
        }
      }
    } catch {
      toast({
        title: "No panel credentials configured",
        description: "Add them via Edit server → Panel Credentials",
        variant: "destructive",
      });
    }
  }

  // ── Selection Logic ──────────────────────────────────────────────────────
  const toggleSelect = (id: number) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const clearSelection = () => setSelectedIds(new Set());

  const isAllSelected =
    servers.length > 0 && servers.every((s) => selectedIds.has(s.id));

  const toggleAll = () => {
    if (isAllSelected) {
      const next = new Set(selectedIds);
      servers.forEach((s) => next.delete(s.id));
      setSelectedIds(next);
    } else {
      const next = new Set(selectedIds);
      servers.forEach((s) => next.add(s.id));
      setSelectedIds(next);
    }
  };

  const pollTelemetry = useMutation({
    mutationFn: (id: number) =>
      api.post<{ alerts?: Array<{ type: string; message: string }> }>(
        `/servers/${id}/poll-telemetry`,
        {},
      ),
    onSuccess: (res, id) => {
      void qc.invalidateQueries({ queryKey: ["servers"] });
      void qc.invalidateQueries({ queryKey: ["server", String(id)] });
      void qc.invalidateQueries({ queryKey: ["server-stats", id] });
      const offlineAlert = res?.alerts?.find((a) => a.type === "offline");
      if (offlineAlert) {
        toast({
          title: `Telemetry probe failed for server #${id}`,
          description: offlineAlert.message,
          variant: "destructive",
        });
        return;
      }
      toast({ title: `Telemetry refreshed for server #${id}` });
    },
    onError: () =>
      toast({ title: "Telemetry refresh failed", variant: "destructive" }),
  });

  const columns: Column<Server>[] = [
    {
      header: "",
      headerClassName: "w-10 px-4 py-3",
      render: (s) => (
        <Checkbox
          checked={selectedIds.has(s.id)}
          onCheckedChange={() => toggleSelect(s.id)}
        />
      ),
    },
    {
      header: "Server",
      render: (s) => (
        <div className="space-y-0.5">
          <Link
            to={`/servers/${s.id}`}
            className="font-medium hover:text-primary transition-colors block"
          >
            {s.name}
          </Link>
          <div className="text-xs font-mono text-muted-foreground">
            {s.ip_address}
            {s.os_name ? ` · ${s.os_name}` : s.provider ? ` · ${s.provider}` : ""}
          </div>
        </div>
      ),
    },
    {
      header: "Status",
      render: (s) => (
        <div className="flex items-center gap-1.5 flex-wrap">
          <Badge variant={STATUS_VARIANT[s.status] ?? "secondary"}>
            {s.status}
          </Badge>
          {(s.failed_services_count ?? 0) > 0 && (
            <Badge
              variant="destructive"
              className="text-xs"
              title={s.failed_services?.join(", ")}
            >
              {s.failed_services_count} failed
            </Badge>
          )}
        </div>
      ),
    },
    {
      header: "Memory",
      render: (s) => {
        if (!s.memory_total_mb || s.memory_used_mb === null || s.memory_used_mb === undefined) {
          return <span className="text-xs text-muted-foreground">—</span>;
        }
        const pct = Math.round((s.memory_used_mb / s.memory_total_mb) * 100);
        return (
          <div className="space-y-1">
            <div className="text-xs font-mono tabular-nums">
              {(s.memory_used_mb / 1024).toFixed(1)}/{(s.memory_total_mb / 1024).toFixed(0)} GB
            </div>
            <MiniUsageBar pct={pct} />
          </div>
        );
      },
    },
    {
      header: "Disk",
      render: (s) => {
        const hasDisk =
          s.disk_total_gb && s.disk_used_gb !== null && s.disk_used_gb !== undefined;
        const pct = hasDisk
          ? Math.round((s.disk_used_gb! / s.disk_total_gb!) * 100)
          : null;
        return (
          <div className="space-y-1">
            {hasDisk && pct !== null ? (
              <>
                <div className="text-xs font-mono tabular-nums">
                  {s.disk_used_gb!.toFixed(0)}/{s.disk_total_gb!.toFixed(0)} GB
                </div>
                <MiniUsageBar pct={pct} />
              </>
            ) : (
              <span className="text-xs text-muted-foreground">—</span>
            )}
            {s.raid_status === "degraded" && (
              <Badge
                variant="destructive"
                className="text-xs px-1.5 py-0"
                title={s.raid_detail ?? undefined}
              >
                RAID Degraded
              </Badge>
            )}
            {s.smart_status === "failed" && (
              <Badge variant="destructive" className="text-xs px-1.5 py-0">
                SMART Failed
              </Badge>
            )}
          </div>
        );
      },
    },
    {
      header: "CPU",
      render: (s) => {
        if (s.cpu_usage === null || s.cpu_usage === undefined) {
          return <span className="text-xs text-muted-foreground">—</span>;
        }
        return (
          <div className="text-xs font-mono space-y-0.5 tabular-nums">
            <div>{Math.round(s.cpu_usage)}%</div>
            {s.load_1m !== null && s.load_1m !== undefined && (
              <div className="text-muted-foreground">
                Load {s.load_1m.toFixed(2)}
                {s.cpu_cores ? ` · ${s.cpu_cores}c` : ""}
              </div>
            )}
          </div>
        );
      },
    },
    {
      header: "Uptime",
      render: (s) => {
        if (s.uptime_seconds === null || s.uptime_seconds === undefined) {
          return <span className="text-xs text-muted-foreground">—</span>;
        }
        return (
          <div className="text-xs space-y-0.5">
            <div className="font-medium font-mono tabular-nums">
              {formatShortUptime(s.uptime_seconds)}
            </div>
            {s.last_reboot_at && (
              <div
                className="text-muted-foreground text-xs"
                title={new Date(s.last_reboot_at).toLocaleString()}
              >
                {new Date(s.last_reboot_at).toLocaleDateString()}
              </div>
            )}
          </div>
        );
      },
    },
    {
      header: "Updates",
      render: (s) => {
        const sec = s.pending_security_updates ?? 0;
        const tot = s.pending_updates;
        let cpLabel: string | null = null;
        if (s.cyberpanel_version) {
          cpLabel = s.cyberpanel_version.replace(/^["']|["']$/g, "").trim();
        }
        return (
          <div className="flex items-center gap-1 flex-wrap">
            {cpLabel && (
              <Badge variant="info" className="text-xs">
                CP {cpLabel}
              </Badge>
            )}
            {s.reboot_required && (
              <Badge variant="warning" className="text-xs">
                Reboot required
              </Badge>
            )}
            {sec > 0 ? (
              <Badge variant="destructive" className="text-xs">
                {sec} security
              </Badge>
            ) : tot !== null && tot !== undefined && tot > 0 ? (
              <Badge variant="secondary" className="text-xs">
                {tot} updates
              </Badge>
            ) : tot === 0 ? (
              <Badge variant="success" className="text-xs">
                Up to date
              </Badge>
            ) : null}
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Servers"
        onCreate={isAdmin ? () => setCreateOpen(true) : undefined}
        createLabel="New Server"
      >
        <Button variant="outline" size="sm" asChild>
          <Link to="/maintenance-windows">
            <Calendar className="h-3.5 w-3.5 mr-1.5" />
            Maintenance
          </Link>
        </Button>
      </PageHeader>

      <SearchBar
        value={searchInput}
        onChange={setSearchInput}
        onSearch={() => {
          setSearch(searchInput);
          setPage(1);
        }}
        onClear={() => {
          setSearch("");
          setSearchInput("");
          setPage(1);
        }}
        placeholder="Search servers…"
        totalCount={data?.total ?? 0}
        totalLabel="total servers"
      />

      <DataTable
        columns={columns}
        data={servers}
        isLoading={isLoading}
        isError={isError}
        onRetry={refetch}
        rowKey={(s) => s.id}
        emptyMessage={search ? "No servers found" : "No servers found"}
        emptyDescription={
          search
            ? "Try adjusting your search query."
            : "You haven’t added any servers yet. Add your first server to start managing your projects."
        }
        emptyAction={
          !search && isAdmin ? (
            <Button className="mt-2" onClick={() => setCreateOpen(true)}>
              <ServerIcon className="h-4 w-4 mr-2" />
              Add Server
            </Button>
          ) : undefined
        }
        actionsHeader={
          <Checkbox checked={isAllSelected} onCheckedChange={toggleAll} />
        }
        renderActions={(s) => (
          <div className="flex items-center justify-end gap-0.5">
            <ActionIconButton
              icon={Activity}
              label={`Refresh Telemetry for ${s.name}`}
              tooltip="Refresh telemetry"
              loading={pollTelemetry.isPending && pollTelemetry.variables === s.id}
              onClick={() => pollTelemetry.mutate(s.id)}
            />
            <ActionIconButton
              icon={Plug}
              label={`Test Connection for ${s.name}`}
              tooltip="Test connection"
              tone="primary"
              loading={testConnection.isPending && testConnection.variables === s.id}
              onClick={() => testConnection.mutate(s.id)}
            />
            <ActionIconButton
              icon={ExternalLink}
              label={`Open Panel for ${s.name}`}
              tooltip="Open control panel"
              onClick={() => void handleOpenPanel(s)}
            />
            {isAdmin && (
              <ActionIconButton
                icon={Pencil}
                label={`Edit ${s.name}`}
                tooltip="Edit server"
                onClick={() => setEditTarget(s)}
              />
            )}
            {isAdmin && (
              <ActionIconButton
                icon={Trash2}
                label={`Delete ${s.name}`}
                tooltip="Delete server"
                tone="destructive"
                onClick={() => setDeleteTarget(s)}
              />
            )}
          </div>
        )}
      />

      {totalPages > 1 && (
        <Pagination
          page={page}
          totalPages={totalPages}
          onPageChange={setPage}
        />
      )}

      <ServerFormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onSuccess={invalidate}
      />

      {editTarget && (
        <ServerFormDialog
          key={editTarget.id}
          open
          onOpenChange={(o) => !o && setEditTarget(null)}
          initial={editTarget}
          onSuccess={invalidate}
        />
      )}

      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Delete Server"
        description={`Servers with linked environments cannot be deleted. Decommission or remove their projects and environments first, then retry.`}
        confirmLabel="Delete"
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
        isPending={deleteMutation.isPending}
      />

      <AlertDialog
        open={bulkDeleteConfirmOpen}
        onOpenChange={(open) =>
          !bulkDeleteMutation.isPending && setBulkDeleteConfirmOpen(open)
        }
        title="Delete Selected Servers"
        description={`Are you sure you want to delete ${selectedIds.size} selected server(s)? Servers with linked environments cannot be deleted.`}
        confirmLabel="Delete"
        confirmVariant="destructive"
        isPending={bulkDeleteMutation.isPending}
        onConfirm={() => bulkDeleteMutation.mutate(Array.from(selectedIds))}
      />

      <BulkActionsBar
        selectedCount={selectedIds.size}
        onClear={clearSelection}
        actions={[
          {
            label: "Test Connection",
            icon: Activity,
            onClick: () => {
              bulkTestConnection.mutate(Array.from(selectedIds));
            },
          },
          {
            label: "Delete",
            icon: Trash2,
            variant: "destructive",
            onClick: () => setBulkDeleteConfirmOpen(true),
          },
        ]}
      />

      {panelCredsModal && (
        <PanelCredentialsDialog
          key={`${panelCredsModal.creds.username}-${panelCredsModal.creds.url ?? ""}`}
          open
          onOpenChange={(o) => !o && setPanelCredsModal(null)}
          serverName={panelCredsModal.serverName}
          creds={panelCredsModal.creds}
        />
      )}
    </div>
  );
}
