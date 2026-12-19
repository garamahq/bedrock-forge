import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  BellOff,
  CheckCircle2,
  FlaskConical,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { api } from "@/lib/api-client";
import { toast } from "@/hooks/use-toast";
import { ActionIconButton } from "@/components/ui/action-icon-button";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable, PageHeader, type Column } from "@/components/crud";
import { ChannelFormDialog } from "./notifications/ChannelFormDialog";
import { DeliveryLogsSection } from "./notifications/DeliveryLogsSection";
import {
  formatChannelType,
  type NotificationChannel,
  type NotificationLog,
} from "./notifications/types";

export function NotificationsPage({
  embedded = false,
}: {
  /** Omit outer PageHeader when rendered inside Settings -> Integrations. */
  embedded?: boolean;
}) {
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<NotificationChannel | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<NotificationChannel | null>(
    null,
  );
  const [testingId, setTestingId] = useState<number | null>(null);
  const [logPage, setLogPage] = useState(1);

  const {
    data: channels = [],
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["notification-channels"],
    queryFn: () => api.get<NotificationChannel[]>("/notifications/channels"),
  });

  const { data: logs = [] } = useQuery({
    queryKey: ["notification-logs"],
    queryFn: () => api.get<NotificationLog[]>("/notifications/logs"),
    refetchInterval: 30_000,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/notifications/channels/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["notification-channels"] });
      setDeleteTarget(null);
      toast({ title: "Channel deleted" });
    },
    onError: () => toast({ title: "Delete failed", variant: "destructive" }),
  });

  const syncRecommendedMutation = useMutation({
    mutationFn: (id: number) =>
      api.post<{ added_count: number }>(
        `/notifications/channels/${id}/sync-recommended`,
        {},
      ),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ["notification-channels"] });
      toast({
        title:
          res.added_count > 0
            ? `Added ${res.added_count} recommended security & server events`
            : "Channel already has all recommended events",
      });
    },
    onError: () =>
      toast({
        title: "Failed to sync recommended events",
        variant: "destructive",
      }),
  });

  async function testChannel(id: number) {
    setTestingId(id);
    try {
      const { ok, message } = await api.post<{
        ok: boolean;
        message?: string;
      }>(`/notifications/channels/${id}/test`, {});
      void qc.invalidateQueries({ queryKey: ["notification-channels"] });
      void qc.invalidateQueries({ queryKey: ["notification-logs"] });
      if (ok) {
        toast({ title: "Test message sent" });
      } else {
        toast({ title: `Test failed: ${message}`, variant: "destructive" });
      }
    } catch {
      toast({ title: "Test failed", variant: "destructive" });
    } finally {
      setTestingId(null);
    }
  }

  function invalidate() {
    void qc.invalidateQueries({ queryKey: ["notification-channels"] });
  }

  const columns: Column<NotificationChannel>[] = [
    {
      header: "Name",
      render: (c) => (
        <div className="flex items-center gap-2">
          {c.active ? (
            <Bell className="h-4 w-4 text-primary" />
          ) : (
            <BellOff className="h-4 w-4 text-muted-foreground" />
          )}
          <span className="font-medium">{c.name}</span>
        </div>
      ),
    },
    {
      header: "Type",
      render: (c) => (
        <Badge
          variant={c.type === "telegram" ? "default" : "secondary"}
          className="capitalize"
        >
          {formatChannelType(c.type)}
        </Badge>
      ),
    },
    {
      header: "Destination",
      render: (c) => (
        <span className="font-mono text-xs text-muted-foreground">
          {c.type === "telegram"
            ? c.telegram_chat_id
              ? `${c.telegram_chat_id}${c.telegram_thread_id ? ` (topic #${c.telegram_thread_id})` : ""}`
              : "—"
            : c.type === "google_chat"
              ? c.has_webhook
                ? "Webhook configured"
                : "—"
              : c.type === "webhook" || c.type === "discord"
                ? c.has_webhook_url
                  ? "URL configured"
                  : "—"
                : (c.slack_channel_id ?? "—")}
        </span>
      ),
    },
    {
      header: "Credentials",
      render: (c) => {
        const ok =
          c.type === "telegram"
            ? Boolean(c.has_telegram_token)
            : c.type === "google_chat"
              ? c.has_webhook
              : c.type === "webhook" || c.type === "discord"
                ? c.has_webhook_url
                : c.has_token;
        return ok ? (
          <CheckCircle2 className="h-4 w-4 text-success" />
        ) : (
          <XCircle className="h-4 w-4 text-muted-foreground" />
        );
      },
    },
    {
      header: "Events",
      render: (c) => {
        const missingCount =
          c.delivery_health?.missing_recommended_events.length ?? 0;
        return (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-sm text-muted-foreground">
              {c.events.length} event{c.events.length !== 1 ? "s" : ""}
            </span>
            {missingCount > 0 && (
              <Badge variant="warning" className="text-xs px-1.5 py-0">
                -{missingCount} rec
              </Badge>
            )}
          </div>
        );
      },
    },
    {
      header: "Delivery (24h)",
      render: (c) => {
        const h = c.delivery_health;
        if (!h || h.status === "idle") {
          return <span className="text-xs text-muted-foreground">Idle</span>;
        }
        const variant =
          h.status === "healthy"
            ? "success"
            : h.status === "degraded"
              ? "warning"
              : "destructive";
        return (
          <div
            className="flex flex-col gap-0.5"
            title={h.last_error ?? undefined}
          >
            <Badge variant={variant} className="w-fit text-xs">
              {h.sent_24h} sent
              {h.failed_24h > 0 ? ` · ${h.failed_24h} failed` : ""}
            </Badge>
          </div>
        );
      },
    },
    {
      header: "Status",
      render: (c) => (
        <StatusBadge
          status={c.active ? "online" : "inactive"}
          label={c.active ? "Active" : "Inactive"}
        />
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {embedded ? (
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-foreground">
            Notification Channels
          </h3>
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4 mr-1.5" />
            New Channel
          </Button>
        </div>
      ) : (
        <PageHeader
          title="Notification Channels"
          icon={<Bell className="h-4 w-4" />}
          onCreate={() => setCreateOpen(true)}
          createLabel="New Channel"
        />
      )}

      <DataTable
        columns={columns}
        data={channels}
        isLoading={isLoading}
        isError={isError}
        onRetry={refetch}
        rowKey={(c) => c.id}
        emptyMessage="No notification channels configured yet."
        renderActions={(channel) => (
          <div className="flex items-center justify-end gap-0.5">
            <ActionIconButton
              icon={FlaskConical}
              label={`Test ${channel.name}`}
              tooltip={
                testingId === channel.id ? "Testing…" : "Send test notification"
              }
              tone="primary"
              disabled={testingId === channel.id}
              onClick={() => void testChannel(channel.id)}
            />
            {(channel.delivery_health?.missing_recommended_events.length ?? 0) >
              0 && (
              <ActionIconButton
                icon={ShieldCheck}
                label={`Sync recommended events for ${channel.name}`}
                tooltip="Sync recommended events"
                tone="success"
                disabled={syncRecommendedMutation.isPending}
                onClick={() => syncRecommendedMutation.mutate(channel.id)}
              />
            )}
            <ActionIconButton
              icon={Pencil}
              label={`Edit ${channel.name}`}
              tooltip="Edit channel"
              onClick={() => setEditTarget(channel)}
            />
            <ActionIconButton
              icon={Trash2}
              label={`Delete ${channel.name}`}
              tooltip="Delete channel"
              tone="destructive"
              onClick={() => setDeleteTarget(channel)}
            />
          </div>
        )}
      />

      <DeliveryLogsSection
        logs={logs}
        page={logPage}
        onPageChange={setLogPage}
      />

      <ChannelFormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onSuccess={invalidate}
      />

      {editTarget && (
        <ChannelFormDialog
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
        title="Delete Channel"
        description={`"${deleteTarget?.name}" will be permanently deleted.`}
        confirmLabel="Delete"
        onConfirm={() =>
          deleteTarget && deleteMutation.mutate(deleteTarget.id)
        }
        isPending={deleteMutation.isPending}
      />
    </div>
  );
}
