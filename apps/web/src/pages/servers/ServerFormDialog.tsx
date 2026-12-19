import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Plug,
  RefreshCw,
} from "lucide-react";
import { isValidPemPrivateKey } from "@bedrock-forge/shared";
import { api } from "@/lib/api-client";
import { toast } from "@/hooks/use-toast";
import type { PanelCredentials } from "@/components/servers/PanelCredentialsDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { SshHealth } from "../server-detail/types";
import type { Server } from "./types";

const serverSchema = z.object({
  name: z.string().min(1, "Name is required").max(100),
  ip_address: z.string().min(1, "IP/hostname is required"),
  ssh_port: z.coerce.number().int().min(1).max(65535).default(22),
  ssh_user: z.string().min(1, "SSH user is required").default("root"),
  ssh_private_key: z
    .string()
    .optional()
    .refine(
      (val) => !val || isValidPemPrivateKey(val),
      "SSH key must be a valid PEM/OpenSSH private key (-----BEGIN ... PRIVATE KEY-----)",
    ),
  provider: z.string().optional().or(z.literal("")),
  panel_url: z.string().optional().or(z.literal("")),
  panel_username: z.string().optional().or(z.literal("")),
  panel_password: z.string().optional(),
});

type ServerForm = z.infer<typeof serverSchema>;

export function ServerFormDialog({
  open,
  onOpenChange,
  initial,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initial?: Server;
  onSuccess: () => void;
}) {
  const qc = useQueryClient();
  const [panelExpanded, setPanelExpanded] = useState(false);
  const [advancedExpanded, setAdvancedExpanded] = useState(false);
  const [clearSshKey, setClearSshKey] = useState(false);

  useEffect(() => {
    setClearSshKey(false);
    setAdvancedExpanded(false);
  }, [open, initial?.id]);

  const sshHealthQuery = useQuery<SshHealth>({
    queryKey: ["ssh-health", initial?.id],
    enabled: Boolean(open && initial?.id && advancedExpanded),
    queryFn: () => api.get<SshHealth>(`/servers/${initial!.id}/ssh-health`),
    retry: false,
  });

  const testConnectionMutation = useMutation({
    mutationFn: () =>
      api.post<{
        success: boolean;
        message: string;
        cyberpanelVersion?: string;
      }>(`/servers/${initial!.id}/test-connection`, {}),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ["server", String(initial!.id)] });
      void qc.invalidateQueries({ queryKey: ["servers"] });
      void qc.invalidateQueries({ queryKey: ["ssh-health", initial!.id] });
      if (!res.success) {
        toast({
          title: "Server is unreachable",
          description: res.message || "SSH connection test failed.",
          variant: "destructive",
        });
        return;
      }
      toast({
        title: res.cyberpanelVersion
          ? `Server is reachable · CyberPanel ${res.cyberpanelVersion}`
          : "Server is reachable",
      });
    },
    onError: (err) =>
      toast({
        title: "Connection test failed",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      }),
  });

  const testPingMutation = useMutation({
    mutationFn: () =>
      api.post<{ latencyMs: number; success: boolean; message: string }>(
        `/servers/${initial!.id}/test-ping`,
        {},
      ),
    onSuccess: (res) => {
      if (res.success) {
        toast({ title: `Ping: ${res.latencyMs}ms` });
      } else {
        toast({
          title: "Ping failed",
          description: res.message,
          variant: "destructive",
        });
      }
    },
    onError: (err) =>
      toast({
        title: "Ping error",
        description: err instanceof Error ? err.message : "Unreachable",
        variant: "destructive",
      }),
  });

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ServerForm>({
    resolver: zodResolver(serverSchema),
    defaultValues: {
      name: initial?.name ?? "",
      ip_address: initial?.ip_address ?? "",
      ssh_port: initial?.ssh_port ?? 22,
      ssh_user: initial?.ssh_user ?? "root",
      provider: initial?.provider ?? "",
      ssh_private_key: "",
      panel_url: "",
      panel_username: "",
      panel_password: "",
    },
  });

  useQuery({
    queryKey: ["server-cyberpanel", initial?.id],
    enabled: !!initial?.id,
    queryFn: async () => {
      try {
        const data = await api.get<PanelCredentials>(
          `/servers/${initial!.id}/cyberpanel/credentials`,
        );
        if (data) {
          reset((prev) => ({
            ...prev,
            panel_url: data.url ?? "",
            panel_username: data.username ?? "",
            panel_password: "",
          }));
          if (data.url || data.username) setPanelExpanded(true);
        }
      } catch {
        // No credentials stored yet
      }
      return null;
    },
  });

  async function onSubmit(data: ServerForm) {
    try {
      const payload: Record<string, unknown> = {
        name: data.name,
        ip_address: data.ip_address,
        ssh_port: data.ssh_port,
        ssh_user: data.ssh_user,
        provider: data.provider || undefined,
      };
      if (data.ssh_private_key) {
        payload.ssh_private_key = data.ssh_private_key;
      } else if (initial && clearSshKey) {
        payload.ssh_private_key = "";
      }
      let serverId: number;
      if (initial) {
        await api.put(`/servers/${initial.id}`, payload);
        serverId = initial.id;
        toast({ title: "Server updated" });
      } else {
        const created = await api.post<{ id: number }>("/servers", payload);
        serverId = created.id;
        toast({ title: "Server created" });
      }
      const hasPanelCreds =
        (data.panel_url && data.panel_url.trim()) ||
        (data.panel_username && data.panel_username.trim()) ||
        (data.panel_password && data.panel_password.trim());
      if (hasPanelCreds) {
        const panelPayload: Record<string, string> = {};
        if (data.panel_url) panelPayload.url = data.panel_url.trim();
        if (data.panel_username)
          panelPayload.username = data.panel_username.trim();
        if (data.panel_password)
          panelPayload.password = data.panel_password.trim();
        try {
          await api.put(
            `/servers/${serverId}/cyberpanel/credentials`,
            panelPayload,
          );
        } catch {
          toast({
            title: "Panel credentials could not be saved",
            variant: "destructive",
          });
        }
      }
      reset();
      onSuccess();
      onOpenChange(false);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Save failed. Please try again.";
      setError("root", { message });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{initial ? "Edit Server" : "New Server"}</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="s-name">Name *</Label>
            <Input
              id="s-name"
              {...register("name")}
              placeholder="Production Web 01"
            />
            {errors.name && (
              <p className="text-xs text-destructive">{errors.name.message}</p>
            )}
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2 space-y-1">
              <Label htmlFor="s-ip">IP / Hostname *</Label>
              <Input
                id="s-ip"
                {...register("ip_address")}
                placeholder="192.168.1.100"
                className="font-mono"
              />
              {errors.ip_address && (
                <p className="text-xs text-destructive">
                  {errors.ip_address.message}
                </p>
              )}
            </div>
            <div className="space-y-1">
              <Label htmlFor="s-port">SSH Port</Label>
              <Input
                id="s-port"
                type="number"
                {...register("ssh_port")}
                placeholder="22"
                className="font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="s-user">SSH User *</Label>
              <Input
                id="s-user"
                {...register("ssh_user")}
                placeholder="root"
                className="font-mono"
              />
              {errors.ssh_user && (
                <p className="text-xs text-destructive">
                  {errors.ssh_user.message}
                </p>
              )}
            </div>
            <div className="space-y-1">
              <Label htmlFor="s-provider">Provider</Label>
              <Input
                id="s-provider"
                {...register("provider")}
                placeholder="DigitalOcean, AWS…"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="s-key">
              SSH Private Key
              {initial && (
                <span className="ml-1 text-muted-foreground font-normal">
                  (leave blank to keep current)
                </span>
              )}
            </Label>
            <Textarea
              id="s-key"
              {...register("ssh_private_key")}
              rows={6}
              disabled={clearSshKey}
              placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
              className="font-mono resize-y"
            />
            {errors.ssh_private_key && (
              <p className="text-xs text-destructive">
                {errors.ssh_private_key.message}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              Leave blank to use the global SSH key configured in Settings.
            </p>
            {initial && (
              <label className="flex items-center gap-2 text-xs text-muted-foreground pt-1 cursor-pointer">
                <Checkbox
                  checked={clearSshKey}
                  onCheckedChange={(checked) => setClearSshKey(checked === true)}
                />
                <span>
                  Clear stored per-server SSH key (fall back to global key)
                </span>
              </label>
            )}
          </div>

          <div className="border rounded-lg">
            <button
              type="button"
              className="flex items-center justify-between w-full px-3 py-2.5 text-sm font-medium text-left hover:bg-muted/40 transition-colors rounded-lg"
              onClick={() => setPanelExpanded((v) => !v)}
            >
              <span>
                Panel Credentials{" "}
                <span className="font-normal text-muted-foreground">
                  (CyberPanel, etc.)
                </span>
              </span>
              {panelExpanded ? (
                <ChevronUp className="h-4 w-4 text-muted-foreground" />
              ) : (
                <ChevronDown className="h-4 w-4 text-muted-foreground" />
              )}
            </button>
            {panelExpanded && (
              <div className="px-3 pb-3 space-y-3 border-t pt-3">
                <div className="space-y-1">
                  <Label htmlFor="s-panel-url">Panel URL</Label>
                  <Input
                    id="s-panel-url"
                    {...register("panel_url")}
                    placeholder="https://cp.example.com:8090"
                    className="font-mono"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="s-panel-user">Username</Label>
                    <Input
                      id="s-panel-user"
                      {...register("panel_username")}
                      placeholder="admin"
                      autoComplete="off"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="s-panel-pass">
                      Password
                      {initial && (
                        <span className="ml-1 text-xs text-muted-foreground font-normal">
                          (leave blank to keep)
                        </span>
                      )}
                    </Label>
                    <Input
                      id="s-panel-pass"
                      type="password"
                      {...register("panel_password")}
                      placeholder="••••••••"
                      autoComplete="new-password"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {initial && (
            <div className="border rounded-lg">
              <button
                type="button"
                className="flex items-center justify-between w-full px-3 py-2.5 text-sm font-medium text-left hover:bg-muted/40 transition-colors rounded-lg"
                onClick={() => setAdvancedExpanded((v) => !v)}
              >
                <span>Advanced &amp; SSH Pool</span>
                {advancedExpanded ? (
                  <ChevronUp className="h-4 w-4 text-muted-foreground" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-muted-foreground" />
                )}
              </button>
              {advancedExpanded && (
                <div className="px-3 pb-3 space-y-3 border-t pt-3 text-xs">
                  {sshHealthQuery.data ? (
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div className="flex items-center gap-3 font-mono">
                        <span>Active {sshHealthQuery.data.active}</span>
                        <span>Idle {sshHealthQuery.data.idle}</span>
                        <span>Max {sshHealthQuery.data.maxConnections}</span>
                      </div>
                      <Badge
                        variant={
                          sshHealthQuery.data.status === "healthy"
                            ? "success"
                            : sshHealthQuery.data.status === "busy"
                              ? "warning"
                              : "secondary"
                        }
                        className="text-xs"
                      >
                        {sshHealthQuery.data.status}
                      </Badge>
                    </div>
                  ) : (
                    <p className="text-muted-foreground">
                      {sshHealthQuery.isLoading
                        ? "Checking SSH pool…"
                        : "SSH pool metrics unavailable."}
                    </p>
                  )}

                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
                      disabled={testPingMutation.isPending}
                      onClick={() => testPingMutation.mutate()}
                    >
                      <Activity className="h-3.5 w-3.5 mr-1.5" />
                      {testPingMutation.isPending ? "Pinging…" : "Test Ping"}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {errors.root?.message && (
            <p role="alert" className="text-sm text-destructive">
              {errors.root.message}
            </p>
          )}
          <DialogFooter className="gap-2 sm:justify-between">
            <div>
              {initial && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={testConnectionMutation.isPending}
                  onClick={() => testConnectionMutation.mutate()}
                >
                  {testConnectionMutation.isPending ? (
                    <RefreshCw className="h-4 w-4 mr-1.5 animate-spin" />
                  ) : (
                    <Plug className="h-4 w-4 mr-1.5" />
                  )}
                  Test Connection
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2 justify-end">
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
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
