import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ExternalLink,
  FolderKanban,
  Globe,
  History,
  Pencil,
  Plug,
  RefreshCw,
  Server as ServerIcon,
  Terminal,
} from "lucide-react";
import { ResourceActivityFeed } from "@/components/ResourceActivityFeed";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/hooks/use-toast";
import { useAuthStore } from "@/store/auth.store";
import { ServerFormDialog } from "./ServersPage";
import { PanelCredentialsDialog } from "./server-detail/components/PanelCredentialsDialog";
import { ServerEnvironmentsTab } from "./server-detail/components/ServerEnvironmentsTab";
import { ServerOverviewTab } from "./server-detail/components/ServerOverviewTab";
import {
  useServerDetailQuery,
  useTestServerConnectionMutation,
} from "./server-detail/hooks";
import { serverDetailApi } from "./server-detail/api";
import type { PanelCredentials } from "./server-detail/types";
import {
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

  const { data: server, isLoading, isError } = useServerDetailQuery(id);
  const testConnection = useTestServerConnectionMutation(id);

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
      <div className="space-y-6 max-w-5xl">
        <Skeleton className="h-8 w-32" />
        <div className="flex items-start justify-between">
          <Skeleton className="h-10 w-64" />
          <Skeleton className="h-9 w-32" />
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

  return (
    <div className="space-y-6 max-w-5xl">
      <Button
        variant="ghost"
        size="sm"
        className="-ml-1"
        onClick={() => navigate("/servers")}
      >
        <ArrowLeft className="h-4 w-4 mr-1.5" />
        All Servers
      </Button>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              {server.name}
            </h1>
            <Badge
              variant={SERVER_STATUS_VARIANT[server.status] ?? "secondary"}
              className="text-sm"
            >
              {server.status}
            </Badge>
          </div>
          <div className="flex items-center gap-2 text-muted-foreground text-sm mt-1.5">
            <Terminal className="h-3.5 w-3.5" />
            <span className="font-mono">
              {server.ssh_user}@{server.ip_address}:{server.ssh_port}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="outline"
            size="sm"
            onClick={() => testConnection.mutate()}
            disabled={testConnection.isPending}
          >
            {testConnection.isPending ? (
              <RefreshCw className="h-4 w-4 mr-1.5 animate-spin" />
            ) : (
              <Plug className="h-4 w-4 mr-1.5" />
            )}
            Test Connection
          </Button>
          {server.cyberpanel_version && (
            <Button variant="outline" size="sm" onClick={() => void handleOpenPanel()}>
              <ExternalLink className="h-4 w-4 mr-1.5" />
              Open Panel
            </Button>
          )}
          {isAdmin && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditOpen(true)}
            >
              <Pencil className="h-4 w-4 mr-1.5" />
              Edit
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2">
          <FolderKanban className="h-4 w-4 text-muted-foreground" />
          <div>
            <p className="text-xs text-muted-foreground">Environments</p>
            <p className="text-sm font-medium">
              {server.environments?.length ?? 0}
            </p>
          </div>
        </div>
        {server.provider && (
          <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2">
            <ServerIcon className="h-4 w-4 text-muted-foreground" />
            <div>
              <p className="text-xs text-muted-foreground">Provider</p>
              <p className="text-sm font-medium">{server.provider}</p>
            </div>
          </div>
        )}
        {server.cyberpanel_version && (
          <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2">
            <Globe className="h-4 w-4 text-muted-foreground" />
            <div>
              <p className="text-xs text-muted-foreground">CyberPanel</p>
              <p className="text-sm font-medium">
                {parseCyberPanelVersion(server.cyberpanel_version)}
              </p>
            </div>
          </div>
        )}
      </div>

      <Tabs defaultValue="overview">
        <TabsList className="w-full sm:w-auto overflow-x-auto no-scrollbar flex-nowrap justify-start h-auto gap-1 p-1 border">
          <TabsTrigger value="overview">Overview & Metrics</TabsTrigger>
          <TabsTrigger value="environments">
            Environments
            {server.environments?.length > 0 && (
              <span className="ml-1.5 text-xs opacity-70">
                ({server.environments.length})
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="activity">
            <History className="h-3.5 w-3.5 mr-1.5" />
            Activity
          </TabsTrigger>
        </TabsList>

        <div className="mt-4">
          <TabsContent value="overview">
            <ServerOverviewTab server={server} />
          </TabsContent>
          <TabsContent value="environments">
            <ServerEnvironmentsTab environments={server.environments ?? []} />
          </TabsContent>
          <TabsContent value="activity">
            <div className="border rounded-lg p-4">
              <h3 className="text-sm font-semibold mb-3 text-muted-foreground uppercase tracking-wide">
                Server Activity Log
              </h3>
              <ResourceActivityFeed resourceType="server" resourceId={server.id} />
            </div>
          </TabsContent>
        </div>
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
