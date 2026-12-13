import React, { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  GitBranch,
  GitCommit,
  GitPullRequest,
  Rocket,
  RefreshCw,
  Copy,
  Check,
  ExternalLink,
  Clock,
  Terminal,
  Loader2,
  Settings2,
  Key,
  Tag,
} from "lucide-react";
import { api } from "@/lib/api-client";
import { toast } from "@/hooks/use-toast";
import { showEnhancedErrorToast } from "@/lib/error-explanation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { WS_EVENTS } from "@bedrock-forge/shared";
import { ExecutionLogPanel } from "@/components/ui/execution-log-panel";
import {
  useSubscribeEnvironment,
  useWebSocketEvent,
} from "@/lib/websocket";

interface Server {
  id: number;
  name: string;
  ip_address: string;
  status: string;
}

interface Environment {
  id: number;
  type: string;
  url?: string;
  root_path?: string;
  git_remote_url?: string | null;
  git_branch?: string | null;
  git_deploy_source?: "branch" | "latest_release" | string | null;
  git_current_commit?: string | null;
  git_last_deployed_at?: string | null;
  has_deploy_webhook_token?: boolean;
  server: Server;
}

export function GitDeployTab({
  projectId,
  environments,
  defaultRepo,
}: {
  projectId: number;
  environments: Environment[];
  defaultRepo?: string | null;
}) {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const envParam = searchParams.get("env");
  const initialEnvId = envParam ? Number(envParam) : environments[0]?.id || 0;

  const [selectedEnvId, setSelectedEnvId] = useState<number>(initialEnvId);
  const [activeJobExecutionId, setActiveJobExecutionId] = useState<
    number | null
  >(null);
  const [isDeploying, setIsDeploying] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [webhookToken, setWebhookToken] = useState<string | null>(null);
  const [copiedWebhookToken, setCopiedWebhookToken] = useState(false);
  const [copiedDeployKey, setCopiedDeployKey] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Sync with URL query parameter
  React.useEffect(() => {
    const envId = Number(searchParams.get("env"));
    if (envId && environments.some((e) => e.id === envId)) {
      setSelectedEnvId(envId);
    }
  }, [searchParams, environments]);

  React.useEffect(() => {
    setWebhookToken(null);
    setCopiedWebhookToken(false);
  }, [selectedEnvId]);

  // Form states for manual deploy
  const [deploySource, setDeploySource] = useState<"branch" | "latest_release">(
    "branch",
  );
  const [deployBranch, setDeployBranch] = useState("");
  const [releaseTag, setReleaseTag] = useState("");
  const [commitSha, setCommitSha] = useState("");
  const [runComposer, setRunComposer] = useState(true);
  const [updateDb, setUpdateDb] = useState(true);
  const [flushCache, setFlushCache] = useState(true);

  // Settings form states
  const [editRemoteUrl, setEditRemoteUrl] = useState("");
  const [editBranch, setEditBranch] = useState("");
  const [editDeploySource, setEditDeploySource] = useState<
    "branch" | "latest_release"
  >("branch");

  const selectedEnv =
    environments.find((e) => e.id === selectedEnvId) || environments[0];

  useSubscribeEnvironment(selectedEnv?.id);

  const handleDeploymentTerminalEvent = (raw: unknown) => {
    const evt = raw as {
      jobExecutionId?: number;
      environmentId?: number;
      queueName?: string;
    };
    const matchesActive =
      activeJobExecutionId !== null &&
      evt.jobExecutionId === activeJobExecutionId;
    const matchesEnv =
      selectedEnv?.id !== undefined &&
      evt.environmentId === selectedEnv.id &&
      evt.queueName === "projects";

    if (!matchesActive && !matchesEnv) return;

    setIsDeploying(false);
    queryClient.invalidateQueries({ queryKey: ["projects", projectId] });
    queryClient.invalidateQueries({ queryKey: ["project", projectId] });
    queryClient.invalidateQueries({ queryKey: ["environments", projectId] });
    if (activeJobExecutionId !== null) {
      queryClient.invalidateQueries({
        queryKey: ["job-execution", activeJobExecutionId],
      });
    }
  };

  useWebSocketEvent(WS_EVENTS.JOB_COMPLETED, handleDeploymentTerminalEvent);
  useWebSocketEvent(WS_EVENTS.JOB_FAILED, handleDeploymentTerminalEvent);

  // Fetch Server Deploy Key for private repos
  const {
    data: deployKeyData,
    isLoading: isDeployKeyLoading,
    refetch: refetchDeployKey,
  } = useQuery<{
    publicKey: string;
    keyType: string;
    isGenerated: boolean;
  }>({
    queryKey: ["server-deploy-key", selectedEnv?.id],
    queryFn: () =>
      api.get(
        `/projects/${projectId}/environments/${selectedEnv.id}/git/deploy-key`,
      ),
    enabled: !!selectedEnv?.id,
    staleTime: 60_000,
  });

  const copyDeployKey = () => {
    if (!deployKeyData?.publicKey) return;
    navigator.clipboard.writeText(deployKeyData.publicKey);
    setCopiedDeployKey(true);
    toast({
      title: "Copied!",
      description: "Server public SSH deploy key copied to clipboard.",
    });
    setTimeout(() => setCopiedDeployKey(false), 2000);
  };

  const handleSelectEnv = (id: number) => {
    setSelectedEnvId(id);
    setActiveJobExecutionId(null);
    setIsDeploying(false);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("env", String(id));
      return next;
    });
  };

  // Sync default branch and deploy source when environment changes
  React.useEffect(() => {
    if (selectedEnv) {
      const mode =
        selectedEnv.git_deploy_source === "latest_release"
          ? "latest_release"
          : "branch";
      setDeploySource(mode);
      setDeployBranch(selectedEnv.git_branch || "main");
      setReleaseTag("");
      setEditRemoteUrl(
        selectedEnv.git_remote_url ||
          (defaultRepo ? `https://github.com/${defaultRepo}.git` : ""),
      );
      setEditBranch(selectedEnv.git_branch || "main");
      setEditDeploySource(mode);
    }
  }, [
    selectedEnv?.id,
    selectedEnv?.git_branch,
    selectedEnv?.git_remote_url,
    selectedEnv?.git_deploy_source,
    defaultRepo,
  ]);

  // Mutation: Trigger Deployment
  const deployMutation = useMutation({
    mutationFn: async () => {
      if (!selectedEnv) throw new Error("No environment selected");
      const res = await api.post<{
        environmentId: number;
        jobExecutionId: number;
        jobId: string;
      }>(`/projects/${projectId}/environments/${selectedEnv.id}/deploy`, {
        branch: deploySource === "branch" ? deployBranch || undefined : undefined,
        commitSha: commitSha.trim() || undefined,
        useLatestRelease: deploySource === "latest_release",
        releaseTag:
          deploySource === "latest_release" && releaseTag.trim()
            ? releaseTag.trim()
            : undefined,
        runComposer,
        updateDb,
        flushCache,
      });
      return res;
    },
    onSuccess: (data) => {
      setActiveJobExecutionId(data.jobExecutionId);
      setIsDeploying(true);
      toast({
        title: "Deployment Queued",
        description: `Deployment job #${data.jobId} is in progress.`,
      });
      queryClient.invalidateQueries({ queryKey: ["projects", projectId] });
      queryClient.invalidateQueries({ queryKey: ["project", projectId] });
    },
    onError: (err) => {
      showEnhancedErrorToast(err, "Deployment Failed to Queue");
    },
  });

  // Mutation: Update Git Settings
  const updateSettingsMutation = useMutation({
    mutationFn: async () => {
      if (!selectedEnv) throw new Error("No environment selected");
      return api.patch(
        `/projects/${projectId}/environments/${selectedEnv.id}/git`,
        {
          git_remote_url: editRemoteUrl.trim() || undefined,
          git_branch: editBranch.trim() || undefined,
          git_deploy_source: editDeploySource,
        },
      );
    },
    onSuccess: () => {
      toast({
        title: "Settings Updated",
        description: "Git repository settings saved successfully.",
      });
      setSettingsOpen(false);
      queryClient.invalidateQueries({ queryKey: ["projects", projectId] });
      queryClient.invalidateQueries({ queryKey: ["project", projectId] });
    },
    onError: (err) => {
      showEnhancedErrorToast(err, "Failed to Update Settings");
    },
  });

  // Mutation: Generate Webhook Token
  const generateTokenMutation = useMutation({
    mutationFn: async () => {
      if (!selectedEnv) throw new Error("No environment selected");
      return api.post<{ token: string }>(
        `/projects/${projectId}/environments/${selectedEnv.id}/git/webhook-token`,
        {},
      );
    },
    onSuccess: ({ token }) => {
      setWebhookToken(token);
      toast({
        title: "Webhook Token Generated",
        description:
          "Copy the token now and add it as your GitHub webhook secret.",
      });
      queryClient.invalidateQueries({ queryKey: ["projects", projectId] });
      queryClient.invalidateQueries({ queryKey: ["project", projectId] });
    },
    onError: (err) => {
      showEnhancedErrorToast(err, "Failed to Generate Token");
    },
  });

  if (!selectedEnv) {
    return (
      <Card className="p-8 text-center border-dashed">
        <p className="text-muted-foreground">
          No environments found for this project. Create an environment first.
        </p>
      </Card>
    );
  }

  const webhookUrl = selectedEnv.has_deploy_webhook_token
    ? `${window.location.origin}/api/webhooks/deploy/${selectedEnv.id}`
    : null;

  const copyWebhook = () => {
    if (!webhookUrl) return;
    navigator.clipboard.writeText(webhookUrl);
    setCopiedWebhook(true);
    toast({
      title: "Copied!",
      description: "Webhook URL copied to clipboard.",
    });
    setTimeout(() => setCopiedWebhook(false), 2000);
  };

  const copyWebhookToken = () => {
    if (!webhookToken) return;
    navigator.clipboard.writeText(webhookToken);
    setCopiedWebhookToken(true);
    toast({
      title: "Copied",
      description: "Webhook secret copied to clipboard.",
    });
    setTimeout(() => setCopiedWebhookToken(false), 2000);
  };

  const effectiveRepo =
    selectedEnv.git_remote_url ||
    (defaultRepo ? `https://github.com/${defaultRepo}` : null);

  return (
    <div className="space-y-6">
      {/* Top bar: Environment selector & settings */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Label className="text-xs font-semibold uppercase text-muted-foreground tracking-wider">
            Environment:
          </Label>
          <Select
            value={String(selectedEnv.id)}
            onValueChange={(val) => handleSelectEnv(Number(val))}
          >
            <SelectTrigger className="w-[180px] h-9">
              <SelectValue placeholder="Select environment" />
            </SelectTrigger>
            <SelectContent>
              {environments.map((e) => (
                <SelectItem key={e.id} value={String(e.id)}>
                  <span className="capitalize">{e.type}</span> ({e.server.name})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="h-9 gap-1.5"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings2 className="h-4 w-4 text-muted-foreground" />
            Git Settings
          </Button>
        </div>
      </div>

      {/* Grid: Repo Status & Manual Deploy */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Card 1: Repository Overview */}
        <Card className="border-border/50 shadow-sm flex flex-col justify-between">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                {selectedEnv.git_deploy_source === "latest_release" ? (
                  <Tag className="h-4 w-4 text-primary" />
                ) : (
                  <GitBranch className="h-4 w-4 text-primary" />
                )}
                Repository
              </CardTitle>
              <Badge variant="outline" className="text-xs font-mono">
                {selectedEnv.git_deploy_source === "latest_release"
                  ? "Latest Release"
                  : selectedEnv.git_branch || "main"}
              </Badge>
            </div>
            <CardDescription className="text-xs">
              Linked Git remote for this environment
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 pt-1 text-xs">
            <div className="rounded-lg bg-muted/40 p-3 border border-border/40 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Remote URL:</span>
                {effectiveRepo ? (
                  <a
                    href={effectiveRepo.replace(/\.git$/, "")}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-primary flex items-center gap-1 hover:underline truncate max-w-[180px]"
                  >
                    {effectiveRepo}
                    <ExternalLink className="h-3 w-3 inline shrink-0" />
                  </a>
                ) : (
                  <span className="text-muted-foreground italic">
                    Not configured
                  </span>
                )}
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Deploy Source:</span>
                <span className="font-mono font-medium">
                  {selectedEnv.git_deploy_source === "latest_release"
                    ? "Latest Release / Tag"
                    : `Branch (${selectedEnv.git_branch || "main"})`}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Root Path:</span>
                <span className="font-mono truncate max-w-[180px]">
                  {selectedEnv.root_path || "N/A"}
                </span>
              </div>
            </div>

            {/* Current Commit Badge */}
            <div className="border-t border-border/40 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground flex items-center gap-1">
                  <GitCommit className="h-3.5 w-3.5" />
                  Deployed Commit:
                </span>
                {selectedEnv.git_current_commit ? (
                  <span className="font-mono font-semibold tabular-nums text-primary bg-primary/10 px-2 py-0.5 rounded">
                    {selectedEnv.git_current_commit.slice(0, 7)}
                  </span>
                ) : (
                  <span className="text-muted-foreground italic">Never</span>
                )}
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5" />
                  Last Deployed:
                </span>
                <span className="font-medium text-foreground tabular-nums">
                  {selectedEnv.git_last_deployed_at
                    ? new Date(
                        selectedEnv.git_last_deployed_at,
                      ).toLocaleString()
                    : "No record"}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Card 2: Manual Deploy Action */}
        <Card className="border-border/50 shadow-sm lg:col-span-2">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <Rocket className="h-4 w-4 text-primary" />
                  Deploy Code
                </CardTitle>
                <CardDescription className="text-xs mt-0.5">
                  {deploySource === "latest_release"
                    ? "Fetch remote tags and deploy the latest GitHub release (or a specific tag)."
                    : "Pull latest commits from a branch, install dependencies, and apply updates."}
                </CardDescription>
              </div>
              <div
                className="inline-flex items-center rounded-lg border border-border/60 bg-muted/40 p-0.5"
                role="group"
                aria-label="Deployment source mode"
              >
                <Button
                  type="button"
                  size="sm"
                  variant={deploySource === "branch" ? "default" : "ghost"}
                  className="px-2.5 text-xs gap-1"
                  onClick={() => setDeploySource("branch")}
                >
                  <GitBranch className="h-3.5 w-3.5" />
                  Branch
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={
                    deploySource === "latest_release" ? "default" : "ghost"
                  }
                  className="px-2.5 text-xs gap-1"
                  onClick={() => setDeploySource("latest_release")}
                >
                  <Tag className="h-3.5 w-3.5" />
                  Latest Release
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 pt-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {deploySource === "latest_release" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="deploy-release-tag" className="text-xs">
                    Release Tag{" "}
                    <span className="text-muted-foreground text-xs font-normal">
                      (blank = latest remote tag)
                    </span>
                  </Label>
                  <Input
                    id="deploy-release-tag"
                    value={releaseTag}
                    onChange={(e) => setReleaseTag(e.target.value)}
                    placeholder="e.g. v2.4.0 (leave blank for latest)"
                    className="h-9 text-xs font-mono"
                  />
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="deploy-target-branch" className="text-xs">
                    Target Branch
                  </Label>
                  <Input
                    id="deploy-target-branch"
                    value={deployBranch}
                    onChange={(e) => setDeployBranch(e.target.value)}
                    placeholder="e.g. main, develop"
                    className="h-9 text-xs font-mono"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="deploy-commit-sha" className="text-xs">
                  Specific Commit SHA{" "}
                  <span className="text-muted-foreground text-xs font-normal">
                    (optional)
                  </span>
                </Label>
                <Input
                  id="deploy-commit-sha"
                  value={commitSha}
                  onChange={(e) => setCommitSha(e.target.value)}
                  placeholder="e.g. 7a8b9c0"
                  className="h-9 text-xs font-mono"
                />
              </div>
            </div>

            {/* Deploy Pipeline Options */}
            <div className="rounded-lg border border-border/50 bg-muted/20 p-3 space-y-2.5 text-xs">
              <span className="font-semibold text-foreground text-xs block">
                Deployment Pipeline Tasks
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="flex items-center gap-2 cursor-pointer">
                  <Checkbox
                    checked={runComposer}
                    onCheckedChange={(c) => setRunComposer(!!c)}
                  />
                  <span>Run Composer</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <Checkbox
                    checked={updateDb}
                    onCheckedChange={(c) => setUpdateDb(!!c)}
                  />
                  <span>WP Database Update</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <Checkbox
                    checked={flushCache}
                    onCheckedChange={(c) => setFlushCache(!!c)}
                  />
                  <span>Flush Caches</span>
                </label>
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <Button
                onClick={() => deployMutation.mutate()}
                disabled={deployMutation.isPending}
                className="gap-2 shadow-sm"
              >
                {deployMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Rocket className="h-4 w-4" />
                )}
                {deploySource === "latest_release" && !releaseTag.trim()
                  ? "Deploy Latest Release"
                  : "Deploy Now"}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Execution Log Timeline Panel */}
      {activeJobExecutionId && (
        <Card className="border-border/50 shadow-sm overflow-hidden">
          <CardHeader className="pb-2 bg-muted/10 border-b border-border/30">
            <CardTitle className="text-sm font-semibold flex items-center justify-between">
              <span className="flex items-center gap-2">
                <Terminal className="h-4 w-4 text-primary" />
                Deployment Execution #{activeJobExecutionId}
              </span>
              {isDeploying && (
                <StatusBadge
                  status="running"
                  label="In Progress"
                  pulse
                  className="text-xs"
                />
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <ExecutionLogPanel
              jobExecutionId={activeJobExecutionId}
              isActive={isDeploying}
            />
          </CardContent>
        </Card>
      )}

      {/* Card 3: GitHub Webhook Auto-Deploy */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card className="border-border/50 shadow-sm">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <GitPullRequest className="h-4 w-4 text-primary" />
                GitHub Auto-Deploy Webhook
              </CardTitle>
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1 text-xs"
                onClick={() => generateTokenMutation.mutate()}
                disabled={generateTokenMutation.isPending}
              >
                <RefreshCw
                  className={`h-3 w-3 ${
                    generateTokenMutation.isPending ? "animate-spin" : ""
                  }`}
                />
                {selectedEnv.has_deploy_webhook_token
                  ? "Regenerate Token"
                  : "Generate Token"}
              </Button>
            </div>
            <CardDescription className="text-xs">
              {selectedEnv.git_deploy_source === "latest_release" ? (
                <>
                  Trigger automated deployment when a published{" "}
                  <code className="font-mono text-primary font-medium">
                    GitHub Release
                  </code>{" "}
                  or tag push arrives.
                </>
              ) : (
                <>
                  Trigger automated deployment when new commits are pushed to{" "}
                  <code className="font-mono text-primary font-medium">
                    {selectedEnv.git_branch || "main"}
                  </code>
                  .
                </>
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 pt-1 text-xs">
            {webhookUrl ? (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <Input
                    readOnly
                    value={webhookUrl}
                    className="font-mono text-xs h-9 bg-muted/40 select-all"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9 px-3 gap-1 shrink-0"
                    onClick={copyWebhook}
                  >
                    {copiedWebhook ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-success" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy URL
                      </>
                    )}
                  </Button>
                </div>

                {webhookToken && (
                  <div className="space-y-1.5">
                    <Label htmlFor="deploy-webhook-secret">
                      GitHub webhook secret (shown once)
                    </Label>
                    <div className="flex gap-2">
                      <Input
                        id="deploy-webhook-secret"
                        readOnly
                        type="password"
                        value={webhookToken}
                        className="font-mono text-xs h-9"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-9 shrink-0"
                        onClick={copyWebhookToken}
                      >
                        {copiedWebhookToken ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span className="ml-1">
                          {copiedWebhookToken ? "Copied" : "Copy secret"}
                        </span>
                      </Button>
                    </div>
                  </div>
                )}

                <div className="p-3 bg-muted/30 rounded-lg border border-border/30 space-y-1.5 text-muted-foreground text-xs leading-relaxed">
                  <p className="font-semibold text-foreground">
                    Quick GitHub Setup:
                  </p>
                  <ol className="list-decimal list-inside space-y-1">
                    <li>
                      GitHub Repo &rarr; <strong>Settings</strong> &rarr;{" "}
                      <strong>Webhooks</strong> &rarr;{" "}
                      <strong>Add webhook</strong>.
                    </li>
                    <li>
                      Paste Payload URL, set Content type to{" "}
                      <code>application/json</code>.
                    </li>
                    <li>
                      Paste the shown token into GitHub&apos;s{" "}
                      <strong>Secret</strong> field.
                    </li>
                    <li>
                      {selectedEnv.git_deploy_source === "latest_release" ? (
                        <>
                          Select{" "}
                          <strong>
                            Let me select individual events &rarr; Releases
                          </strong>{" "}
                          (and optionally tag pushes) and save.
                        </>
                      ) : (
                        <>
                          Select <strong>Just the push event</strong> and save.
                        </>
                      )}
                    </li>
                  </ol>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-border/60 p-4 text-center space-y-2">
                <p className="text-muted-foreground">
                  No webhook token generated for this environment yet.
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => generateTokenMutation.mutate()}
                  disabled={generateTokenMutation.isPending}
                >
                  Generate Deploy Webhook
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Card 4: Server Deploy Key (for Private Repositories) */}
        <Card className="border-border/50 shadow-sm">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Key className="h-4 w-4 text-primary" />
                Server Deploy Key (Private Repositories)
              </CardTitle>
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1 text-xs"
                onClick={() => refetchDeployKey()}
                disabled={isDeployKeyLoading}
              >
                <RefreshCw
                  className={`h-3 w-3 ${
                    isDeployKeyLoading ? "animate-spin" : ""
                  }`}
                />
                Refresh Key
              </Button>
            </div>
            <CardDescription className="text-xs">
              Add this public SSH key to your GitHub repository for private repo
              access.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 pt-1 text-xs">
            {deployKeyData?.publicKey ? (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <Input
                    readOnly
                    value={deployKeyData.publicKey}
                    className="font-mono text-xs h-9 bg-muted/40 select-all"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9 px-3 gap-1 shrink-0"
                    onClick={copyDeployKey}
                  >
                    {copiedDeployKey ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-success" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy Key
                      </>
                    )}
                  </Button>
                </div>

                <div className="p-3 bg-muted/30 rounded-lg border border-border/30 space-y-1.5 text-muted-foreground text-xs leading-relaxed">
                  <p className="font-semibold text-foreground">
                    Adding to GitHub:
                  </p>
                  <ol className="list-decimal list-inside space-y-1">
                    <li>
                      GitHub Repo &rarr; <strong>Settings</strong> &rarr;{" "}
                      <strong>Deploy Keys</strong> &rarr;{" "}
                      <strong>Add deploy key</strong>.
                    </li>
                    <li>
                      Title:{" "}
                      <code>Bedrock Forge ({selectedEnv.server.name})</code>
                    </li>
                    <li>
                      Paste the key above and click <strong>Add key</strong>.
                    </li>
                  </ol>
                </div>
              </div>
            ) : isDeployKeyLoading ? (
              <div className="py-6 text-center text-muted-foreground flex items-center justify-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-primary" />
                Reading server deploy key...
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-border/60 p-4 text-center space-y-2">
                <p className="text-muted-foreground">
                  No SSH deploy key could be read from the server.
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => refetchDeployKey()}
                >
                  Retry
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Edit Settings Dialog */}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Git Repository Settings</DialogTitle>
            <DialogDescription className="text-xs">
              Configure Git remote URL and tracking branch for this environment.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2 text-xs">
            <div className="space-y-1.5">
              <Label className="text-xs">Git Remote URL</Label>
              <Input
                value={editRemoteUrl}
                onChange={(e) => setEditRemoteUrl(e.target.value)}
                placeholder="https://github.com/org/repo.git or git@github.com:org/repo.git"
                className="text-xs font-mono h-9"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Deployment Source Mode</Label>
              <Select
                value={editDeploySource}
                onValueChange={(v) =>
                  setEditDeploySource(
                    v === "latest_release" ? "latest_release" : "branch",
                  )
                }
              >
                <SelectTrigger className="text-xs h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="branch" className="text-xs">
                    Branch Push Tracking
                  </SelectItem>
                  <SelectItem value="latest_release" className="text-xs">
                    Latest GitHub Release / Tag
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            {editDeploySource === "branch" && (
              <div className="space-y-1.5">
                <Label className="text-xs">Default Tracking Branch</Label>
                <Input
                  value={editBranch}
                  onChange={(e) => setEditBranch(e.target.value)}
                  placeholder="main"
                  className="text-xs font-mono h-9"
                />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSettingsOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={() => updateSettingsMutation.mutate()}
              disabled={updateSettingsMutation.isPending}
            >
              {updateSettingsMutation.isPending && (
                <Loader2 className="h-3 w-3 animate-spin mr-1.5" />
              )}
              Save Settings
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
