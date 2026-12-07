import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  UpdatesCompareResponse,
  UpdatesSyncMode,
} from "@bedrock-forge/shared";
import {
  AlertTriangle,
  ArrowRight,
  GitCompare,
  Layers,
  Loader2,
  Lock,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import { useWebSocketEvent } from "@/lib/websocket";
import { toast } from "@/hooks/use-toast";
import {
  InlineErrorAlert,
  showEnhancedErrorToast,
} from "@/lib/error-explanation";
import { useAuthStore } from "@/store/auth.store";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { syncApi } from "../api";
import {
  useCompareUpdatesMutation,
  useSyncPreflightMutation,
} from "../hooks";
import type { Environment, JobProgress, JobResult } from "../types";
import { EnvCard } from "./EnvCard";
import { JobProgressPanel } from "./JobProgressPanel";
import { PreflightReportCard } from "./PreflightReportCard";
import { VersionCompareTable } from "./VersionCompareTable";

function getInitialSelectedKeys(comparison: UpdatesCompareResponse): Set<string> {
  const keys = new Set<string>();
  const all = [comparison.core, ...comparison.plugins, ...comparison.themes];
  for (const item of all) {
    if (
      item.selectable &&
      (item.status === "source_newer" ||
        item.status === "source_only" ||
        item.status === "differs")
    ) {
      keys.add(`${item.kind}:${item.slug}`);
    }
  }
  return keys;
}

export function UpdatesSyncPanel({
  projectId,
  environments,
}: {
  projectId: number;
  environments: Environment[];
}) {
  const qc = useQueryClient();
  const isAdmin = useAuthStore(
    (s) => s.user?.roles?.includes("admin") ?? false,
  );

  const [sourceId, setSourceId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [mode, setMode] = useState<UpdatesSyncMode>("selective");
  const [comparison, setComparison] = useState<UpdatesCompareResponse | null>(
    null,
  );
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [skipSafetyBackup, setSkipSafetyBackup] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [jobId, setJobId] = useState<string | null>(null);
  const [jobExecutionId, setJobExecutionId] = useState<number | null>(null);
  const [progress, setProgress] = useState<JobProgress | null>(null);
  const [jobDone, setJobDone] = useState<JobResult | null>(null);

  const source = environments.find((e) => e.id.toString() === sourceId) ?? null;
  const target = environments.find((e) => e.id.toString() === targetId) ?? null;

  const compareMutation = useCompareUpdatesMutation();
  const preflightMutation = useSyncPreflightMutation();
  const preflightReport = preflightMutation.data ?? null;
  const preflightMatchesSelection =
    preflightReport !== null &&
    preflightReport.operation === "sync:updates" &&
    preflightReport.sourceEnvironmentId === Number(sourceId) &&
    preflightReport.targetEnvironmentId === Number(targetId);
  const isBlockedByPreflight =
    preflightMatchesSelection && preflightReport?.overall === "block";

  const handleSourceChange = (val: string) => {
    setSourceId(val);
    setComparison(null);
    setSelectedKeys(new Set());
    compareMutation.reset();
    preflightMutation.reset();
  };

  const handleTargetChange = (val: string) => {
    setTargetId(val);
    setComparison(null);
    setSelectedKeys(new Set());
    compareMutation.reset();
    preflightMutation.reset();
  };

  const handleCompare = () => {
    if (!sourceId || !targetId || sourceId === targetId) return;
    setComparison(null);
    setSelectedKeys(new Set());
    compareMutation.mutate(
      {
        sourceEnvironmentId: Number(sourceId),
        targetEnvironmentId: Number(targetId),
      },
      {
        onSuccess: (data) => {
          setComparison(data);
          setSelectedKeys(getInitialSelectedKeys(data));
        },
      },
    );
  };

  const selectedCore = selectedKeys.has("core:wordpress-core");
  const selectedPlugins = Array.from(selectedKeys)
    .filter((k) => k.startsWith("plugin:"))
    .map((k) => k.slice("plugin:".length));
  const selectedThemes = Array.from(selectedKeys)
    .filter((k) => k.startsWith("theme:"))
    .map((k) => k.slice("theme:".length));

  const pushUpdatesMutation = useMutation({
    mutationFn: () =>
      syncApi.pushUpdates({
        sourceEnvironmentId: Number(sourceId),
        targetEnvironmentId: Number(targetId),
        mode,
        includeCore: mode === "lockfile" ? true : selectedCore,
        pluginSlugs: selectedPlugins,
        themeSlugs: selectedThemes,
        skipSafetyBackup,
      }),
    onSuccess: (res) => {
      setJobId(res.jobId);
      setJobExecutionId(res.jobExecutionId);
      setJobDone(null);
      setProgress(null);
      qc.invalidateQueries({ queryKey: ["sync-history", projectId] });
      toast({
        title: "Updates sync queued",
        description: `Job ${res.jobId}`,
      });
    },
    onError: (err: unknown) => {
      showEnhancedErrorToast(err, "Updates sync failed to queue");
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (execId: number) => syncApi.cancelSyncExecution(execId),
    onSuccess: () => {
      setJobId(null);
      setJobExecutionId(null);
      setProgress(null);
      setJobDone({ jobId: "", status: "failed", message: "Cancelled by user" });
      qc.invalidateQueries({ queryKey: ["sync-history", projectId] });
      toast({ title: "Updates sync cancelled" });
    },
    onError: () =>
      toast({ title: "Could not cancel updates sync", variant: "destructive" }),
  });

  useWebSocketEvent("job:progress", (raw: unknown) => {
    const p = raw as JobProgress;
    if (p.jobId === jobId) setProgress(p);
  });
  useWebSocketEvent("job:completed", (raw: unknown) => {
    const r = raw as JobResult;
    if (r.jobId === jobId) {
      setJobDone({ ...r, status: "completed" });
      qc.invalidateQueries({ queryKey: ["sync-history", projectId] });
      toast({ title: "Updates sync completed successfully" });
    }
  });
  useWebSocketEvent("job:failed", (raw: unknown) => {
    const r = raw as JobResult;
    if (r.jobId === jobId) {
      setJobDone({ ...r, status: "failed" });
      qc.invalidateQueries({ queryKey: ["sync-history", projectId] });
      showEnhancedErrorToast(r.message ?? "Updates sync failed", "Updates sync failed");
    }
  });

  const needsDbBackup = mode === "lockfile" || selectedCore;
  const hasGdrive =
    !needsDbBackup ||
    skipSafetyBackup ||
    !target ||
    !!target.google_drive_folder_id;

  const hasSelection =
    mode === "lockfile" ||
    selectedCore ||
    selectedPlugins.length > 0 ||
    selectedThemes.length > 0;

  const isBusy = pushUpdatesMutation.isPending || (!!jobId && !jobDone);
  const canSubmit =
    Boolean(comparison) &&
    Boolean(sourceId) &&
    Boolean(targetId) &&
    sourceId !== targetId &&
    comparison?.sourceIsBedrock &&
    comparison?.targetIsBedrock &&
    hasSelection &&
    hasGdrive &&
    !isBlockedByPreflight &&
    !isBusy;

  const confirmSummary =
    mode === "lockfile"
      ? `Promote the complete Composer lockfile (composer.json + composer.lock) from ${source?.type ?? ""} to ${target?.type ?? ""}${
          selectedPlugins.length > 0 || selectedThemes.length > 0
            ? ` plus ${selectedPlugins.length + selectedThemes.length} selected custom extension(s)`
            : ""
        }.`
      : `Promote ${[
          selectedCore ? "WordPress Core" : null,
          selectedPlugins.length > 0
            ? `${selectedPlugins.length} plugin(s)`
            : null,
          selectedThemes.length > 0
            ? `${selectedThemes.length} theme(s)`
            : null,
        ]
          .filter(Boolean)
          .join(", ")} from ${source?.type ?? ""} to ${target?.type ?? ""}.`;

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">
        Compare WordPress Core, Plugins, and Themes between two Bedrock
        environments, then promote the full Composer lockfile or pick specific
        updates with automatic snapshot rollback and live health verification.
      </p>

      {/* Source & Target selectors */}
      <div className="grid grid-cols-[1fr_auto_1fr] gap-4 items-end">
        <div className="space-y-1.5">
          <label className="text-sm font-medium">Source (tested updates)</label>
          <Select value={sourceId} onValueChange={handleSourceChange}>
            <SelectTrigger>
              <SelectValue placeholder="Select source…" />
            </SelectTrigger>
            <SelectContent>
              {environments.map((e) => (
                <SelectItem
                  key={e.id}
                  value={e.id.toString()}
                  disabled={e.id.toString() === targetId}
                >
                  <span className="capitalize">{e.type}</span>
                  <span className="text-muted-foreground ml-1.5 text-xs">
                    ({e.server.name})
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="pb-2">
          <ArrowRight className="h-5 w-5 text-muted-foreground" />
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium">Target (will be updated)</label>
          <Select value={targetId} onValueChange={handleTargetChange}>
            <SelectTrigger>
              <SelectValue placeholder="Select target…" />
            </SelectTrigger>
            <SelectContent>
              {environments.map((e) => (
                <SelectItem
                  key={e.id}
                  value={e.id.toString()}
                  disabled={e.id.toString() === sourceId}
                >
                  <span className="capitalize">{e.type}</span>
                  <span className="text-muted-foreground ml-1.5 text-xs">
                    ({e.server.name})
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <EnvCard env={source} label="Source" />
        <div className="flex flex-col items-center gap-1 flex-none">
          <ArrowRight className="h-6 w-6 text-muted-foreground" />
          <Layers className="h-3.5 w-3.5 text-muted-foreground" />
        </div>
        <EnvCard env={target} label="Target" />
      </div>

      {/* Compare & Readiness trigger + Mode toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={
              !sourceId ||
              !targetId ||
              sourceId === targetId ||
              compareMutation.isPending ||
              isBusy
            }
            onClick={handleCompare}
          >
            {compareMutation.isPending ? (
              <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
            ) : (
              <GitCompare className="h-4 w-4 mr-1.5" />
            )}
            {compareMutation.isPending ? "Inspecting…" : "Compare Versions"}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={
              !sourceId ||
              !targetId ||
              sourceId === targetId ||
              preflightMutation.isPending ||
              isBusy
            }
            onClick={() =>
              preflightMutation.mutate({
                operation: "sync:updates",
                sourceEnvironmentId: Number(sourceId),
                targetEnvironmentId: Number(targetId),
                updatesMode: mode,
                includeCore: mode === "lockfile" ? true : selectedCore,
                skipSafetyBackup,
              })
            }
          >
            {preflightMutation.isPending ? (
              <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
            ) : (
              <ShieldCheck className="h-4 w-4 mr-1.5" />
            )}
            {preflightMutation.isPending ? "Checking…" : "Check Readiness"}
          </Button>
        </div>

        {comparison && (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant={mode === "selective" ? "default" : "outline"}
              onClick={() => setMode("selective")}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 mr-1.5" />
              Selective Updates
            </Button>
            <Button
              type="button"
              size="sm"
              variant={mode === "lockfile" ? "default" : "outline"}
              onClick={() => setMode("lockfile")}
            >
              <Lock className="h-3.5 w-3.5 mr-1.5" />
              Full Composer Lock
            </Button>
          </div>
        )}
      </div>

      {preflightMatchesSelection && preflightReport && (
        <PreflightReportCard report={preflightReport} />
      )}

      {compareMutation.isError && (
        <InlineErrorAlert
          error={compareMutation.error}
          title="Version comparison failed"
        />
      )}

      {pushUpdatesMutation.isError && (
        <InlineErrorAlert
          error={pushUpdatesMutation.error}
          title="Updates sync failed to queue"
        />
      )}

      {comparison?.warnings && comparison.warnings.length > 0 && (
        <div className="space-y-2">
          {comparison.warnings.map((w, idx) => (
            <div
              key={idx}
              className="flex items-start gap-2.5 rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs text-foreground"
            >
              <AlertTriangle className="h-4 w-4 text-warning shrink-0 mt-0.5" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {comparison && (
        <VersionCompareTable
          comparison={comparison}
          mode={mode}
          selectedKeys={selectedKeys}
          onToggleKey={(key, checked) => {
            setSelectedKeys((prev) => {
              const next = new Set(prev);
              if (checked) next.add(key);
              else next.delete(key);
              return next;
            });
          }}
          onSelectKeys={(keys) => setSelectedKeys(new Set(keys))}
        />
      )}

      {comparison &&
        needsDbBackup &&
        target &&
        !target.google_drive_folder_id &&
        !skipSafetyBackup && (
          <div className="flex items-start gap-2.5 rounded-xl border border-warning/30 bg-warning/10 p-3.5 text-sm">
            <AlertTriangle className="h-4 w-4 mt-0.5 flex-none text-warning" />
            <div>
              <p className="font-medium text-foreground">
                Google Drive folder required when Core DB upgrade may run
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Updating WordPress Core runs{" "}
                <code className="font-mono">wp core update-db</code>. Configure a
                Google Drive folder on <strong>{target.type}</strong>
                {isAdmin ? ', or enable "Skip safety backup" below' : ""}.
              </p>
            </div>
          </div>
        )}

      {comparison && needsDbBackup && isAdmin && (
        <div className="flex items-start gap-2.5">
          <Switch
            id="updates-skip-backup"
            checked={skipSafetyBackup}
            onCheckedChange={setSkipSafetyBackup}
            className="mt-0.5 shrink-0"
          />
          <div className="space-y-0.5">
            <Label
              htmlFor="updates-skip-backup"
              className="flex items-center gap-1.5 cursor-pointer text-sm font-medium"
            >
              <ShieldOff className="h-3.5 w-3.5 text-warning" />
              Skip DB safety backup (Admin only)
            </Label>
            <p className="text-xs text-muted-foreground">
              Target Composer &amp; extension file snapshots are still created
              automatically before updates run.
            </p>
          </div>
        </div>
      )}

      {comparison && (
        <div className="flex items-center gap-2.5">
          <Button
            type="button"
            disabled={!canSubmit}
            onClick={() => setConfirmOpen(true)}
          >
            <Upload
              className={`h-4 w-4 mr-1.5 ${isBusy ? "animate-pulse" : ""}`}
            />
            {isBusy
              ? "Promoting updates…"
              : mode === "lockfile"
                ? "Promote Composer Lockfile"
                : "Promote Selected Updates"}
          </Button>
        </div>
      )}

      <AlertDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Confirm Updates Promotion"
        description={`${confirmSummary} Content tables, uploads, .env, and Target-only extensions remain untouched. Automatic snapshot rollback triggers if Composer or site health check fails.`}
        confirmLabel="Yes, promote updates"
        onConfirm={() => {
          setConfirmOpen(false);
          pushUpdatesMutation.mutate();
        }}
      />

      <JobProgressPanel
        progress={progress}
        jobDone={jobDone}
        jobExecutionId={jobExecutionId}
        isBusy={isBusy}
        onCancel={
          jobExecutionId && !jobDone
            ? () => cancelMutation.mutate(jobExecutionId)
            : undefined
        }
        isCancelling={cancelMutation.isPending}
      />
    </div>
  );
}
