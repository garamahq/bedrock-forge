import { useState, useRef, useEffect, Fragment } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  ScanLine,
  RefreshCw,
  ArrowUpCircle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Plus,
  Trash2,
  RotateCcw,
  Package,
  Pencil,
  Code2,
  GitBranch,
  Power,
  Search,
  ChevronDown,
  ChevronUp,
  X,
  Key,
} from "lucide-react";

import { toast } from "@/hooks/use-toast";
import { ActionIconButton } from "@/components/ui/action-icon-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { Checkbox } from "@/components/ui/checkbox";
import { BulkActionsBar } from "@/components/ui/bulk-actions-bar";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/crud";
import { useWebSocketEvent, useSubscribeEnvironment } from "@/lib/websocket";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PluginExecutionLogCard } from "./components/PluginExecutionLogCard";
import { MustUsePluginsCard } from "./components/MustUsePluginsCard";
import { ComposerJsonDialog } from "./components/ComposerJsonDialog";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import { Environment, Plugin, CustomCatalogRow } from "./types";
import {
  parseScanPlugins,
  resolvePluginConfirmMeta,
  type PluginConfirmAction,
} from "./utils";
import {
  usePluginScans,
  useJobExecutionLog,
  useCustomCatalog,
  useEnvCustomPlugins,
  useScanMutation,
  useUpdateAllMutation,
  useRemovePluginMutation,
  useUpdatePluginMutation,
  useChangeConstraintMutation,
  useToggleStatusMutation,
  useMigrateToComposerMutation,
  useUninstallCustomMutation,
  useUpdateCustomMutation,
  useInstallCustomMutation,
  useCheckVersionsMutation,
  useComposerReadMutation,
  useCreateCustomPluginMutation,
  usePluginBulkActions,
} from "./hooks";
import { useGithubReadiness } from "@/pages/settings/integrations/hooks";

import { AddPluginDialog } from "./components/AddPluginDialog";
import { ConfirmPluginActionDialog } from "./components/ConfirmPluginActionDialog";
import { EditConstraintDialog } from "./components/EditConstraintDialog";
import { PluginUpdateScheduleCard } from "./components/PluginUpdateScheduleCard";
import { GithubCatalogCard } from "./components/GithubCatalogCard";
import {
  CustomPluginFormDialog,
  CustomPluginFormData,
  EMPTY_CUSTOM_PLUGIN_FORM,
} from "@/components/CustomPluginFormDialog";

export function PluginsTab({
  environments,
  hideEnvSelector = false,
}: {
  projectId: number;
  environments: Environment[];
  hideEnvSelector?: boolean;
}) {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const envParam = searchParams.get("env");
  const initialEnvId = envParam ? Number(envParam) : null;
  const validInitialEnv = environments.find((e) => e.id === initialEnvId)
    ? initialEnvId
    : (environments[0]?.id ?? null);

  const [selectedEnvId, setSelectedEnvId] = useState<number | null>(
    validInitialEnv,
  );

  // Sync when EnvironmentQuickBar updates ?env= in URL
  useEffect(() => {
    const urlEnvId = envParam ? Number(envParam) : null;
    if (
      urlEnvId &&
      urlEnvId !== selectedEnvId &&
      environments.some((e) => e.id === urlEnvId)
    ) {
      setSelectedEnvId(urlEnvId);
      setSearch("");
      if (scanningEnvIdRef.current !== urlEnvId) setScanning(false);
    }
  }, [envParam, environments]);

  const handleSelectEnv = (newEnvId: number) => {
    setSelectedEnvId(newEnvId);
    setSearch("");
    if (scanningEnvIdRef.current !== newEnvId) setScanning(false);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("env", String(newEnvId));
        return next;
      },
      { replace: true },
    );
  };

  const [search, setSearch] = useState("");
  const [pluginFilter, setPluginFilter] = useState<
    "all" | "wpackagist" | "monorepo" | "manual"
  >("all");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "active" | "inactive"
  >("all");
  const [updateFilter, setUpdateFilter] = useState<"all" | "updates">("all");
  const [selectedSlugs, setSelectedSlugs] = useState<Set<string>>(new Set());
  const [expandedSlugs, setExpandedSlugs] = useState<Set<string>>(new Set());

  useEffect(() => {
    setSelectedSlugs(new Set());
    setExpandedSlugs(new Set());
  }, [selectedEnvId, pluginFilter, statusFilter, updateFilter]);

  const [scanning, setScanning] = useState(false);
  const [managingJobId, setManagingJobId] = useState<string | null>(null);
  const [lastJobExecutionId, setLastJobExecutionId] = useState<number | null>(
    null,
  );
  const [showLogPanel, setShowLogPanel] = useState<boolean>(false);
  const [lastJobStatus, setLastJobStatus] = useState<
    "idle" | "running" | "completed" | "failed"
  >("idle");
  const [lastJobKind, setLastJobKind] = useState<"action" | "scan">("action");
  const [lastJobError, setLastJobError] = useState<string | null>(null);
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [registerGithubOpen, setRegisterGithubOpen] = useState(false);
  const [linkGithubInitial, setLinkGithubInitial] =
    useState<CustomPluginFormData | null>(null);
  const [userSectionView, setUserSectionView] = useState<
    "all" | "installed" | "github" | "mu" | null
  >(() => {
    const param = searchParams.get("section");
    if (
      param === "all" ||
      param === "installed" ||
      param === "github" ||
      param === "mu"
    ) {
      return param;
    }
    return null;
  });
  const createCustomPluginMutation = useCreateCustomPluginMutation();
  const { data: githubReadiness } = useGithubReadiness();
  const [actionDialogState, setActionDialogState] = useState<{
    open: boolean;
    action: PluginConfirmAction | null;
    slug: string | null;
  }>({ open: false, action: null, slug: null });
  const [editConstraintPlugin, setEditConstraintPlugin] =
    useState<Plugin | null>(null);
  const [composerViewOpen, setComposerViewOpen] = useState(false);
  const [composerReadLoading, setComposerReadLoading] = useState(false);
  const [composerReadData, setComposerReadData] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [composerReadExecId, setComposerReadExecId] = useState<number | null>(
    null,
  );

  const scanningEnvIdRef = useRef<number | null>(null);
  const scanJobIdRef = useRef<string | null>(null);
  const scanStartedAtRef = useRef<number>(0);
  const managingJobIdRef = useRef<string | null>(null);
  const composerReadJobIdRef = useRef<string | null>(null);
  const composerReadExecIdRef = useRef<number | null>(null);
  const [customJobId, setCustomJobId] = useState<string | null>(null);
  const customJobIdRef = useRef<string | null>(null);

  useSubscribeEnvironment(selectedEnvId);

  const invalidatePluginState = (envId: number | null | undefined) => {
    if (!envId) return;
    qc.invalidateQueries({ queryKey: ["plugin-scans", envId] });
    qc.invalidateQueries({ queryKey: ["env-custom-plugins", envId] });
    qc.invalidateQueries({ queryKey: ["custom-plugins"] });
  };

  const waitForFollowUpScan = (
    envId: number | null | undefined,
    startedAtMs = Date.now(),
  ) => {
    if (!envId) return;
    setScanning(true);
    scanningEnvIdRef.current = envId;
    scanJobIdRef.current = null;
    scanStartedAtRef.current = startedAtMs;
  };

  const completeTrackedAction = (
    envId: number | null | undefined,
    refreshStartedAtMs = Date.now(),
  ) => {
    setManagingJobId(null);
    managingJobIdRef.current = null;
    setCustomJobId(null);
    customJobIdRef.current = null;
    invalidatePluginState(envId);
    waitForFollowUpScan(envId, refreshStartedAtMs);
    setLastJobStatus("completed");
    setLastJobError(null);
  };

  const failTrackedAction = (
    envId: number | null | undefined,
    error: string | null | undefined,
  ) => {
    setManagingJobId(null);
    managingJobIdRef.current = null;
    setCustomJobId(null);
    customJobIdRef.current = null;
    setScanning(false);
    scanningEnvIdRef.current = null;
    scanJobIdRef.current = null;
    invalidatePluginState(envId);
    setLastJobStatus("failed");
    setLastJobError(error ?? "An unexpected error occurred");
  };

  useWebSocketEvent("job:completed", (data) => {
    const event = data as {
      queueName: string;
      jobId?: string;
      environmentId?: number;
    };

    if (event.queueName === "custom-plugins") {
      if (event.jobId != null && event.jobId === customJobIdRef.current) {
        completeTrackedAction(event.environmentId ?? selectedEnvId);
      }
      return;
    }

    if (event.queueName !== "plugin-scans") return;

    const isTrackedScanJob =
      event.jobId != null && event.jobId === scanJobIdRef.current;
    const isScanJob =
      event.environmentId === scanningEnvIdRef.current || isTrackedScanJob;
    if (isScanJob) {
      const envId = event.environmentId ?? scanningEnvIdRef.current;
      setScanning(false);
      scanningEnvIdRef.current = null;
      scanJobIdRef.current = null;
      invalidatePluginState(envId);
      if (isTrackedScanJob) setLastJobStatus("completed");
    }

    const isManageJob =
      event.jobId != null && event.jobId === managingJobIdRef.current;
    if (isManageJob) {
      completeTrackedAction(event.environmentId ?? selectedEnvId);
    }

    const isComposerRead =
      event.jobId != null && event.jobId === composerReadJobIdRef.current;
    if (isComposerRead) {
      composerReadJobIdRef.current = null;
      composerReadExecIdRef.current = null;
    }
  });

  useWebSocketEvent("job:failed", (data) => {
    const event = data as {
      queueName: string;
      jobId?: string;
      environmentId?: number;
      error?: string;
    };

    if (event.queueName === "custom-plugins") {
      if (event.jobId != null && event.jobId === customJobIdRef.current) {
        failTrackedAction(event.environmentId ?? selectedEnvId, event.error);
        toast({
          title: "Custom plugin operation failed",
          description: event.error ?? "An unexpected error occurred",
          variant: "destructive",
        });
      }
      return;
    }

    if (event.queueName !== "plugin-scans") return;

    const isTrackedScanJob =
      event.jobId != null && event.jobId === scanJobIdRef.current;
    const isScanJob =
      event.environmentId === scanningEnvIdRef.current || isTrackedScanJob;
    if (isScanJob) {
      setScanning(false);
      scanningEnvIdRef.current = null;
      scanJobIdRef.current = null;
      if (isTrackedScanJob) {
        setLastJobStatus("failed");
        setLastJobError(event.error ?? "An unexpected error occurred");
        toast({
          title: "Plugin scan failed",
          description: event.error ?? "An unexpected error occurred",
          variant: "destructive",
        });
      } else {
        toast({
          title: "Plugin refresh failed",
          description:
            event.error ??
            "The action completed, but the follow-up scan failed.",
          variant: "destructive",
        });
      }
    }

    const isManageJob =
      event.jobId != null && event.jobId === managingJobIdRef.current;
    if (isManageJob) {
      failTrackedAction(event.environmentId ?? selectedEnvId, event.error);
      toast({
        title: "Plugin operation failed",
        description: event.error ?? "An unexpected error occurred",
        variant: "destructive",
      });
    }

    const isComposerRead =
      event.jobId != null && event.jobId === composerReadJobIdRef.current;
    if (isComposerRead) {
      composerReadJobIdRef.current = null;
      composerReadExecIdRef.current = null;
      setComposerReadExecId(null);
      setComposerReadLoading(false);
      toast({
        title: "Failed to read composer.json",
        description: event.error ?? "An unexpected error occurred",
        variant: "destructive",
      });
    }
  });

  const { data: scans, isLoading } = usePluginScans(selectedEnvId);
  const latestScan = scans?.items?.[0];

  const isLogEnabled =
    lastJobExecutionId != null &&
    (lastJobStatus === "running" || !!managingJobId || !!customJobId);
  const { data: lastJobLog } = useJobExecutionLog(
    lastJobExecutionId,
    isLogEnabled,
  );
  const { data: composerJobLog } = useJobExecutionLog(
    composerReadExecId,
    composerReadLoading,
  );

  useEffect(() => {
    if (!lastJobLog) return;
    const envId = selectedEnvId;
    if (lastJobLog.status === "completed") {
      if (lastJobKind === "scan") {
        setScanning(false);
        scanningEnvIdRef.current = null;
        scanJobIdRef.current = null;
        invalidatePluginState(envId);
        setLastJobStatus("completed");
        setLastJobError(null);
      } else {
        completeTrackedAction(
          envId,
          lastJobLog.completed_at
            ? new Date(lastJobLog.completed_at).getTime()
            : Date.now(),
        );
      }
    } else if (
      lastJobLog.status === "failed" ||
      lastJobLog.status === "dead_letter"
    ) {
      if (lastJobKind === "scan") {
        setScanning(false);
        scanningEnvIdRef.current = null;
        scanJobIdRef.current = null;
        setLastJobStatus("failed");
        setLastJobError(
          lastJobLog.last_error ?? "An unexpected error occurred",
        );
      } else {
        failTrackedAction(envId, lastJobLog.last_error);
      }
    }
  }, [lastJobLog?.status, lastJobLog?.last_error, selectedEnvId, lastJobKind]);

  useEffect(() => {
    if (!composerJobLog || !composerReadLoading) return;
    if (composerJobLog.status === "completed") {
      const entry = composerJobLog.execution_log?.find(
        (e) => e.step === "composer-read-result",
      );
      if (entry?.detail) {
        try {
          setComposerReadData(
            JSON.parse(entry.detail) as Record<string, unknown>,
          );
        } catch {
          setComposerReadData(null);
          toast({
            title: "composer.json could not be parsed",
            description:
              "The remote file was read but did not contain valid JSON.",
            variant: "destructive",
          });
        }
      } else {
        setComposerReadData(null);
      }
      setComposerReadLoading(false);
      composerReadJobIdRef.current = null;
      composerReadExecIdRef.current = null;
    } else if (
      composerJobLog.status === "failed" ||
      composerJobLog.status === "dead_letter"
    ) {
      setComposerReadLoading(false);
      composerReadJobIdRef.current = null;
      composerReadExecIdRef.current = null;
      toast({
        title: "Failed to read composer.json",
        description:
          composerJobLog.last_error ?? "An unexpected error occurred",
        variant: "destructive",
      });
    }
  }, [
    composerJobLog?.status,
    composerJobLog?.last_error,
    composerJobLog?.execution_log,
    composerReadLoading,
  ]);

  const {
    data: customCatalog = [],
    isError: customCatalogError,
    refetch: refetchCustomCatalog,
  } = useCustomCatalog();
  const {
    data: envCustomPlugins = [],
    isError: envCustomPluginsError,
    refetch: refetchEnvCustomPlugins,
  } = useEnvCustomPlugins(selectedEnvId);

  const customCatalogBySlug = new Map(customCatalog.map((p) => [p.slug, p]));
  const envCustomBySlug = new Map(
    envCustomPlugins.map((entry) => [entry.custom_plugin.slug, entry]),
  );

  useEffect(() => {
    if (scanning && latestScan) {
      const scannedAt = new Date(latestScan.scanned_at).getTime();
      if (scannedAt > scanStartedAtRef.current) {
        setScanning(false);
        scanningEnvIdRef.current = null;
        scanJobIdRef.current = null;
      }
    }
  }, [scanning, latestScan?.scanned_at]);

  const handleJobQueued = (
    data: { jobExecutionId?: number; bullJobId?: string },
    kind: "action" | "scan" = "action",
  ) => {
    const execId = data?.jobExecutionId ?? null;
    setLastJobExecutionId(execId);
    setLastJobKind(kind);
    if (execId) {
      setLastJobStatus("running");
      setLastJobError(null);
      setShowLogPanel(true);
    }
  };

  const scanMutation = useScanMutation(selectedEnvId!, {
    onSuccess: (data) => {
      setScanning(true);
      scanningEnvIdRef.current = selectedEnvId;
      scanJobIdRef.current = data?.bullJobId ?? null;
      scanStartedAtRef.current = Date.now();
      handleJobQueued(data, "scan");
    },
  });

  const updateAllMutation = useUpdateAllMutation(selectedEnvId!, {
    onSuccess: (data) => {
      const jobId = data?.bullJobId ?? null;
      setManagingJobId(jobId);
      managingJobIdRef.current = jobId;
      handleJobQueued(data);
    },
  });

  const removePluginMutation = useRemovePluginMutation(selectedEnvId!, {
    onSuccess: (data) => {
      const jobId = data?.bullJobId ?? null;
      setManagingJobId(jobId);
      managingJobIdRef.current = jobId;
      handleJobQueued(data);
    },
  });

  const updatePluginMutation = useUpdatePluginMutation(selectedEnvId!, {
    onSuccess: (data) => {
      const jobId = data?.bullJobId ?? null;
      setManagingJobId(jobId);
      managingJobIdRef.current = jobId;
      handleJobQueued(data);
    },
  });

  const changeConstraintMutation = useChangeConstraintMutation(selectedEnvId!, {
    onSuccess: (data) => {
      const jobId = data?.bullJobId ?? null;
      setManagingJobId(jobId);
      managingJobIdRef.current = jobId;
      setEditConstraintPlugin(null);
      handleJobQueued(data);
    },
  });

  const toggleStatusMutation = useToggleStatusMutation(selectedEnvId!, {
    onSuccess: (data) => {
      const jobId = data?.bullJobId ?? null;
      setManagingJobId(jobId);
      managingJobIdRef.current = jobId;
      handleJobQueued(data);
    },
  });

  const migrateToComposerMutation = useMigrateToComposerMutation(
    selectedEnvId!,
    {
      onSuccess: (data) => {
        const jobId = data?.bullJobId ?? null;
        setManagingJobId(jobId);
        managingJobIdRef.current = jobId;
        handleJobQueued(data);
      },
    },
  );

  const uninstallCustomMutation = useUninstallCustomMutation(selectedEnvId!, {
    onSuccess: (data) => {
      const jobId = data?.bullJobId ?? null;
      setCustomJobId(jobId);
      customJobIdRef.current = jobId;
      handleJobQueued(data);
    },
  });

  const updateCustomMutation = useUpdateCustomMutation(selectedEnvId!, {
    onSuccess: (data) => {
      const jobId = data?.bullJobId ?? null;
      setCustomJobId(jobId);
      customJobIdRef.current = jobId;
      handleJobQueued(data);
    },
  });

  const installCustomMutation = useInstallCustomMutation(selectedEnvId!, {
    onSuccess: (data) => {
      const jobId = data?.bullJobId ?? null;
      setCustomJobId(jobId);
      customJobIdRef.current = jobId;
      handleJobQueued(data);
    },
  });

  const checkVersionsMutation = useCheckVersionsMutation(selectedEnvId!);

  const composerReadMutation = useComposerReadMutation(selectedEnvId!, {
    onSuccess: (data) => {
      composerReadJobIdRef.current = data?.bullJobId ?? null;
      composerReadExecIdRef.current = data?.jobExecutionId ?? null;
      setComposerReadExecId(data?.jobExecutionId ?? null);
      setComposerReadLoading(true);
      setComposerReadData(null);
      setComposerViewOpen(true);
    },
  });

  const {
    bulkProcessing,
    bulkActionProgress,
    bulkOutcome,
    clearBulkOutcome,
    runBulkToggleStatus,
    runBulkUpdate,
    runBulkDelete,
  } = usePluginBulkActions(selectedEnvId, {
    onPartialFailure: (failedSlugs) => setSelectedSlugs(new Set(failedSlugs)),
    onCompleteSuccess: () => setSelectedSlugs(new Set()),
  });

  if (environments.length === 0) {
    return (
      <div className="text-center py-12 text-muted-foreground">
        <ScanLine className="h-10 w-10 mx-auto mb-3 opacity-40" />
        <p className="font-medium">No environments configured</p>
        <p className="text-sm mt-1">Add an environment first to scan plugins</p>
      </div>
    );
  }

  const { isBedrock, plugins, muPlugins } = parseScanPlugins(latestScan);
  const scanPluginBySlug = new Map(plugins.map((p) => [p.slug, p]));
  const composerManaged = plugins.filter((p) => p.managed_by_composer).length;
  const monorepoManaged = plugins.filter((p) => !!p.managed_by_monorepo).length;
  const manualCount = plugins.filter(
    (p) => !p.managed_by_composer && !p.managed_by_monorepo,
  ).length;

  const hasUpdate = (plugin: Plugin) => {
    const customEntry = envCustomBySlug.get(plugin.slug);
    if (
      plugin.managed_by_monorepo &&
      customEntry?.latest_version &&
      plugin.version !== customEntry.latest_version
    ) {
      return true;
    }
    return plugin.update_available;
  };

  const updatesAvailable = plugins.filter(hasUpdate).length;

  const filtered = plugins.filter((p) => {
    if (pluginFilter === "wpackagist" && !p.managed_by_composer) return false;
    if (pluginFilter === "monorepo" && !p.managed_by_monorepo) return false;
    if (
      pluginFilter === "manual" &&
      (p.managed_by_composer || p.managed_by_monorepo)
    )
      return false;
    if (statusFilter === "active" && p.status !== "active") return false;
    if (statusFilter === "inactive" && p.status !== "inactive") return false;
    if (updateFilter === "updates" && !hasUpdate(p)) return false;

    if (search) {
      const q = search.toLowerCase();
      return (
        p.name.toLowerCase().includes(q) ||
        (p.author?.toLowerCase().includes(q) ?? false) ||
        p.slug.toLowerCase().includes(q)
      );
    }
    return true;
  });

  useEffect(() => {
    const visibleSlugs = new Set(filtered.map((plugin) => plugin.slug));
    setSelectedSlugs((previous) => {
      const next = new Set(
        [...previous].filter((slug) => visibleSlugs.has(slug)),
      );
      return next.size === previous.size ? previous : next;
    });
  }, [filtered]);

  const isBusy = scanMutation.isPending || scanning || bulkProcessing;
  const isManaging =
    !!managingJobId ||
    updateAllMutation.isPending ||
    removePluginMutation.isPending ||
    updatePluginMutation.isPending ||
    changeConstraintMutation.isPending ||
    toggleStatusMutation.isPending ||
    migrateToComposerMutation.isPending ||
    !!customJobId ||
    installCustomMutation.isPending ||
    updateCustomMutation.isPending ||
    uninstallCustomMutation.isPending ||
    bulkProcessing;

  const customCatalogRows: CustomCatalogRow[] = customCatalog.map((catalog) => {
    const entry = envCustomBySlug.get(catalog.slug);
    const scanned = scanPluginBySlug.get(catalog.slug);
    const installedVersion =
      scanned?.version ?? entry?.installed_version ?? null;
    const latestVersion =
      entry?.latest_version ?? catalog.latest_version ?? null;
    const updateAvailable =
      !!latestVersion &&
      !!installedVersion &&
      latestVersion !== installedVersion;
    let statusLabel = "Not installed";
    let statusTone: CustomCatalogRow["statusTone"] = "muted";

    if (scanned?.status === "active") {
      statusLabel = "Active";
      statusTone = "success";
    } else if (scanned?.status === "inactive") {
      statusLabel = "Inactive";
      statusTone = "default";
    } else if (entry) {
      statusLabel = "Installed";
      statusTone = "default";
    } else if (scanned) {
      statusLabel = "Detected";
      statusTone = "warning";
    }

    return {
      catalog,
      entry,
      scanned,
      statusLabel,
      statusTone,
      installedVersion,
      latestVersion,
      updateAvailable,
    };
  });

  const handleResetAndRefresh = () => {
    setLastJobError(null);
    setLastJobStatus("idle");
    setManagingJobId(null);
    managingJobIdRef.current = null;
    setCustomJobId(null);
    customJobIdRef.current = null;
    setScanning(false);
    scanningEnvIdRef.current = null;
    scanJobIdRef.current = null;
    invalidatePluginState(selectedEnvId);
    scanMutation.mutate();
  };

  const sectionView: "all" | "installed" | "github" | "mu" =
    userSectionView ??
    (plugins.length === 0 && !isLoading && !scanning ? "all" : "installed");

  const handleSelectSection = (
    nextSection: "all" | "installed" | "github" | "mu",
  ) => {
    setUserSectionView(nextSection);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("section", nextSection);
        return next;
      },
      { replace: true },
    );
  };

  return (
    <div className="space-y-4">
      {/* Top action bar + Section switcher */}
      <div className="flex flex-wrap items-center gap-2.5">
        {!hideEnvSelector && (
          <Select
            value={selectedEnvId?.toString()}
            onValueChange={(v) => handleSelectEnv(Number(v))}
          >
            <SelectTrigger className="w-56">
              <SelectValue placeholder="Select environment…" />
            </SelectTrigger>
            <SelectContent>
              {environments.map((e) => (
                <SelectItem key={e.id} value={e.id.toString()}>
                  <span className="capitalize">{e.type}</span>
                  <span className="text-muted-foreground ml-1.5 text-xs">
                    ({e.server.name})
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        <div
          role="group"
          aria-label="Plugin workspace sections"
          className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-border/60 bg-muted/40 p-1"
        >
          {(
            [
              ["installed", `Installed (${plugins.length})`, null],
              [
                "github",
                `GitHub Catalog (${customCatalogRows.length})`,
                <GitBranch key="gh-icon" className="h-3.5 w-3.5" />,
              ],
              ...(muPlugins.length > 0
                ? [["mu", `MU-Plugins (${muPlugins.length})`, null] as const]
                : []),
              ["all", "All", null],
            ] as ReadonlyArray<
              readonly [
                "all" | "installed" | "github" | "mu",
                string,
                React.ReactNode,
              ]
            >
          ).map(([id, label, icon]) => {
            const active = sectionView === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => handleSelectSection(id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-background text-primary shadow-2xs border border-border/60"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {icon}
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        <Button
          size="sm"
          variant="outline"
          onClick={handleResetAndRefresh}
          disabled={!selectedEnvId || isBusy}
          title="Force refresh plugin cache and re-scan environment"
        >
          {isBusy ? (
            <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
          ) : (
            <RefreshCw className="h-4 w-4 mr-1.5" />
          )}
          {scanning
            ? "Scanning…"
            : scanMutation.isPending
              ? "Queuing…"
              : "Refresh Plugins"}
        </Button>

        {isBedrock && (
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setShowAddDialog(true)}
              disabled={!selectedEnvId || isManaging}
            >
              <Plus className="h-4 w-4 mr-1.5" />
              Add Plugin
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                setActionDialogState({
                  open: true,
                  action: "updateAll",
                  slug: null,
                })
              }
              disabled={!selectedEnvId || isManaging || updatesAvailable === 0}
            >
              {updateAllMutation.isPending ? (
                <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
              ) : (
                <RotateCcw className="h-4 w-4 mr-1.5" />
              )}
              Update All
            </Button>
          </>
        )}

        <Button
          size="sm"
          variant="outline"
          onClick={() => setRegisterGithubOpen(true)}
          disabled={isManaging}
        >
          <GitBranch className="h-4 w-4 mr-1.5" />
          GitHub Plugin
        </Button>

        <Button size="sm" variant="ghost" asChild className="gap-1.5">
          <Link to="/settings/integrations?subtab=github">
            <Key className="h-3.5 w-3.5" />
            <span>GitHub Token</span>
            {githubReadiness && (
              <StatusBadge
                status={githubReadiness.configured ? "ready" : "warning"}
                label={githubReadiness.configured ? "Ready" : "Not set"}
              />
            )}
          </Link>
        </Button>

        {latestScan && (
          <p className="text-xs text-muted-foreground ml-auto">
            Last scanned: {new Date(latestScan.scanned_at).toLocaleString()}
          </p>
        )}
      </div>

      {/* Background job execution log panel */}
      {showLogPanel && lastJobExecutionId && (
        <PluginExecutionLogCard
          jobExecutionId={lastJobExecutionId}
          status={lastJobStatus}
          error={lastJobError}
          onClose={() => setShowLogPanel(false)}
          onResetAndRefresh={handleResetAndRefresh}
        />
      )}

      {(sectionView === "all" || sectionView === "installed") && (
        <>

      {/* Bedrock indicator */}
      {isBedrock && (
        <div className="flex items-center gap-2 flex-wrap">
          <Badge variant="secondary" className="gap-1.5">
            <Package className="h-3 w-3" />
            Bedrock / Composer
          </Badge>
          <span className="text-xs text-muted-foreground">
            {composerManaged} of {plugins.length} plugins managed by composer
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="px-2.5 text-xs gap-1.5 text-muted-foreground"
            disabled={
              !selectedEnvId ||
              composerReadMutation.isPending ||
              composerReadLoading
            }
            onClick={() => composerReadMutation.mutate()}
            title="View composer.json"
          >
            <Code2 className="h-3 w-3" />
            composer.json
          </Button>
          {isManaging && (
            <span className="flex items-center gap-1.5 text-xs text-info">
              <Loader2 className="h-3 w-3 animate-spin" />
              Running composer…
            </span>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="space-y-2">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-10 rounded-lg" />
          ))}
        </div>
      ) : !latestScan && !scanning ? (
        <div className="text-center py-12 border rounded-lg text-muted-foreground">
          <ScanLine className="h-10 w-10 mx-auto mb-3 opacity-40" />
          <p className="font-medium">No scan results yet</p>
          <p className="text-sm mt-1">
            Run a plugin scan to see installed plugins
          </p>
          <Button
            className="mt-4"
            size="sm"
            onClick={() => scanMutation.mutate()}
            disabled={isBusy}
          >
            <ScanLine className="h-4 w-4 mr-1.5" />
            Run First Scan
          </Button>
        </div>
      ) : scanning && !latestScan ? (
        <div className="text-center py-12 border rounded-lg text-muted-foreground">
          <Loader2 className="h-10 w-10 mx-auto mb-3 opacity-40 animate-spin" />
          <p className="font-medium">Scan in progress…</p>
          <p className="text-sm mt-1">
            Results will appear automatically when the scan completes
          </p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm text-muted-foreground">
              {plugins.length} plugins total
            </span>
            {updatesAvailable > 0 ? (
              <span className="text-sm text-warning font-medium">
                {updatesAvailable} update{updatesAvailable !== 1 ? "s" : ""}{" "}
                available
              </span>
            ) : plugins.length > 0 ? (
              <span className="text-sm text-success">
                All up to date
              </span>
            ) : null}
            {scanning && (
              <span className="flex items-center gap-1.5 text-sm text-info">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Refreshing…
              </span>
            )}
            <div className="relative ml-auto">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
              <Input
                className="pl-8 h-8 text-xs w-48"
                placeholder="Search plugins…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 bg-muted/20 p-2.5 rounded-lg border border-border/40">
            {isBedrock && (
              <div className="flex flex-wrap items-center gap-1 border-r pr-4 border-border/60">
                <span className="text-xs font-semibold text-muted-foreground mr-2">
                  Source:
                </span>
                {(
                  [
                    ["all", "All", plugins.length],
                    ["wpackagist", "Composer", composerManaged],
                    ["monorepo", "GitHub", monorepoManaged],
                    ["manual", "Manual", manualCount],
                  ] as [typeof pluginFilter, string, number][]
                ).map(([key, label, count]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setPluginFilter(key)}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                      pluginFilter === key
                        ? "bg-primary text-primary-foreground shadow-sm"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                  >
                    {label}
                    <span className="ml-1 opacity-70">({count})</span>
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1 border-r pr-4 border-border/60">
              <span className="text-xs font-semibold text-muted-foreground mr-2">
                Status:
              </span>
              {(
                [
                  ["all", "All", plugins.length],
                  [
                    "active",
                    "Active",
                    plugins.filter((p) => p.status === "active").length,
                  ],
                  [
                    "inactive",
                    "Inactive",
                    plugins.filter((p) => p.status === "inactive").length,
                  ],
                ] as [typeof statusFilter, string, number][]
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                    statusFilter === key
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  {label}
                  <span className="ml-1 opacity-70">({count})</span>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1">
              <span className="text-xs font-semibold text-muted-foreground mr-2">
                Updates:
              </span>
              {(
                [
                  ["all", "All", plugins.length],
                  ["updates", "Update Available", updatesAvailable],
                ] as [typeof updateFilter, string, number][]
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setUpdateFilter(key)}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                    updateFilter === key
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  {label}
                  {count > 0 && (
                    <span
                      className={`ml-1 px-1.5 py-0.5 text-xs rounded-full font-semibold ${
                        updateFilter === key
                          ? "bg-primary-foreground text-primary"
                          : "bg-warning/15 text-warning border border-warning/30"
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>

          {bulkOutcome && bulkOutcome.failed.length > 0 && (
            <div
              role="alert"
              className="rounded-lg border border-destructive/40 bg-destructive/10 p-3.5 text-xs space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-destructive">
                  Bulk {bulkOutcome.actionLabel}: {bulkOutcome.succeeded.length} succeeded,{" "}
                  {bulkOutcome.failed.length} failed
                </p>
                <ActionIconButton
                  size="xs"
                  icon={X}
                  label="Dismiss bulk operation summary"
                  tooltip="Dismiss"
                  tone="destructive"
                  onClick={clearBulkOutcome}
                />
              </div>
              <ul className="list-disc list-inside space-y-0.5 text-foreground">
                {bulkOutcome.failed.map((failure) => (
                  <li key={failure.slug}>
                    <code className="font-mono font-semibold">{failure.slug}</code>:{" "}
                    {failure.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="border border-border/75 bg-card rounded-xl overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
              <thead className="border-b bg-muted/40">
                <tr>
                  <th className="w-12 px-4 py-3 text-center">
                    <Checkbox
                      aria-label="Select all plugins"
                      checked={
                        filtered.length > 0 &&
                        filtered.every((p) => selectedSlugs.has(p.slug))
                      }
                      onCheckedChange={(checked) => {
                        if (checked) {
                          setSelectedSlugs(
                            new Set(filtered.map((p) => p.slug)),
                          );
                        } else {
                          setSelectedSlugs(new Set());
                        }
                      }}
                    />
                  </th>
                  <th className="w-10 px-0 py-3"></th>
                  <th className="text-left px-4 py-3 font-medium">Plugin</th>
                  <th className="text-left px-4 py-3 font-medium">Version</th>
                  <th className="text-left px-4 py-3 font-medium">Author</th>
                  <th className="text-left px-4 py-3 font-medium">WP Status</th>
                  <th className="text-left px-4 py-3 font-medium">Updates</th>
                  {isBedrock && (
                    <th className="text-left px-4 py-3 font-medium">Source</th>
                  )}
                  <th className="w-36 px-4 py-3 font-medium text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filtered.map((p, i) => {
                  const isSelected = selectedSlugs.has(p.slug);
                  const isExpanded = expandedSlugs.has(p.slug);
                  const customPlugin = customCatalogBySlug.get(p.slug);
                  const customEntry = envCustomBySlug.get(p.slug);
                  const customLatest = customEntry?.latest_version ?? null;
                  const customUpdateAvailable =
                    p.managed_by_monorepo &&
                    !!customLatest &&
                    p.version !== customLatest;
                  const updateAvailable =
                    p.update_available || customUpdateAvailable;
                  return (
                    <Fragment key={`${p.slug}-${i}`}>
                      <tr
                        className={`hover:bg-muted/20 transition-colors ${isSelected ? "bg-primary/5" : ""}`}
                      >
                        <td className="px-4 py-3 text-center">
                          <Checkbox
                            aria-label={`Select ${p.name}`}
                            checked={isSelected}
                            onCheckedChange={(checked) => {
                              setSelectedSlugs((prev) => {
                                const next = new Set(prev);
                                if (checked) {
                                  next.add(p.slug);
                                } else {
                                  next.delete(p.slug);
                                }
                                return next;
                              });
                            }}
                          />
                        </td>
                        <td className="px-0 py-3 text-center">
                          <ActionIconButton
                            size="xs"
                            icon={isExpanded ? ChevronUp : ChevronDown}
                            label={`${isExpanded ? "Collapse" : "Expand"} details for ${p.name}`}
                            tooltip={isExpanded ? "Hide details" : "Show details"}
                            tone={isExpanded ? "primary" : "neutral"}
                            onClick={() => {
                              setExpandedSlugs((prev) => {
                                const next = new Set(prev);
                                if (isExpanded) {
                                  next.delete(p.slug);
                                } else {
                                  next.add(p.slug);
                                }
                                return next;
                              });
                            }}
                          />
                        </td>
                        <td
                          className="px-4 py-3 cursor-pointer"
                          onClick={(e) => {
                            if (
                              (e.target as HTMLElement).closest(
                                "a, button, input",
                              )
                            )
                              return;
                            setExpandedSlugs((prev) => {
                              const next = new Set(prev);
                              if (isExpanded) {
                                next.delete(p.slug);
                              } else {
                                next.add(p.slug);
                              }
                              return next;
                            });
                          }}
                        >
                          <span className="font-medium">{p.name}</span>
                          {p.plugin_uri && (
                            <a
                              href={p.plugin_uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="ml-1.5 text-muted-foreground hover:text-foreground"
                            >
                              <ExternalLink className="h-3 w-3 inline" />
                            </a>
                          )}
                          <p className="text-xs text-muted-foreground font-mono">
                            {p.slug}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground font-mono text-xs">
                          {p.version}
                          {p.composer_constraint && (
                            <p className="text-muted-foreground/60">
                              {p.composer_constraint}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {p.author ?? "—"}
                        </td>
                        <td className="px-4 py-3">
                          {p.status === "active" ? (
                            <StatusBadge status="online" label="Active" className="text-xs font-semibold" />
                          ) : (
                            <StatusBadge status="inactive" label="Inactive" className="text-xs font-medium" />
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {updateAvailable ? (
                            <span className="flex items-center gap-1 text-warning text-xs font-medium">
                              <ArrowUpCircle className="h-3.5 w-3.5 shrink-0" />
                              {customLatest ??
                                p.latest_version ??
                                "Update available"}
                            </span>
                          ) : (
                            <span className="flex items-center gap-1 text-success text-xs">
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                              Up to date
                            </span>
                          )}
                        </td>
                        {isBedrock && (
                          <td className="px-4 py-3">
                            {p.managed_by_composer ? (
                              <div className="flex flex-col gap-0.5">
                                <Badge
                                  variant="outline"
                                  className="text-xs gap-1 w-fit"
                                >
                                  <Package className="h-2.5 w-2.5" />
                                  composer
                                </Badge>
                                {p.composer_constraint && (
                                  <span className="text-xs text-muted-foreground/70 font-mono">
                                    {p.composer_constraint}
                                  </span>
                                )}
                              </div>
                            ) : p.managed_by_monorepo ? (
                              <Badge
                                variant="secondary"
                                className="text-xs gap-1 w-fit"
                              >
                                <GitBranch className="h-2.5 w-2.5" />
                                GitHub
                              </Badge>
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                manual
                              </span>
                            )}
                          </td>
                        )}
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-0.5">
                            {/* Activation Toggle */}
                            {p.status === "active" ? (
                              <ActionIconButton
                                size="xs"
                                icon={Power}
                                label={`Deactivate ${p.name}`}
                                tooltip="Deactivate plugin"
                                tone="warning"
                                disabled={isManaging}
                                onClick={() =>
                                  setActionDialogState({
                                    open: true,
                                    action: "deactivate",
                                    slug: p.slug,
                                  })
                                }
                              />
                            ) : (
                              <ActionIconButton
                                size="xs"
                                icon={Power}
                                label={`Activate ${p.name}`}
                                tooltip="Activate plugin"
                                tone="success"
                                disabled={isManaging}
                                onClick={() =>
                                  setActionDialogState({
                                    open: true,
                                    action: "activate",
                                    slug: p.slug,
                                  })
                                }
                              />
                            )}

                            {/* Composer Constraint Editing */}
                            {isBedrock && p.managed_by_composer && (
                              <ActionIconButton
                                size="xs"
                                icon={Pencil}
                                label={`Edit constraint for ${p.name}`}
                                tooltip="Edit version constraint"
                                disabled={isManaging}
                                onClick={() => {
                                  setEditConstraintPlugin(p);
                                }}
                              />
                            )}

                            {/* Migrate Manual to Composer */}
                            {isBedrock &&
                              !p.managed_by_composer &&
                              !p.managed_by_monorepo &&
                              p.latest_version !== null && (
                                <ActionIconButton
                                  size="xs"
                                  icon={ArrowUpCircle}
                                  label={`Migrate ${p.name} to Composer`}
                                  tooltip="Migrate manual plugin to Composer dependency"
                                  tone="primary"
                                  disabled={isManaging}
                                  onClick={() =>
                                    setActionDialogState({
                                      open: true,
                                      action: "migrate",
                                      slug: p.slug,
                                    })
                                  }
                                />
                              )}

                            {/* Link manual plugin to GitHub Release */}
                            {!p.managed_by_composer &&
                              !p.managed_by_monorepo &&
                              !p.is_mu_plugin &&
                              !customPlugin && (
                                <ActionIconButton
                                  size="xs"
                                  icon={GitBranch}
                                  label={`Link GitHub for ${p.name}`}
                                  tooltip="Link this manual plugin to a GitHub repository"
                                  tone="primary"
                                  disabled={isManaging}
                                  onClick={() =>
                                    setLinkGithubInitial({
                                      name: p.name,
                                      slug: p.slug,
                                      description: p.description ?? "",
                                      repo_url: "",
                                      repo_path: ".",
                                      type: "plugin",
                                    })
                                  }
                                />
                              )}

                            {/* Public plugin updates */}
                            {updateAvailable && !p.managed_by_monorepo && (
                              <ActionIconButton
                                size="xs"
                                icon={RotateCcw}
                                label={`Update ${p.name}`}
                                tooltip={
                                  p.managed_by_composer
                                    ? "Update via Composer"
                                    : "Update via WP-CLI"
                                }
                                tone="primary"
                                disabled={isManaging}
                                onClick={() =>
                                  setActionDialogState({
                                    open: true,
                                    action: "update",
                                    slug: p.slug,
                                  })
                                }
                              />
                            )}

                            {/* GitHub custom plugin updates */}
                            {isBedrock &&
                              p.managed_by_monorepo &&
                              customUpdateAvailable && (
                                <ActionIconButton
                                  size="xs"
                                  icon={RotateCcw}
                                  label={`Update custom plugin ${p.name}`}
                                  tooltip="Update custom plugin"
                                  tone="warning"
                                  disabled={
                                    isManaging || updateCustomMutation.isPending
                                  }
                                  onClick={() => {
                                    if (customPlugin) {
                                      updateCustomMutation.mutate(
                                        customPlugin.id,
                                      );
                                    } else {
                                      toast({
                                        title: "Cannot update plugin",
                                        description:
                                          "Matching custom plugin record not found in catalog.",
                                        variant: "destructive",
                                      });
                                    }
                                  }}
                                />
                              )}

                            {/* Delete Action */}
                            {p.managed_by_monorepo ? (
                              <ActionIconButton
                                size="xs"
                                icon={Trash2}
                                label={`Remove ${p.name}`}
                                tooltip="Remove custom plugin"
                                tone="destructive"
                                disabled={isManaging}
                                onClick={() => {
                                  if (customPlugin) {
                                    uninstallCustomMutation.mutate(
                                      customPlugin.id,
                                    );
                                  } else {
                                    toast({
                                      title: "Cannot remove plugin",
                                      description:
                                        "Matching custom plugin record not found in catalog.",
                                      variant: "destructive",
                                    });
                                  }
                                }}
                              />
                            ) : (
                              <ActionIconButton
                                size="xs"
                                icon={Trash2}
                                label={`Remove ${p.name}`}
                                tooltip={
                                  p.managed_by_composer
                                    ? "Remove via Composer"
                                    : "Delete plugin files"
                                }
                                tone="destructive"
                                disabled={isManaging}
                                onClick={() =>
                                  setActionDialogState({
                                    open: true,
                                    action: "remove",
                                    slug: p.slug,
                                  })
                                }
                              />
                            )}
                          </div>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr className="bg-muted/10 border-t-0">
                          <td
                            colSpan={isBedrock ? 9 : 8}
                            className="px-6 py-4 border-t-0"
                          >
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
                              <div className="space-y-2">
                                <h4 className="font-semibold text-xs text-muted-foreground">
                                  Description
                                </h4>
                                <p className="text-muted-foreground leading-relaxed text-sm">
                                  {p.description ||
                                    "No description available for this plugin."}
                                </p>
                                {p.plugin_uri && (
                                  <div className="pt-1.5">
                                    <a
                                      href={p.plugin_uri}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-primary hover:underline font-medium text-xs"
                                    >
                                      Visit plugin site{" "}
                                      <ExternalLink className="h-3 w-3" />
                                    </a>
                                  </div>
                                )}
                              </div>
                              <div className="space-y-2 md:border-l md:pl-6 border-border/40">
                                <h4 className="font-semibold text-xs text-muted-foreground">
                                  Metadata
                                </h4>
                                <div className="grid grid-cols-2 gap-y-2 gap-x-4 text-xs">
                                  <span className="font-medium text-muted-foreground">
                                    Slug:
                                  </span>
                                  <span className="font-mono font-semibold">
                                    {p.slug}
                                  </span>

                                  <span className="font-medium text-muted-foreground">
                                    Installed Version:
                                  </span>
                                  <span className="font-mono">{p.version}</span>

                                  {p.latest_version && (
                                    <>
                                      <span className="font-medium text-muted-foreground">
                                        Latest Version:
                                      </span>
                                      <span
                                        className={`font-mono ${p.update_available ? "text-warning font-semibold" : ""}`}
                                      >
                                        {p.latest_version}
                                      </span>
                                    </>
                                  )}

                                  {isBedrock && (
                                    <>
                                      <span className="font-medium text-muted-foreground">
                                        Managed by:
                                      </span>
                                      <span className="font-semibold text-foreground/80">
                                        {p.managed_by_composer
                                          ? "Composer"
                                          : p.managed_by_monorepo
                                            ? "GitHub"
                                            : "Manual Upload"}
                                      </span>
                                    </>
                                  )}

                                  {!p.managed_by_composer &&
                                    !p.managed_by_monorepo &&
                                    !p.is_mu_plugin &&
                                    !customPlugin && (
                                      <div className="col-span-2 pt-2">
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          className="px-2.5 text-xs gap-1.5"
                                          onClick={() =>
                                            setLinkGithubInitial({
                                              name: p.name,
                                              slug: p.slug,
                                              description: p.description ?? "",
                                              repo_url: "",
                                              repo_path: ".",
                                              type: "plugin",
                                            })
                                          }
                                        >
                                          <GitBranch className="h-3 w-3" />
                                          Link to GitHub Release
                                        </Button>
                                      </div>
                                    )}

                                  {p.composer_constraint && (
                                    <>
                                      <span className="font-medium text-muted-foreground">
                                        Composer Constraint:
                                      </span>
                                      <span className="font-mono text-foreground/70">
                                        {p.composer_constraint}
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            </div>
            {filtered.length === 0 && (
              <p className="text-center text-muted-foreground py-8 text-sm">
                {search ? "No plugins match that search." : "No plugins found."}
              </p>
            )}
          </div>
        </>
      )}
        </>
      )}

      {(sectionView === "all" || sectionView === "github") && (
        <>
          {/* GitHub catalog management */}
          {customCatalogError && (
            <ErrorState
              title="Could not load the custom plugin catalog"
              onRetry={() => void refetchCustomCatalog()}
              className="py-8"
            />
          )}
          {envCustomPluginsError && (
            <ErrorState
              title="Could not load custom plugin status for this environment"
              onRetry={() => void refetchEnvCustomPlugins()}
              className="py-8"
            />
          )}
          {!customCatalogError && !envCustomPluginsError && (
            <GithubCatalogCard
              rows={customCatalogRows}
              githubTokenConfigured={githubReadiness?.configured}
              selectedEnvId={selectedEnvId}
              isManaging={isManaging}
              isCheckingVersions={checkVersionsMutation.isPending}
              isInstalling={installCustomMutation.isPending}
              isUpdating={updateCustomMutation.isPending}
              isUninstalling={uninstallCustomMutation.isPending}
              onOpenRegister={() => setRegisterGithubOpen(true)}
              onCheckVersions={() => checkVersionsMutation.mutate()}
              onInstall={(id) => installCustomMutation.mutate(id)}
              onUpdate={(id) => updateCustomMutation.mutate(id)}
              onUninstall={(id) => uninstallCustomMutation.mutate(id)}
              onTogglePlugin={(slug, action) =>
                setActionDialogState({ open: true, action, slug })
              }
            />
          )}
        </>
      )}

      {(sectionView === "all" || sectionView === "mu") && (
        <MustUsePluginsCard plugins={muPlugins} />
      )}

      {/* Composer.json viewer dialog */}
      <ComposerJsonDialog
        open={composerViewOpen}
        loading={composerReadLoading}
        data={composerReadData}
        jobExecutionId={composerReadExecId}
        onClose={() => {
          setComposerViewOpen(false);
          setComposerReadData(null);
          setComposerReadExecId(null);
        }}
      />

      {editConstraintPlugin && selectedEnvId && (
        <EditConstraintDialog
          plugin={editConstraintPlugin}
          onClose={() => setEditConstraintPlugin(null)}
          onSave={(slug, constraint) =>
            changeConstraintMutation.mutate({ slug, constraint })
          }
          isPending={changeConstraintMutation.isPending}
        />
      )}

      {selectedEnvId && (
        <AddPluginDialog
          envId={selectedEnvId}
          open={showAddDialog}
          onClose={() => setShowAddDialog(false)}
          isBedrock={isBedrock}
          onJobQueued={handleJobQueued}
        />
      )}

      {/* Auto-update schedule (Bedrock only) */}
      {isBedrock && selectedEnvId && (
        <PluginUpdateScheduleCard envId={selectedEnvId} />
      )}

      {selectedEnvId && actionDialogState.open && (() => {
        const confirmMeta = resolvePluginConfirmMeta(
          actionDialogState.action,
          actionDialogState.slug,
          selectedSlugs.size,
        );
        const isPending =
          (actionDialogState.action === "updateAll" && updateAllMutation.isPending) ||
          (actionDialogState.action === "update" && updatePluginMutation.isPending) ||
          (actionDialogState.action === "remove" && removePluginMutation.isPending) ||
          ((actionDialogState.action === "activate" ||
            actionDialogState.action === "deactivate") &&
            toggleStatusMutation.isPending) ||
          (actionDialogState.action === "migrate" &&
            migrateToComposerMutation.isPending);

        return (
          <ConfirmPluginActionDialog
            open={actionDialogState.open}
            onClose={() =>
              setActionDialogState({ open: false, action: null, slug: null })
            }
            title={confirmMeta.title}
            description={confirmMeta.description}
            isPending={isPending}
            onConfirm={(skipSafetyBackup) => {
              const { action, slug } = actionDialogState;
              switch (action) {
                case "updateAll":
                  updateAllMutation.mutate(skipSafetyBackup);
                  break;
                case "bulk-activate":
                  runBulkToggleStatus(Array.from(selectedSlugs), true, skipSafetyBackup);
                  break;
                case "bulk-deactivate":
                  runBulkToggleStatus(Array.from(selectedSlugs), false, skipSafetyBackup);
                  break;
                case "bulk-update":
                  runBulkUpdate(
                    Array.from(selectedSlugs).filter((s) => {
                      const p = scanPluginBySlug.get(s);
                      return p?.update_available && !p?.managed_by_monorepo;
                    }),
                    skipSafetyBackup,
                  );
                  break;
                case "bulk-remove":
                  runBulkDelete(
                    Array.from(selectedSlugs).filter((s) => {
                      const p = scanPluginBySlug.get(s);
                      return p && !p.managed_by_monorepo;
                    }),
                    skipSafetyBackup,
                  );
                  break;
                case "update":
                  if (slug) updatePluginMutation.mutate({ slug, skipSafetyBackup });
                  break;
                case "remove":
                  if (slug) removePluginMutation.mutate({ slug, skipSafetyBackup });
                  break;
                case "activate":
                case "deactivate":
                  if (slug) {
                    toggleStatusMutation.mutate({
                      slug,
                      status: action === "activate" ? "active" : "inactive",
                      skipSafetyBackup,
                    });
                  }
                  break;
                case "migrate":
                  if (slug) migrateToComposerMutation.mutate({ slug, skipSafetyBackup });
                  break;
              }
              setActionDialogState({ open: false, action: null, slug: null });
            }}
          />
        );
      })()}

      {selectedSlugs.size > 0 && (
        <BulkActionsBar
          selectedCount={selectedSlugs.size}
          onClear={() => setSelectedSlugs(new Set())}
          actions={
            bulkProcessing
              ? [
                  {
                    label: bulkActionProgress || "Processing...",
                    icon: Loader2,
                    onClick: () => {},
                    variant: "ghost",
                  },
                ]
              : [
                  {
                    label: "Activate",
                    icon: CheckCircle2,
                    onClick: () =>
                      setActionDialogState({
                        open: true,
                        action: "bulk-activate",
                        slug: null,
                      }),
                  },
                  {
                    label: "Deactivate",
                    icon: RotateCcw,
                    onClick: () =>
                      setActionDialogState({
                        open: true,
                        action: "bulk-deactivate",
                        slug: null,
                      }),
                  },
                  {
                    label: "Update",
                    icon: ArrowUpCircle,
                    onClick: () =>
                      setActionDialogState({
                        open: true,
                        action: "bulk-update",
                        slug: null,
                      }),
                  },
                  {
                    label: "Delete",
                    icon: Trash2,
                    variant: "destructive",
                    onClick: () =>
                      setActionDialogState({
                        open: true,
                        action: "bulk-remove",
                        slug: null,
                      }),
                  },
                ]
          }
        />
      )}

      {(registerGithubOpen || linkGithubInitial) && (
        <CustomPluginFormDialog
          initial={linkGithubInitial ?? EMPTY_CUSTOM_PLUGIN_FORM}
          isLinkMode={!!linkGithubInitial}
          onClose={() => {
            setRegisterGithubOpen(false);
            setLinkGithubInitial(null);
          }}
          onSave={async (data) => {
            await createCustomPluginMutation.mutateAsync(data);
            setRegisterGithubOpen(false);
            setLinkGithubInitial(null);
          }}
          onSaveAndInstall={
            selectedEnvId
              ? async (data) => {
                  const created =
                    await createCustomPluginMutation.mutateAsync(data);
                  setRegisterGithubOpen(false);
                  setLinkGithubInitial(null);
                  if (created?.id) {
                    updateCustomMutation.mutate(created.id);
                  }
                }
              : undefined
          }
          isPending={
            createCustomPluginMutation.isPending ||
            updateCustomMutation.isPending
          }
        />
      )}
    </div>
  );
}
