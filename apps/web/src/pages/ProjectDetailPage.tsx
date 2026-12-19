import {
  useParams,
  useNavigate,
  useSearchParams,
  Link,
} from "react-router-dom";
import { useState, useEffect, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Globe,
  Shield,
  User2,
  Pencil,
  ExternalLink,
  FileText,
  History,
  Puzzle,
  RefreshCw,
  Wrench,
  GitCompare,
  Palette,
  Cpu,
  FileCog,
  ListChecks,
  Archive,
  ArchiveRestore,
  Loader2,
  CheckCircle2,
  XCircle,
  Plus,
  Trash2,
  GitBranch,
  Layers,
  Server as ServerIcon,
} from "lucide-react";
import { api } from "@/lib/api-client";
import { ProjectMonogram } from "@/components/ProjectMonogram";
import { useBillingSettings } from "@/hooks/useBillingSettings";
import { ActionIconButton } from "@/components/ui/action-icon-button";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardHeader, CardContent, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { EnvironmentsTab } from "./project-detail/environments/EnvironmentsTab";
import { BackupsTab } from "./project-detail/backups/BackupsTab";
import { PluginsTab } from "./project-detail/plugins/PluginsTab";
import { SyncTab } from "./project-detail/sync/SyncTab";
import { ToolsTab } from "./project-detail/tools/ToolsTab";
import { DriftTab } from "./project-detail/DriftTab";
import { ThemesTab } from "./project-detail/ThemesTab";
import { WpCoreTab } from "./project-detail/WpCoreTab";
import { RemoteOpsTab } from "./project-detail/remote-ops/RemoteOpsTab";
import { SecurityTab } from "./project-detail/security/SecurityTab";
import { GitDeployTab } from "./project-detail/GitDeployTab";
import { EnvironmentQuickBar } from "./project-detail/EnvironmentQuickBar";
import { ProjectFormDialog } from "./ProjectsPage";
import { ProjectHistoryTab } from "./project-detail/ProjectHistoryTab";
import {
  ArchiveDialog,
  RestoreDialog,
} from "@/components/ProjectArchiveDialogs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useWebSocketEvent } from "@/lib/websocket";
import { toast } from "@/hooks/use-toast";
import { showEnhancedErrorToast } from "@/lib/error-explanation";
import { ExecutionLogPanel } from "@/components/ui/execution-log-panel";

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
  php_version?: string | null;
  is_bedrock?: boolean | null;
  root_path?: string;
  backup_path?: string;
  google_drive_folder_id: string | null;
  git_remote_url?: string | null;
  git_branch?: string | null;
  git_deploy_source?: "branch" | "latest_release" | string | null;
  git_current_commit?: string | null;
  git_last_deployed_at?: string | null;
  has_deploy_webhook_token?: boolean;
  server: Server;
}

type ProjectLink =
  | { label: string; url: string; isText?: false; value?: never }
  | { label: string; value: string; isText: true; url?: never };

const VALID_PROJECT_TABS = [
  "environments",
  "deploy",
  "backups",
  "plugins",
  "sync",
  "tools",
  "drift",
  "themes",
  "files-config",
  "wp-core",
  "security",
  "activity",
] as const;

type ProjectTabId = (typeof VALID_PROJECT_TABS)[number];

type ProjectWorkspaceId =
  | "environments"
  | "deploy-sync"
  | "backups"
  | "wordpress"
  | "files-tools"
  | "security-logs";

const TAB_TO_WORKSPACE: Record<ProjectTabId, ProjectWorkspaceId> = {
  environments: "environments",
  deploy: "deploy-sync",
  sync: "deploy-sync",
  backups: "backups",
  plugins: "wordpress",
  themes: "wordpress",
  "wp-core": "wordpress",
  tools: "files-tools",
  "files-config": "files-tools",
  security: "security-logs",
  drift: "security-logs",
  activity: "security-logs",
};

const WORKSPACE_DEFAULT_TAB: Record<ProjectWorkspaceId, ProjectTabId> = {
  environments: "environments",
  "deploy-sync": "deploy",
  backups: "backups",
  wordpress: "plugins",
  "files-tools": "tools",
  "security-logs": "security",
};

const WORKSPACE_SUBVIEWS: Partial<
  Record<ProjectWorkspaceId, Array<{ id: ProjectTabId; label: string }>>
> = {
  "deploy-sync": [
    { id: "deploy", label: "Git & Deploy" },
    { id: "sync", label: "Sync" },
  ],
  wordpress: [
    { id: "plugins", label: "Plugins" },
    { id: "themes", label: "Themes" },
    { id: "wp-core", label: "WP Core" },
  ],
  "files-tools": [
    { id: "tools", label: "WP Tools" },
    { id: "files-config", label: "Files & Config" },
  ],
  "security-logs": [
    { id: "security", label: "Security" },
    { id: "drift", label: "Drift" },
    { id: "activity", label: "History" },
  ],
};

const SINGLE_ENV_TABS = new Set([
  "deploy",
  "backups",
  "plugins",
  "themes",
  "wp-core",
  "tools",
  "files-config",
  "security",
]);

interface Project {
  id: number;
  name: string;
  status: "active" | "inactive" | "archived";
  client: { id: number; name: string };
  hosting_package: { id: number; name: string; price_monthly: number } | null;
  support_package: { id: number; name: string; price_monthly: number } | null;
  environments: Environment[];
  created_at: string;
  notes?: string | null;
  links?: ProjectLink[] | null;
  github_repo?: string | null;
}

function formatEnvHost(url?: string): string {
  if (!url) return "Unconfigured URL";
  return url.replace(/^https?:\/\//, "").replace(/\/+$/, "");
}

function ProjectHeader({
  project,
  selectedEnvId,
  onSelectEnv,
  onEdit,
  onArchive,
  onRestore,
}: {
  project: Project;
  selectedEnvId: number | null;
  onSelectEnv: (envId: number) => void;
  onEdit: () => void;
  onArchive: () => void;
  onRestore: () => void;
}) {
  const getStatusBadge = (status: string) => {
    switch (status) {
      case "active":
        return (
          <StatusBadge
            status="online"
            label="Active"
            className="px-2.5 py-0.5 text-xs"
          />
        );
      case "inactive":
        return (
          <StatusBadge
            status="warning"
            label="Inactive"
            className="px-2.5 py-0.5 text-xs"
          />
        );
      case "archived":
        return (
          <StatusBadge
            status="archived"
            label="Archived"
            className="px-2.5 py-0.5 text-xs"
          />
        );
      default:
        return (
          <StatusBadge status={status} className="px-2.5 py-0.5 text-xs" />
        );
    }
  };

  return (
    <div className="rounded-xl border border-border/75 bg-card p-5 shadow-2xs space-y-4">
      <div className="flex flex-wrap items-start gap-4 justify-between">
        <div className="flex items-start gap-3.5 min-w-0">
          <ProjectMonogram name={project.name} size="lg" />
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground break-words">
                {project.name}
              </h1>
              {getStatusBadge(project.status)}
            </div>
            <div className="flex items-center gap-2.5 flex-wrap text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground/90">
                <User2 className="h-3.5 w-3.5 text-primary" />
                {project.client.name}
              </span>
              {project.github_repo && (
                <>
                  <span aria-hidden="true" className="text-border">
                    •
                  </span>
                  <a
                    href={
                      project.github_repo.startsWith("http")
                        ? project.github_repo
                        : `https://github.com/${project.github_repo}`
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-muted-foreground hover:text-primary hover:underline transition-colors"
                  >
                    <GitBranch className="h-3 w-3 text-primary/80" />
                    <span>{project.github_repo}</span>
                    <ExternalLink className="h-2.5 w-2.5 opacity-60" />
                  </a>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <ActionIconButton
            variant="outline"
            icon={Pencil}
            label="Edit Project"
            tooltip="Edit project"
            onClick={onEdit}
          />
          {project.status === "archived" ? (
            <ActionIconButton
              variant="outline"
              icon={ArchiveRestore}
              label="Restore Archive"
              tooltip="Restore archive"
              tone="success"
              onClick={onRestore}
            />
          ) : (
            <ActionIconButton
              variant="outline"
              icon={Archive}
              label="Archive"
              tooltip="Archive project"
              tone="warning"
              onClick={onArchive}
            />
          )}
        </div>
      </div>

      {project.environments.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-border/50">
          {project.environments.map((env) => {
            const isSelected = env.id === selectedEnvId;
            const host = formatEnvHost(env.url);
            return (
              <div
                key={env.id}
                className={`inline-flex items-center gap-1.5 rounded-lg border text-xs transition-colors ${
                  isSelected
                    ? "border-primary/45 bg-primary/10 text-foreground"
                    : "border-border/70 bg-muted/35 text-muted-foreground hover:border-border hover:bg-muted/60"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectEnv(env.id)}
                  aria-label={`Focus ${env.type} environment: ${host}`}
                  aria-pressed={isSelected}
                  className="inline-flex items-center gap-2 px-2.5 py-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-l-lg"
                >
                  <ServerIcon className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  <span className="capitalize font-semibold text-foreground">
                    {env.type}
                  </span>
                  <span className="font-mono text-xs truncate max-w-[180px]">
                    {host}
                  </span>
                  {env.php_version && (
                    <Badge
                      variant="secondary"
                      className="text-xs font-mono px-1.5 py-0"
                    >
                      PHP {env.php_version}
                    </Badge>
                  )}
                  <span className="hidden sm:inline text-xs text-muted-foreground">
                    {env.server.name}
                  </span>
                </button>
                {env.url && (
                  <a
                    href={env.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`Open ${env.url}`}
                    aria-label={`Open ${env.url}`}
                    className="pr-2 py-1.5 text-muted-foreground hover:text-primary transition-colors"
                  >
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function HeaderSkeleton() {
  return (
    <div className="space-y-4 border-b pb-4">
      <Skeleton className="h-8 w-32" />
      <Skeleton className="h-10 w-80" />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-2">
        <Skeleton className="h-[76px] rounded-xl" />
        <Skeleton className="h-[76px] rounded-xl" />
        <Skeleton className="h-[76px] rounded-xl" />
      </div>
    </div>
  );
}

export function ProjectDetailPage() {
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const projectId = Number(id);
  const { formatMoney } = useBillingSettings();
  const qc = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);

  const [isEditingNotes, setIsEditingNotes] = useState(false);
  const [notesText, setNotesText] = useState("");
  const [discardNotesOpen, setDiscardNotesOpen] = useState(false);

  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [editingLinkIndex, setEditingLinkIndex] = useState<number | null>(null);
  const [deleteLinkIndex, setDeleteLinkIndex] = useState<number | null>(null);
  const [linkLabel, setLinkLabel] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [linkType, setLinkType] = useState<"link" | "text">("link");
  const [linkValue, setLinkValue] = useState("");

  const updateProjectMutation = useMutation({
    mutationFn: (data: Partial<Project>) =>
      api.put(`/projects/${projectId}`, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["project", projectId] });
      qc.invalidateQueries({ queryKey: ["projects"] });
    },
    onError: (err) => {
      showEnhancedErrorToast(err, "Failed to update project");
    },
  });

  const [activeJobExecutionId, setActiveJobExecutionId] = useState<
    number | null
  >(null);
  const [activeBullJobId, setActiveBullJobId] = useState<string | null>(null);
  const [activeJobType, setActiveJobType] = useState<string | null>(null);
  const [jobProgress, setJobProgress] = useState<number | null>(null);
  const [jobStatus, setJobStatus] = useState<string | null>(null);
  const [jobStep, setJobStep] = useState<string | null>(null);

  const archiveMutation = useMutation({
    mutationFn: (options: {
      createBackup: boolean;
      deleteFromCyberpanel: boolean;
    }) =>
      api.post<{ projectId: number; jobExecutionId: number; jobId: string }>(
        `/projects/${projectId}/archive`,
        options,
      ),
    onSuccess: (result) => {
      setArchiveOpen(false);
      if (result) {
        setActiveJobExecutionId(result.jobExecutionId);
        setActiveBullJobId(result.jobId);
        setActiveJobType("project:archive");
        setJobProgress(0);
        setJobStatus("active");
        setJobStep("Queueing archival task...");
        toast({
          title: "Archival process initiated",
          description:
            "Project status changed to archived and deprovisioning task started.",
        });
      }
    },
    onError: (err) => {
      showEnhancedErrorToast(err, "Archival failed to start");
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (environmentBackups: Record<string, number>) =>
      api.post<{ projectId: number; jobExecutionId: number; jobId: string }>(
        `/projects/${projectId}/restore-archive`,
        { environmentBackups },
      ),
    onSuccess: (result) => {
      setRestoreOpen(false);
      if (result) {
        setActiveJobExecutionId(result.jobExecutionId);
        setActiveBullJobId(result.jobId);
        setActiveJobType("project:restore");
        setJobProgress(0);
        setJobStatus("active");
        setJobStep("Queueing restoration task...");
        toast({
          title: "Restoration process initiated",
          description:
            "Project status changed to active and reprovisioning task started.",
        });
      }
    },
    onError: (err) => {
      showEnhancedErrorToast(err, "Restoration failed to start");
    },
  });

  useWebSocketEvent("job:progress", (raw: unknown) => {
    const event = raw as {
      queueName: string;
      jobId: string;
      progress: number;
      step?: string;
    };
    if (event.queueName === "projects" && event.jobId === activeBullJobId) {
      setJobProgress(event.progress);
      if (event.step) setJobStep(event.step);
    }
  });

  useWebSocketEvent("job:completed", (raw: unknown) => {
    const event = raw as {
      queueName: string;
      jobId: string;
    };
    if (event.queueName === "projects" && event.jobId === activeBullJobId) {
      setJobProgress(100);
      setJobStatus("completed");
      setJobStep("Task completed successfully.");
      toast({ title: "Project action succeeded" });
      qc.invalidateQueries({ queryKey: ["project", projectId] });
      qc.invalidateQueries({ queryKey: ["projects"] });
      setTimeout(() => {
        setActiveJobExecutionId(null);
        setActiveBullJobId(null);
        setJobProgress(null);
        setJobStep(null);
        setJobStatus(null);
      }, 4000);
    }
  });

  useWebSocketEvent("job:failed", (raw: unknown) => {
    const event = raw as {
      queueName: string;
      jobId: string;
      error?: string;
    };
    if (event.queueName === "projects" && event.jobId === activeBullJobId) {
      setJobStatus("failed");
      setJobProgress(null);
      setJobStep(event.error || "An error occurred during execution.");
      showEnhancedErrorToast(
        new Error(event.error ?? "An unexpected error occurred"),
        "Project action failed",
      );
    }
  });

  const tabsBarRef = useRef<HTMLDivElement | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const isValidProjectTab = (val: string | null): val is ProjectTabId =>
    Boolean(val && (VALID_PROJECT_TABS as readonly string[]).includes(val));
  const currentTab: ProjectTabId =
    requestedTab === "restore"
      ? "backups"
      : isValidProjectTab(requestedTab)
        ? requestedTab
        : "environments";
  const currentWorkspace = TAB_TO_WORKSPACE[currentTab];
  const subviews = WORKSPACE_SUBVIEWS[currentWorkspace];
  const [activatedTabs, setActivatedTabs] = useState<Set<string>>(
    new Set([currentTab]),
  );

  const selectProjectTab = (tab: ProjectTabId) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("tab", tab);
      return next;
    });
    const el = tabsBarRef.current;
    if (el && typeof el.getBoundingClientRect === "function") {
      const rect = el.getBoundingClientRect();
      if (rect.top < 64 && typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ block: "nearest" });
      }
    }
  };

  useEffect(() => {
    if (
      requestedTab === "restore" ||
      (requestedTab && !isValidProjectTab(requestedTab))
    ) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set(
            "tab",
            requestedTab === "restore" ? "backups" : "environments",
          );
          return next;
        },
        { replace: true },
      );
    }
  }, [requestedTab, setSearchParams]);

  useEffect(() => {
    setActivatedTabs((prev) => {
      if (prev.has(currentTab)) return prev;
      const next = new Set(prev);
      next.add(currentTab);
      return next;
    });
  }, [currentTab]);

  const {
    data: project,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ["project", projectId],
    enabled: !!projectId,
    queryFn: () => api.get<Project>(`/projects/${projectId}`),
  });

  useEffect(() => {
    if (project) {
      setNotesText(project.notes ?? "");
    }
  }, [project?.notes]);

  const { data: clients = [] } = useQuery({
    queryKey: ["clients-list"],
    queryFn: () =>
      api
        .get<{ items: { id: number; name: string }[] }>("/clients?limit=100")
        .then((r) => r.items),
  });

  const { data: hostingPkgs = [] } = useQuery({
    queryKey: ["packages-hosting"],
    queryFn: () =>
      api.get<{ id: number; name: string; price_monthly: number }[]>(
        "/packages/hosting",
      ),
  });

  const { data: supportPkgs = [] } = useQuery({
    queryKey: ["packages-support"],
    queryFn: () =>
      api.get<{ id: number; name: string; price_monthly: number }[]>(
        "/packages/support",
      ),
  });

  if (isLoading) {
    return (
      <div className="space-y-6">
        <HeaderSkeleton />
        <Skeleton className="h-10 w-full rounded-lg" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  if (isError || !project) {
    return (
      <div className="py-16 text-center text-muted-foreground">
        <p className="text-lg font-medium">Project not found</p>
        <Button className="mt-4" variant="outline" onClick={() => navigate(-1)}>
          <ArrowLeft className="h-4 w-4 mr-1.5" />
          Go Back
        </Button>
      </div>
    );
  }

  const environments = project.environments ?? [];
  const envParam = searchParams.get("env");
  const initialEnvId = envParam ? Number(envParam) : null;
  const currentEnvId =
    environments.find((e) => e.id === initialEnvId)?.id ??
    environments.find((e) => e.type === "production")?.id ??
    environments[0]?.id ??
    null;

  return (
    <div className="space-y-5">
      <ProjectHeader
        project={project}
        selectedEnvId={currentEnvId}
        onSelectEnv={(envId) => {
          setSearchParams((prev) => {
            const next = new URLSearchParams(prev);
            next.set("env", String(envId));
            return next;
          });
        }}
        onEdit={() => setEditOpen(true)}
        onArchive={() => setArchiveOpen(true)}
        onRestore={() => setRestoreOpen(true)}
      />

      {activeJobExecutionId && (
        <div className="border rounded-xl p-5 space-y-3 bg-card shadow-sm backdrop-blur-sm border-primary/20">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 text-sm font-semibold">
              {jobStatus === "failed" ? (
                <XCircle className="h-5 w-5 text-destructive" />
              ) : jobStatus === "completed" ? (
                <CheckCircle2 className="h-5 w-5 text-success" />
              ) : (
                <Loader2 className="h-5 w-5 animate-spin text-primary" />
              )}
              <span className="capitalize">
                {activeJobType === "project:archive"
                  ? "Archiving Project"
                  : "Restoring Project"}
              </span>
            </div>
            {jobStatus === "failed" && (
              <Button
                variant="ghost"
                size="sm"
                className="h-8 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => {
                  setActiveJobExecutionId(null);
                  setActiveBullJobId(null);
                  setJobProgress(null);
                  setJobStep(null);
                  setJobStatus(null);
                }}
              >
                Dismiss
              </Button>
            )}
          </div>

          <div className="space-y-1">
            <div className="h-2 rounded-full bg-muted overflow-hidden">
              <div
                className={`h-2 rounded-full transition-[width,background-color] duration-300 ${
                  jobStatus === "failed"
                    ? "bg-destructive"
                    : jobStatus === "completed"
                      ? "bg-success"
                      : "bg-primary"
                }`}
                style={{ width: `${jobProgress ?? 0}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-xs text-muted-foreground mt-1">
              <span>{jobStep || "Initializing..."}</span>
              <span className="font-semibold tabular-nums">
                {jobProgress ?? 0}%
              </span>
            </div>
          </div>

          {activeJobExecutionId && (
            <div className="mt-4 border-t pt-4">
              <ExecutionLogPanel
                jobExecutionId={activeJobExecutionId}
                isActive={jobStatus !== "completed" && jobStatus !== "failed"}
              />
            </div>
          )}
        </div>
      )}

      {/* Tabs Container — directly under ProjectHeader so tab switching never jumps */}
      <div ref={tabsBarRef} className="w-full">
        <Tabs
          value={currentWorkspace}
          className="space-y-4 w-full"
          onValueChange={(workspace) => {
            const ws = workspace as ProjectWorkspaceId;
            selectProjectTab(WORKSPACE_DEFAULT_TAB[ws] ?? "environments");
          }}
        >
          <div className="md:hidden mb-4 max-w-sm space-y-1.5">
            <Label
              htmlFor="project-area"
              className="text-xs font-medium text-muted-foreground"
            >
              Project area
            </Label>
            <Select
              value={currentTab}
              onValueChange={(value) => {
                if (isValidProjectTab(value)) selectProjectTab(value);
              }}
            >
              <SelectTrigger
                id="project-area"
                aria-label="Project area"
                className="w-full"
              >
                <SelectValue placeholder="Choose project area" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectLabel>Deploy &amp; Sync</SelectLabel>
                  <SelectItem value="environments">Environments</SelectItem>
                  <SelectItem value="deploy">Git &amp; Deploy</SelectItem>
                  <SelectItem value="backups">Backups</SelectItem>
                  <SelectItem value="sync">Sync</SelectItem>
                </SelectGroup>
                <SelectGroup>
                  <SelectLabel>WordPress</SelectLabel>
                  <SelectItem value="plugins">Plugins</SelectItem>
                  <SelectItem value="themes">Themes</SelectItem>
                  <SelectItem value="wp-core">WP Core</SelectItem>
                </SelectGroup>
                <SelectGroup>
                  <SelectLabel>Files &amp; Tools</SelectLabel>
                  <SelectItem value="tools">WP Tools</SelectItem>
                  <SelectItem value="files-config">Files &amp; Config</SelectItem>
                </SelectGroup>
                <SelectGroup>
                  <SelectLabel>Security &amp; Logs</SelectLabel>
                  <SelectItem value="security">Security</SelectItem>
                  <SelectItem value="drift">Drift</SelectItem>
                  <SelectItem value="activity">History</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <TabsList
            aria-label="Project pages"
            className="hidden md:flex flex-nowrap items-center justify-start gap-1 h-auto w-full overflow-x-auto p-1.5 bg-muted/50 rounded-xl border border-border"
          >
            <TabsTrigger
              value="environments"
              className="text-xs px-3 py-1.5 shrink-0 whitespace-nowrap data-[state=active]:text-primary data-[state=active]:ring-primary/25"
            >
              <Globe className="h-3.5 w-3.5 opacity-80" />
              Environments
              {environments.length > 0 && (
                <span className="ml-0.5 text-xs bg-muted px-1.5 py-0 rounded-full font-semibold tabular-nums border border-border/60">
                  {environments.length}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger
              value="deploy-sync"
              className="text-xs px-3 py-1.5 shrink-0 whitespace-nowrap data-[state=active]:text-primary data-[state=active]:ring-primary/25"
            >
              <GitBranch className="h-3.5 w-3.5 opacity-80" />
              Deploy &amp; Sync
            </TabsTrigger>
            <TabsTrigger
              value="backups"
              className="text-xs px-3 py-1.5 shrink-0 whitespace-nowrap data-[state=active]:text-primary data-[state=active]:ring-primary/25"
            >
              <History className="h-3.5 w-3.5 opacity-80" />
              Backups
            </TabsTrigger>
            <TabsTrigger
              value="wordpress"
              className="text-xs px-3 py-1.5 shrink-0 whitespace-nowrap data-[state=active]:text-primary data-[state=active]:ring-primary/25"
            >
              <Puzzle className="h-3.5 w-3.5 opacity-80" />
              WordPress
            </TabsTrigger>
            <TabsTrigger
              value="files-tools"
              className="text-xs px-3 py-1.5 shrink-0 whitespace-nowrap data-[state=active]:text-primary data-[state=active]:ring-primary/25"
            >
              <FileCog className="h-3.5 w-3.5 opacity-80" />
              Files &amp; Tools
            </TabsTrigger>
            <TabsTrigger
              value="security-logs"
              className="text-xs px-3 py-1.5 shrink-0 whitespace-nowrap data-[state=active]:text-primary data-[state=active]:ring-primary/25"
            >
              <Shield className="h-3.5 w-3.5 opacity-80" />
              Security &amp; Logs
            </TabsTrigger>
          </TabsList>

          {subviews && (
            <div
              role="group"
              aria-label="Workspace sections"
              className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-border/60 bg-muted/40 p-1"
            >
              {subviews.map((item) => {
                const active = currentTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => selectProjectTab(item.id)}
                    className={`rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? "bg-background text-primary shadow-2xs border border-border/60"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          )}

          {/* Unified Environment Quick Command Bar — nested below TabsList so switching workspaces causes 0px tab bar shift */}
          {environments.length > 0 && SINGLE_ENV_TABS.has(currentTab) && (
            <EnvironmentQuickBar
              environments={environments}
              selectedEnvId={currentEnvId}
              onSelectEnv={(envId) => {
                setSearchParams((prev) => {
                  const next = new URLSearchParams(prev);
                  next.set("env", String(envId));
                  return next;
                });
              }}
              githubRepo={project.github_repo}
            />
          )}

          <TabsContent value="environments" className="space-y-6">
            {activatedTabs.has("environments") && (
              <EnvironmentsTab projectId={projectId} />
            )}

            {/* Project Stack, Notes & Reference Links */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
              <Card className="border-border bg-card overflow-hidden flex flex-col">
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 border-b border-border/60 px-3.5 py-2.5 shrink-0">
                  <CardTitle className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5">
                    <Layers className="h-3.5 w-3.5 text-primary" />
                    Plan &amp; Stack
                  </CardTitle>
                  {(project.hosting_package || project.support_package) && (
                    <Badge variant="outline" className="text-xs font-semibold tabular-nums">
                      {formatMoney(
                        (project.hosting_package?.price_monthly ?? 0) +
                          (project.support_package?.price_monthly ?? 0),
                      )}
                      /mo
                    </Badge>
                  )}
                </CardHeader>
                <CardContent className="p-3 grid grid-cols-2 gap-2 flex-1 text-xs">
                  <div className="rounded-lg bg-muted/50 px-2.5 py-1.5 min-w-0">
                    <span className="block text-xs text-muted-foreground">Hosting</span>
                    <span className="font-medium text-foreground truncate block">
                      {project.hosting_package ? project.hosting_package.name : "None"}
                    </span>
                  </div>
                  <div className="rounded-lg bg-muted/50 px-2.5 py-1.5 min-w-0">
                    <span className="block text-xs text-muted-foreground">Support</span>
                    <span className="font-medium text-foreground truncate block">
                      {project.support_package ? project.support_package.name : "None"}
                    </span>
                  </div>
                  <div className="rounded-lg bg-muted/50 px-2.5 py-1.5 min-w-0">
                    <span className="block text-xs text-muted-foreground">Environments</span>
                    <span className="font-medium text-foreground capitalize truncate block">
                      {project.environments.length > 0
                        ? `${project.environments.length} (${project.environments.map((e) => e.type).join(", ")})`
                        : "None"}
                    </span>
                  </div>
                  <div className="rounded-lg bg-muted/50 px-2.5 py-1.5 min-w-0">
                    <span className="block text-xs text-muted-foreground">Created</span>
                    <span className="font-medium text-foreground tabular-nums block">
                      {new Date(project.created_at).toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </span>
                  </div>
                </CardContent>
              </Card>

              <div className="flex w-full">
                <Card className="border-border bg-card overflow-hidden w-full flex flex-col h-full">
                  <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 border-b border-border/60 px-3.5 py-2 shrink-0">
                    <CardTitle className="text-xs font-semibold text-muted-foreground">
                      Project Notes
                    </CardTitle>
                    {!isEditingNotes && (
                      <ActionIconButton
                        size="xs"
                        icon={Pencil}
                        label="Edit project notes"
                        onClick={() => setIsEditingNotes(true)}
                      />
                    )}
                  </CardHeader>
                  <CardContent className="p-3 flex-1 overflow-y-auto min-h-[68px]">
                    {isEditingNotes ? (
                      <div className="space-y-3 h-full flex flex-col">
                        <Textarea
                          placeholder="Record non-sensitive project context, handoff notes, or operational instructions..."
                          value={notesText}
                          onChange={(e) => setNotesText(e.target.value)}
                          className="flex-1 min-h-[100px] resize-none text-sm bg-muted/30 focus-visible:ring-primary/30"
                        />
                        <p className="text-xs text-warning bg-warning/10 border border-warning/20 rounded-md px-3 py-2">
                          Do not store passwords, API keys, tokens, SSH keys, or other
                          secrets here. Use the relevant server, integration, or
                          environment credential settings.
                        </p>
                        <div className="flex items-center justify-end gap-2 shrink-0">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 text-xs"
                            onClick={() => {
                              if (notesText !== (project.notes ?? "")) {
                                setDiscardNotesOpen(true);
                                return;
                              }
                              setIsEditingNotes(false);
                              setNotesText(project.notes ?? "");
                            }}
                            disabled={updateProjectMutation.isPending}
                          >
                            Cancel
                          </Button>
                          <Button
                            size="sm"
                            className="h-8 text-xs gap-1.5"
                            onClick={() => {
                              updateProjectMutation.mutate(
                                { notes: notesText },
                                { onSuccess: () => setIsEditingNotes(false) },
                              );
                            }}
                            disabled={updateProjectMutation.isPending}
                          >
                            {updateProjectMutation.isPending && (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            )}
                            Save
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="text-sm leading-relaxed text-foreground h-full flex flex-col">
                        {project.notes ? (
                          <div className="whitespace-pre-wrap select-text">
                            {project.notes}
                          </div>
                        ) : (
                          <p className="text-muted-foreground italic text-xs">
                            No project notes recorded yet. Click the edit icon to add
                            handoff notes, non-sensitive configuration context, or
                            operational instructions.
                          </p>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>

              <div className="flex w-full">
                <Card className="border-border bg-card overflow-hidden w-full flex flex-col h-full">
                  <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 border-b border-border/60 px-3.5 py-2 shrink-0">
                    <CardTitle className="text-xs font-semibold text-muted-foreground">
                      Quick Links &amp; Custom Info
                    </CardTitle>
                    <ActionIconButton
                      size="xs"
                      icon={Plus}
                      label="Add project reference"
                      tooltip="Add link or note"
                      tone="primary"
                      onClick={() => {
                        setEditingLinkIndex(null);
                        setLinkLabel("");
                        setLinkUrl("");
                        setLinkValue("");
                        setLinkType("link");
                        setLinkDialogOpen(true);
                      }}
                    />
                  </CardHeader>
                  <CardContent className="p-3 flex-1 overflow-y-auto min-h-[68px]">
                    {!project.links || project.links.length === 0 ? (
                      <p className="text-muted-foreground italic text-xs">
                        No quick links or custom info added yet. Click the plus icon
                        to add documentation links or non-sensitive reference info.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {project.links.map((link, idx) => (
                          <div
                            key={idx}
                            className="group flex items-center justify-between p-2.5 rounded-lg border border-border/60 bg-muted/25 hover:bg-muted/45 transition-colors"
                          >
                            {link.isText ? (
                              <div className="flex items-start gap-2.5 text-sm text-foreground font-medium min-w-0 flex-1 mr-2">
                                <FileText className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
                                <div className="min-w-0 flex-1">
                                  <span className="text-xs text-muted-foreground block font-medium mb-0.5">
                                    {link.label}
                                  </span>
                                  <span className="break-all whitespace-pre-wrap select-text text-xs leading-relaxed font-mono bg-muted/40 px-1.5 py-0.5 rounded border border-border/20 inline-block w-full">
                                    {link.value}
                                  </span>
                                </div>
                              </div>
                            ) : (
                              <a
                                href={link.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center gap-2 text-sm text-foreground hover:text-primary hover:underline font-medium min-w-0 flex-1 mr-2"
                              >
                                <Globe className="h-4 w-4 text-muted-foreground shrink-0" />
                                <span className="truncate">{link.label}</span>
                                <ExternalLink className="h-3 w-3 text-muted-foreground shrink-0 opacity-60" />
                              </a>
                            )}
                            <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 focus-within:opacity-100 transition-opacity">
                              <ActionIconButton
                                size="xs"
                                icon={Pencil}
                                label={`Edit ${link.label}`}
                                onClick={() => {
                                  setEditingLinkIndex(idx);
                                  setLinkLabel(link.label);
                                  setLinkUrl(link.url ?? "");
                                  setLinkValue(link.value ?? "");
                                  setLinkType(link.isText ? "text" : "link");
                                  setLinkDialogOpen(true);
                                }}
                              />
                              <ActionIconButton
                                size="xs"
                                icon={Trash2}
                                label={`Delete ${link.label}`}
                                tone="destructive"
                                onClick={() => setDeleteLinkIndex(idx)}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="deploy-sync">
            {currentTab === "deploy" && activatedTabs.has("deploy") && (
              <GitDeployTab
                projectId={projectId}
                environments={environments}
                defaultRepo={project?.github_repo}
                hideEnvSelector
              />
            )}
            {currentTab === "sync" && activatedTabs.has("sync") && (
              <SyncTab projectId={projectId} environments={environments} />
            )}
          </TabsContent>

          <TabsContent value="backups">
            {activatedTabs.has("backups") && (
              <BackupsTab projectId={projectId} environments={environments} />
            )}
          </TabsContent>

          <TabsContent value="wordpress">
            {currentTab === "plugins" && activatedTabs.has("plugins") && (
              <PluginsTab
                projectId={projectId}
                environments={environments}
                hideEnvSelector
              />
            )}
            {currentTab === "themes" && activatedTabs.has("themes") && (
              <ThemesTab projectId={projectId} environments={environments} />
            )}
            {currentTab === "wp-core" && activatedTabs.has("wp-core") && (
              <WpCoreTab environments={environments} />
            )}
          </TabsContent>

          <TabsContent value="files-tools">
            {currentTab === "tools" && activatedTabs.has("tools") && (
              <ToolsTab environments={environments} />
            )}
            {currentTab === "files-config" &&
              activatedTabs.has("files-config") && (
                <RemoteOpsTab
                  projectId={projectId}
                  projectName={project.name}
                  environments={environments}
                />
              )}
          </TabsContent>

          <TabsContent value="security-logs">
            {currentTab === "security" && activatedTabs.has("security") && (
              <SecurityTab projectId={projectId} environments={environments} />
            )}
            {currentTab === "drift" && activatedTabs.has("drift") && (
              <DriftTab projectId={projectId} environments={environments} />
            )}
            {currentTab === "activity" && activatedTabs.has("activity") && (
              <ProjectHistoryTab projectId={projectId} />
            )}
          </TabsContent>
        </Tabs>
      </div>

      <Dialog open={linkDialogOpen} onOpenChange={setLinkDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingLinkIndex !== null ? "Edit Item" : "Add Reference Info"}
            </DialogTitle>
            <DialogDescription>
              Save web URLs and non-sensitive reference info. Common credential
              formats are rejected; save secrets in the relevant credential
              settings.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Type *</Label>
              <Select
                value={linkType}
                onValueChange={(v: "link" | "text") => setLinkType(v)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="link">Web Link / URL</SelectItem>
                  <SelectItem value="text">Non-sensitive Reference</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="link-label" className="text-xs font-semibold">
                Label *
              </Label>
              <Input
                id="link-label"
                placeholder={
                  linkType === "link"
                    ? "e.g. Staging phpMyAdmin, Client Portal"
                    : "e.g. Support hours, deployment window"
                }
                value={linkLabel}
                onChange={(e) => setLinkLabel(e.target.value)}
              />
            </div>
            {linkType === "link" ? (
              <div className="space-y-1.5">
                <Label htmlFor="link-url" className="text-xs font-semibold">
                  URL *
                </Label>
                <Input
                  id="link-url"
                  placeholder="e.g. https://domain.com/path"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="link-value" className="text-xs font-semibold">
                  Value / Text Content *
                </Label>
                <Textarea
                  id="link-value"
                  placeholder="Enter non-sensitive reference information..."
                  value={linkValue}
                  onChange={(e) => setLinkValue(e.target.value)}
                  className="min-h-[100px] resize-y"
                />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setLinkDialogOpen(false)}
              disabled={updateProjectMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={() => {
                if (!linkLabel.trim()) {
                  toast({ title: "Label is required", variant: "destructive" });
                  return;
                }
                if (linkType === "link" && !linkUrl.trim()) {
                  toast({
                    title: "URL is required for web links",
                    variant: "destructive",
                  });
                  return;
                }
                if (linkType === "text" && !linkValue.trim()) {
                  toast({
                    title: "Value is required for custom info",
                    variant: "destructive",
                  });
                  return;
                }

                let finalItem: ProjectLink;
                if (linkType === "link") {
                  let formattedUrl = linkUrl.trim();
                  if (!/^https?:\/\//i.test(formattedUrl)) {
                    formattedUrl = `https://${formattedUrl}`;
                  }
                  finalItem = {
                    label: linkLabel.trim(),
                    url: formattedUrl,
                    isText: false,
                  };
                } else {
                  finalItem = {
                    label: linkLabel.trim(),
                    value: linkValue.trim(),
                    isText: true,
                  };
                }

                const updated = [...(project.links ?? [])];
                if (editingLinkIndex !== null) {
                  updated[editingLinkIndex] = finalItem;
                } else {
                  updated.push(finalItem);
                }

                updateProjectMutation.mutate(
                  { links: updated },
                  { onSuccess: () => setLinkDialogOpen(false) },
                );
              }}
              disabled={updateProjectMutation.isPending}
            >
              {updateProjectMutation.isPending && (
                <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
              )}
              {editingLinkIndex !== null ? "Save Changes" : "Add Item"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ProjectFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        initial={
          project as unknown as Parameters<
            typeof ProjectFormDialog
          >[0]["initial"]
        }
        clients={clients}
        hostingPackages={hostingPkgs}
        supportPackages={supportPkgs}
        onSuccess={() => {
          qc.invalidateQueries({ queryKey: ["project", projectId] });
          qc.invalidateQueries({ queryKey: ["projects"] });
          setEditOpen(false);
        }}
      />

      <ArchiveDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        projectName={project.name}
        onConfirm={(options) => archiveMutation.mutate(options)}
        isPending={archiveMutation.isPending}
      />

      <RestoreDialog
        open={restoreOpen}
        onOpenChange={setRestoreOpen}
        environments={environments}
        onConfirm={(selections) => restoreMutation.mutate(selections)}
        isPending={restoreMutation.isPending}
      />

      <AlertDialog
        open={discardNotesOpen}
        onOpenChange={setDiscardNotesOpen}
        title="Discard unsaved notes?"
        description="You have unsaved edits to Project Notes. Leaving now will discard your changes."
        confirmLabel="Discard Changes"
        confirmVariant="destructive"
        onConfirm={() => {
          setDiscardNotesOpen(false);
          setIsEditingNotes(false);
          setNotesText(project.notes ?? "");
        }}
      />

      <AlertDialog
        open={deleteLinkIndex !== null}
        onOpenChange={(open) => !open && setDeleteLinkIndex(null)}
        title="Delete Quick Link"
        description={
          deleteLinkIndex !== null && project.links?.[deleteLinkIndex]
            ? `Remove "${project.links[deleteLinkIndex].label}" from Quick Links & Credentials?`
            : "Remove this quick link?"
        }
        confirmLabel="Delete"
        confirmVariant="destructive"
        isPending={updateProjectMutation.isPending}
        onConfirm={() => {
          if (deleteLinkIndex === null) return;
          const updated = (project.links ?? []).filter(
            (_, i) => i !== deleteLinkIndex,
          );
          updateProjectMutation.mutate(
            { links: updated },
            { onSuccess: () => setDeleteLinkIndex(null) },
          );
        }}
      />
    </div>
  );
}
