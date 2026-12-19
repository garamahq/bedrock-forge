import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ExternalLink,
  History,
  Pencil,
  Plug,
  RefreshCw,
  Server as ServerIcon,
  Terminal,
} from "lucide-react";
import { ActionIconButton } from "@/components/ui/action-icon-button";
import { ResourceActivityFeed } from "@/components/ResourceActivityFeed";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/hooks/use-toast";
import { useAuthStore } from "@/store/auth.store";
import {
  PanelCredentialsDialog,
  type PanelCredentials,
} from "@/components/servers/PanelCredentialsDialog";
import { ServerFormDialog } from "./servers/ServerFormDialog";
import { ServerEnvironmentsTab } from "./server-detail/components/ServerEnvironmentsTab";
import { ServerOverviewTab } from "./server-detail/components/ServerOverviewTab";
import {
  useServerDetailQuery,
  useTestServerConnectionMutation,
} from "./server-detail/hooks";
import { serverDetailApi } from "./server-detail/api";
import {
  fmtUptime,
  parseCyberPanelVersion,
  SERVER_STATUS_VARIANT,
} from "./server-detail/utils";

export function ServerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const isAdmin = useAuthStore(
    (s) => s.user?.roles?.includes("admin") ?? false,
  );
  const [editOpen, setEditOpen] = useState(false);
  const [credsDialogOpen, setCredsDialogOpen] = useState(false);
  const [creds, setCreds] = useState<PanelCredentials | null>(null);

  const serverNumericId = Number(id);
  const { data: server, isLoading, isError } = useServerDetailQuery(id);
  const testConnection = useTestServerConnectionMutation(id);
  const isRefreshingStats =
    useIsFetching({ queryKey: ["server-stats", serverNumericId] }) > 0;

  async function handleRefreshTelemetry() {
    if (!Number.isFinite(serverNumericId)) return;
    await qc.refetchQueries({ queryKey: ["server-stats", serverNumericId] });
    void qc.invalidateQueries({ queryKey: ["server", id] });
    void qc.invalidateQueries({
      queryKey: ["server-metrics", serverNumericId],
    });
  }

  async function handleOpenPanel() {
    if (!id) return;
    try {
      const credsData = await serverDetailApi.getPanelCredentials(id);
      setCreds(credsData);
      setCredsDialogOpen(true);
      if (credsData?.password) {
        try {
          await navigator.clipboard.writeText(credsData.password);
        } catch {
          // clipboard unavailable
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

  if (isLoading) {
    return (
      <div className="space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-2">
            <Skeleton className="h-8 w-56" />
            <Skeleton className="h-4 w-80" />
          </div>
          <Skeleton className="h-9 w-48" />
        </div>
        <Skeleton className="h-10 w-full rounded-lg" />
        <Skeleton className="h-48 w-full rounded-lg" />
      </div>
    );
  }

  if (isError || !server) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <ServerIcon className="h-12 w-12 text-muted-foreground mb-4" />
        <h2 className="text-lg font-semibold mb-1">Server not found</h2>
        <p className="text-muted-foreground text-sm mb-4">
          This server may have been deleted or you don&apos;t have access.
        </p>
        <Button variant="outline" onClick={() => navigate("/servers")}>
          <ArrowLeft className="h-4 w-4 mr-1.5" />
          Back to Servers
        </Button>
      </div>
    );
  }

  const cyberPanelVersion = parseCyberPanelVersion(server.cyberpanel_version);
  const envCount = server.environments?.length ?? 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
              {server.name}
            </h1>
            <Badge
              variant={SERVER_STATUS_VARIANT[server.status] ?? "secondary"}
              className="text-xs capitalize"
            >
              {server.status}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 font-mono text-foreground/85">
              <Terminal className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              {server.ssh_user}@{server.ip_address}:{server.ssh_port}
            </span>
            {server.os_name && <span>· {server.os_name}</span>}
            {server.kernel_version && (
              <span className="font-mono">· Kernel {server.kernel_version}</span>
            )}
            {server.uptime_seconds !== null &&
              server.uptime_seconds !== undefined && (
                <span className="tabular-nums">
                  · up {fmtUptime(server.uptime_seconds)}
                </span>
              )}
            {cyberPanelVersion && (
              <span>· CyberPanel {cyberPanelVersion}</span>
            )}
            {server.ols_version && (
              <span className="font-mono">· OLS {server.ols_version}</span>
            )}
            {server.provider && <span>· {server.provider}</span>}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={() => testConnection.mutate()}
            disabled={testConnection.isPending}
          >
            {testConnection.isPending ? (
              <RefreshCw className="h-3.5 w-3.5 mr-1.5 animate-spin" />
            ) : (
              <Plug className="h-3.5 w-3.5 mr-1.5" />
            )}
            Test Connection
          </Button>
          <ActionIconButton
            variant="outline"
            icon={RefreshCw}
            label="Refresh"
            tooltip="Refresh telemetry"
            loading={isRefreshingStats}
            onClick={() => void handleRefreshTelemetry()}
          />
          {server.cyberpanel_version && (
            <ActionIconButton
              variant="outline"
              icon={ExternalLink}
              label="Open Panel"
              tooltip="Open control panel"
              onClick={() => void handleOpenPanel()}
            />
          )}
          {isAdmin && (
            <ActionIconButton
              variant="outline"
              icon={Pencil}
              label="Edit"
              tooltip="Edit server"
              onClick={() => setEditOpen(true)}
            />
          )}
        </div>
      </div>

      <Tabs defaultValue="overview" className="space-y-4">
        <TabsList className="w-full sm:w-auto overflow-x-auto no-scrollbar flex-nowrap justify-start h-auto gap-1 p-1 border">
          <TabsTrigger value="overview" className="text-xs">
            Overview
          </TabsTrigger>
          <TabsTrigger value="environments" className="text-xs">
            Environments
            {envCount > 0 && (
              <span className="ml-1.5 text-xs tabular-nums opacity-75">
                ({envCount})
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="activity" className="text-xs">
            <History className="h-3.5 w-3.5 mr-1.5" />
            Activity
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <ServerOverviewTab
            server={server}
            onTestConnection={() => testConnection.mutate()}
            isTestingConnection={testConnection.isPending}
          />
        </TabsContent>
        <TabsContent value="environments">
          <ServerEnvironmentsTab environments={server.environments ?? []} />
        </TabsContent>
        <TabsContent value="activity">
          <div className="border rounded-lg p-4 space-y-3">
            <h3 className="text-sm font-semibold text-foreground">
              Server Activity Log
            </h3>
            <ResourceActivityFeed
              resourceType="server"
              resourceId={server.id}
            />
          </div>
        </TabsContent>
      </Tabs>

      {isAdmin && editOpen && (
        <ServerFormDialog
          open={editOpen}
          onOpenChange={setEditOpen}
          initial={server}
          onSuccess={() => {
            void qc.invalidateQueries({ queryKey: ["server", id] });
            void qc.invalidateQueries({ queryKey: ["servers"] });
          }}
        />
      )}

      {creds && (
        <PanelCredentialsDialog
          key={`${creds.username}-${creds.url ?? ""}`}
          open={credsDialogOpen}
          onOpenChange={setCredsDialogOpen}
          serverName={server.name}
          creds={creds}
        />
      )}
    </div>
  );
}
