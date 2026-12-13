import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  MoreHorizontal,
  Pencil,
  Trash2,
  Bell,
  BellOff,
  FlaskConical,
  CheckCircle2,
  XCircle,
} from "lucide-react";
import { api } from "@/lib/api-client";
import { toast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { Separator } from "@/components/ui/separator";
import { AlertDialog } from "@/components/ui/alert-dialog";
import {
  PageHeader,
  DataTable,
  Pagination,
  type Column,
} from "@/components/crud";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

// ── Event catalogue ───────────────────────────────────────────────────────────

const EVENT_GROUPS: Record<string, string[]> = {
  Jobs: [
    "backup.completed",
    "backup.failed",
    "plugin-scan.completed",
    "sync.completed",
    "sync.failed",
    "plugin-update.completed",
    "plugin-update.failed",
  ],
  Monitoring: [
    "monitor.down",
    "monitor.up",
    "monitor.ssl_expiry",
    "monitor.dns_failed",
    "monitor.keyword_missing",
  ],
  Billing: ["invoice.created", "invoice.overdue"],
  Users: ["user.registered", "user.login"],
  Servers: ["server.created", "server.deleted"],
  Reports: ["report.weekly"],
  Security: [
    "security.critical_found",
    "security.high_found",
    "security.scan_completed",
    "security.attack_detected",
    "security.ssh_login",
    "security.ssh_failed_login_spike",
    "security.file_changes",
    "config.drift_detected",
  ],
};

const ALL_EVENTS = Object.values(EVENT_GROUPS).flat();

// ── Types ─────────────────────────────────────────────────────────────────────

interface NotificationChannel {
  id: number;
  name: string;
  type: "slack" | "google_chat" | "webhook" | "discord";
  slack_channel_id: string | null;
  has_token: boolean;
  has_webhook: boolean;
  has_webhook_url: boolean;
  events: string[];
  active: boolean;
  created_at: string;
}

interface NotificationLog {
  id: number;
  event_type: string;
  status: "sent" | "failed";
  error: string | null;
  created_at: string;
  channel: { name: string } | null;
}

// ── Channel Form ──────────────────────────────────────────────────────────────

const channelSchema = z
  .object({
    name: z.string().min(1, "Required").max(100),
    type: z.enum(["google_chat", "slack", "webhook", "discord"]),
    slack_bot_token: z.string().optional().or(z.literal("")),
    slack_channel_id: z.string().max(100).optional().or(z.literal("")),
    google_chat_webhook_url: z.string().max(2000).optional().or(z.literal("")),
    webhook_url: z.string().max(2000).optional().or(z.literal("")),
    webhook_secret: z.string().max(500).optional().or(z.literal("")),
    events: z.array(z.string()).min(1, "Pick at least one event"),
    active: z.boolean().default(true),
  })
  .superRefine((data, ctx) => {
    if (data.type === "slack" && !data.slack_channel_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["slack_channel_id"],
        message: "Slack channel ID is required",
      });
    }
    if ((data.type === "webhook" || data.type === "discord") && !data.webhook_url) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["webhook_url"],
        message: "Webhook URL is required",
      });
    }
  });
type ChannelForm = z.infer<typeof channelSchema>;

function ChannelFormDialog({
  open,
  onOpenChange,
  initial,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initial?: NotificationChannel;
  onSuccess: () => void;
}) {
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ChannelForm>({
    resolver: zodResolver(channelSchema),
    defaultValues: {
      name: initial?.name ?? "",
      type: initial?.type ?? "google_chat",
      slack_bot_token: "",
      slack_channel_id: initial?.slack_channel_id ?? "",
      google_chat_webhook_url: "",
      webhook_url: "",
      webhook_secret: "",
      events: initial?.events ?? [],
      active: initial?.active ?? true,
    },
  });

  const selectedEvents = watch("events");
  const selectedType = watch("type");

  function toggleEvent(ev: string) {
    const cur = selectedEvents ?? [];
    setValue(
      "events",
      cur.includes(ev) ? cur.filter((e) => e !== ev) : [...cur, ev],
      { shouldValidate: true },
    );
  }

  function toggleGroup(groupEvents: string[]) {
    const cur = selectedEvents ?? [];
    const allSelected = groupEvents.every((e) => cur.includes(e));
    if (allSelected) {
      setValue(
        "events",
        cur.filter((e) => !groupEvents.includes(e)),
        { shouldValidate: true },
      );
    } else {
      const merged = Array.from(new Set([...cur, ...groupEvents]));
      setValue("events", merged, { shouldValidate: true });
    }
  }

  function selectAll() {
    setValue("events", ALL_EVENTS, { shouldValidate: true });
  }

  async function onSubmit(data: ChannelForm) {
    try {
      if (
        data.type === "google_chat" &&
        !data.google_chat_webhook_url &&
        (!initial || !initial.has_webhook || initial.type !== "google_chat")
      ) {
        setError("google_chat_webhook_url", {
          message: "Google Chat webhook URL is required",
        });
        return;
      }
      if (
        data.type === "slack" &&
        !data.slack_bot_token &&
        (!initial || !initial.has_token || initial.type !== "slack")
      ) {
        setError("slack_bot_token", {
          message: "Slack bot token is required",
        });
        return;
      }
      if (
        (data.type === "webhook" || data.type === "discord") &&
        !data.webhook_url &&
        (!initial || !initial.has_webhook_url || initial.type !== data.type)
      ) {
        setError("webhook_url", {
          message: "Webhook URL is required",
        });
        return;
      }

      const payload: Record<string, unknown> = {
        name: data.name,
        type: data.type,
        slack_channel_id: data.slack_channel_id || undefined,
        google_chat_webhook_url: data.google_chat_webhook_url || undefined,
        webhook_url: data.webhook_url || undefined,
        webhook_secret: data.webhook_secret || undefined,
        events: data.events,
        active: data.active,
      };
      if (data.slack_bot_token)
        payload["slack_bot_token"] = data.slack_bot_token;

      if (initial) {
        await api.put(`/notifications/channels/${initial.id}`, payload);
        toast({ title: "Channel updated" });
      } else {
        await api.post("/notifications/channels", payload);
        toast({ title: "Channel created" });
      }
      reset();
      onSuccess();
      onOpenChange(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Save failed";
      setError("root", { message });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {initial ? "Edit Channel" : "New Messaging Channel"}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="space-y-1">
            <Label>Provider *</Label>
            <Select
              value={selectedType}
              onValueChange={(v) =>
                setValue("type", v as ChannelForm["type"], {
                  shouldValidate: true,
                })
              }
            >
              <SelectTrigger>
                <SelectValue placeholder="Select provider" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="google_chat">Google Chat</SelectItem>
                <SelectItem value="slack">Slack</SelectItem>
                <SelectItem value="discord">Discord</SelectItem>
                <SelectItem value="webhook">Generic Webhook</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label htmlFor="nc-name">Channel Name *</Label>
            <Input
              id="nc-name"
              {...register("name")}
              placeholder="Production Alerts"
            />
            {errors.name && (
              <p className="text-xs text-destructive">{errors.name.message}</p>
            )}
          </div>

          {selectedType === "google_chat" && (
            <div className="space-y-1">
              <Label htmlFor="nc-google-chat-webhook">
                Google Chat Webhook URL{" "}
                {initial?.has_webhook ? "(leave blank to keep existing)" : "*"}
              </Label>
              <Input
                id="nc-google-chat-webhook"
                type="password"
                {...register("google_chat_webhook_url")}
                placeholder="https://chat.googleapis.com/v1/spaces/..."
                autoComplete="off"
              />
              {errors.google_chat_webhook_url && (
                <p className="text-xs text-destructive">
                  {errors.google_chat_webhook_url.message}
                </p>
              )}
            </div>
          )}

          {selectedType === "slack" && (
            <>
              <div className="space-y-1">
                <Label htmlFor="nc-token">
                  Bot Token{" "}
                  {initial?.has_token ? "(leave blank to keep existing)" : "*"}
                </Label>
                <Input
                  id="nc-token"
                  type="password"
                  {...register("slack_bot_token")}
                  placeholder="xoxb-••••••••••••••••••••••••"
                  autoComplete="off"
                />
                {errors.slack_bot_token && (
                  <p className="text-xs text-destructive">
                    {errors.slack_bot_token.message}
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <Label htmlFor="nc-channel">Slack Channel ID *</Label>
                <Input
                  id="nc-channel"
                  {...register("slack_channel_id")}
                  placeholder="C0XXXXXXXXX"
                />
                {errors.slack_channel_id && (
                  <p className="text-xs text-destructive">
                    {errors.slack_channel_id.message}
                  </p>
                )}
              </div>
            </>
          )}

          {(selectedType === "webhook" || selectedType === "discord") && (
            <>
              <div className="space-y-1">
                <Label htmlFor="nc-webhook-url">
                  {selectedType === "discord" ? "Discord Webhook URL" : "Webhook URL"}{" "}
                  {initial?.has_webhook_url ? "(leave blank to keep existing)" : "*"}
                </Label>
                <Input
                  id="nc-webhook-url"
                  type="text"
                  {...register("webhook_url")}
                  placeholder={
                    selectedType === "discord"
                      ? "https://discord.com/api/webhooks/..."
                      : "https://your-api.com/webhooks"
                  }
                  autoComplete="off"
                />
                {errors.webhook_url && (
                  <p className="text-xs text-destructive">
                    {errors.webhook_url.message}
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <Label htmlFor="nc-webhook-secret">
                  HMAC Signing Secret (Optional)
                </Label>
                <Input
                  id="nc-webhook-secret"
                  type="password"
                  {...register("webhook_secret")}
                  placeholder="Secret key for X-Forge-Signature header validation"
                  autoComplete="off"
                />
                {errors.webhook_secret && (
                  <p className="text-xs text-destructive">
                    {errors.webhook_secret.message}
                  </p>
                )}
              </div>
            </>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Events *</Label>
              <button
                type="button"
                onClick={selectAll}
                className="text-xs text-muted-foreground hover:text-foreground underline"
              >
                Select all
              </button>
            </div>

            {Object.entries(EVENT_GROUPS).map(([group, events]) => {
              const allSelected = events.every((e) =>
                selectedEvents?.includes(e),
              );
              return (
                <div key={group} className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id={`nc-group-${group}`}
                      checked={allSelected}
                      onCheckedChange={() => toggleGroup(events)}
                    />
                    <Label
                      htmlFor={`nc-group-${group}`}
                      className="text-sm font-medium cursor-pointer"
                    >
                      {group}
                    </Label>
                  </div>
                  <div className="pl-6 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {events.map((ev) => (
                      <div key={ev} className="flex items-center gap-2 min-w-0">
                        <Checkbox
                          id={`nc-ev-${ev}`}
                          checked={selectedEvents?.includes(ev) ?? false}
                          onCheckedChange={() => toggleEvent(ev)}
                        />
                        <Label
                          htmlFor={`nc-ev-${ev}`}
                          className="text-xs text-muted-foreground font-mono truncate cursor-pointer"
                        >
                          {ev}
                        </Label>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
            {errors.events && (
              <p className="text-xs text-destructive">
                {errors.events.message}
              </p>
            )}
          </div>

          <div className="flex items-center gap-3">
            <Switch
              id="nc-active"
              checked={watch("active")}
              onCheckedChange={(v) => setValue("active", v)}
            />
            <Label htmlFor="nc-active">Active</Label>
          </div>

          {errors.root && (
            <p className="text-xs text-destructive" role="alert">
              {errors.root.message}
            </p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Saving…" : initial ? "Update" : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export function NotificationsPage() {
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
  const LOG_PAGE_SIZE = 15;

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
      qc.invalidateQueries({ queryKey: ["notification-channels"] });
      setDeleteTarget(null);
      toast({ title: "Channel deleted" });
    },
    onError: () => toast({ title: "Delete failed", variant: "destructive" }),
  });

  async function testChannel(id: number) {
    setTestingId(id);
    try {
      const { ok, message } = await api.post<{ ok: boolean; message?: string }>(
        `/notifications/channels/${id}/test`,
        {},
      );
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
    qc.invalidateQueries({ queryKey: ["notification-channels"] });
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
        <Badge variant="secondary" className="capitalize">
          {c.type === "google_chat"
            ? "Google Chat"
            : c.type === "discord"
            ? "Discord"
            : c.type === "webhook"
            ? "Webhook"
            : "Slack"}
        </Badge>
      ),
    },
    {
      header: "Destination",
      render: (c) => (
        <span className="font-mono text-xs text-muted-foreground">
          {c.type === "google_chat"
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
      render: (c) =>
        c.type === "google_chat" ? (
          c.has_webhook ? (
            <CheckCircle2 className="h-4 w-4 text-success" />
          ) : (
            <XCircle className="h-4 w-4 text-muted-foreground" />
          )
        ) : c.type === "webhook" || c.type === "discord" ? (
          c.has_webhook_url ? (
            <CheckCircle2 className="h-4 w-4 text-success" />
          ) : (
            <XCircle className="h-4 w-4 text-muted-foreground" />
          )
        ) : c.has_token ? (
          <CheckCircle2 className="h-4 w-4 text-success" />
        ) : (
          <XCircle className="h-4 w-4 text-muted-foreground" />
        ),
    },
    {
      header: "Events",
      render: (c) => (
        <span className="text-sm text-muted-foreground">
          {c.events.length} event{c.events.length !== 1 ? "s" : ""}
        </span>
      ),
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
      <PageHeader
        title="Notification Channels"
        description="Configure outbound alert destinations and review dispatch history."
        icon={<Bell className="h-4 w-4" />}
        onCreate={() => setCreateOpen(true)}
        createLabel="New Channel"
      />

      <DataTable
        columns={columns}
        data={channels}
        isLoading={isLoading}
        isError={isError}
        onRetry={refetch}
        rowKey={(c) => c.id}
        emptyMessage="No channels configured yet."
        renderActions={(channel) => (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                aria-label={`Actions for ${channel.name}`}
              >
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onClick={() => testChannel(channel.id)}
                disabled={testingId === channel.id}
              >
                <FlaskConical className="h-4 w-4 mr-2" />
                {testingId === channel.id ? "Testing…" : "Test"}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setEditTarget(channel)}>
                <Pencil className="h-4 w-4 mr-2" />
                Edit
              </DropdownMenuItem>
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onClick={() => setDeleteTarget(channel)}
              >
                <Trash2 className="h-4 w-4 mr-2" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      />

      {/* Recent Logs */}
      {logs.length > 0 && (
        <div>
          <Separator className="mb-4" />
          <h2 className="text-base font-semibold mb-3">Recent Dispatch Logs</h2>
          <div className="rounded-xl border border-border/75 bg-card overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-border/60 bg-muted/45">
                  <tr>
                    <th className="px-4 py-2.5 text-left text-xs font-semibold text-muted-foreground">
                      Channel
                    </th>
                    <th className="px-4 py-2.5 text-left text-xs font-semibold text-muted-foreground">
                      Event
                    </th>
                    <th className="px-4 py-2.5 text-left text-xs font-semibold text-muted-foreground">
                      Status
                    </th>
                    <th className="px-4 py-2.5 text-left text-xs font-semibold text-muted-foreground">
                      Error
                    </th>
                    <th className="px-4 py-2.5 text-left text-xs font-semibold text-muted-foreground">
                      Time
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/40">
                {logs
                  .slice((logPage - 1) * LOG_PAGE_SIZE, logPage * LOG_PAGE_SIZE)
                  .map((log) => (
                    <tr
                      key={log.id}
                      className="hover:bg-muted/30 transition-colors"
                    >
                      <td className="px-4 py-2 text-muted-foreground">
                        {log.channel?.name ?? "—"}
                      </td>
                      <td className="px-4 py-2 font-mono text-xs">
                        {log.event_type}
                      </td>
                      <td className="px-4 py-2">
                        {log.status === "sent" ? (
                          <CheckCircle2 className="h-4 w-4 text-success" />
                        ) : (
                          <XCircle className="h-4 w-4 text-destructive" />
                        )}
                      </td>
                      <td className="px-4 py-2 text-xs text-muted-foreground truncate max-w-xs">
                        {log.error ?? "—"}
                      </td>
                      <td className="px-4 py-2 text-muted-foreground text-xs">
                        {new Date(log.created_at).toLocaleString()}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
            </div>
          </div>
          <div className="mt-3">
            <Pagination
              page={logPage}
              totalPages={Math.ceil(logs.length / LOG_PAGE_SIZE)}
              onPageChange={setLogPage}
            />
          </div>
        </div>
      )}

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
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
        isPending={deleteMutation.isPending}
      />
    </div>
  );
}
