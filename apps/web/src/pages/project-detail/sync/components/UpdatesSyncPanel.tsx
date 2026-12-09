import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import type {
  UpdatesCompareResponse,
  UpdatesSyncMode,
} from "@bedrock-forge/shared";
import {
  AlertTriangle,
  GitCompare,
  Loader2,
  Lock,
  Settings,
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
import { Switch } from "@/components/ui/switch";
import { syncApi } from "../api";
import {
  useCompareUpdatesMutation,
  useSyncPreflightMutation,
} from "../hooks";
import type { Environment, JobProgress, JobResult } from "../types";
import { JobProgressPanel } from "./JobProgressPanel";
import { PreflightReportCard } from "./PreflightReportCard";
import { VersionCompareTable } from "./VersionCompareTable";
import { SyncRouteSelector } from "./SyncRouteSelector";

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

  const resetComparisonState = () => {
    setComparison(null);
    setSelectedKeys(new Set());
    compareMutation.reset();
    preflightMutation.reset();
  };

  const handleSourceChange = (val: string) => {
    setSourceId(val);
    resetComparisonState();
  };

  const handleTargetChange = (val: string) => {
    setTargetId(val);
    resetComparisonState();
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
    onError: (err) =>
      showEnhancedErrorToast(err, "Could not cancel updates sync"),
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
      qc.invalidateQueries({ queryKey: ["projects", projectId] });
      qc.invalidateQueries({ queryKey: ["project", projectId] });
      qc.invalidateQueries({ queryKey: ["environments", projectId] });
      qc.invalidateQueries({ queryKey: ["plugin-scans"] });
      qc.invalidateQueries({ queryKey: ["theme-scans"] });
      qc.invalidateQueries({ queryKey: ["wp-core-latest-check"] });
      qc.invalidateQueries({ queryKey: ["backups"] });
      toast({ title: "Updates sync completed successfully" });
    }
  });
  useWebSocketEvent("job:failed", (raw: unknown) => {
    const r = raw as JobResult;
    if (r.jobId === jobId) {
      setJobDone({ ...r, status: "failed" });
      qc.invalidateQueries({ queryKey: ["sync-history", projectId] });
      showEnhancedErrorToast(
        r.message ?? "Updates sync failed",
        "Updates sync failed",
      );
    }
  });

  const needsDbBackup = mode === "lockfile" || selectedCore;
  const hasGdrive =
    !needsDbBackup ||
    skipSafetyBackup ||
    !target ||
    !!target.google_drive_folder_id;
  const configureTargetHref = target
    ? `/projects/${projectId}?tab=environments&env=${target.id}`
    : undefined;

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

  const selectedParts = [
    selectedCore ? "WordPress Core" : null,
    selectedPlugins.length > 0 ? `${selectedPlugins.length} plugin(s)` : null,
    selectedThemes.length > 0 ? `${selectedThemes.length} theme(s)` : null,
  ].filter(Boolean);

  const confirmSummary =
    mode === "lockfile"
      ? `Promote the complete Composer lockfile (composer.json + composer.lock) from ${source?.type ?? ""} to ${target?.type ?? ""}${
          selectedPlugins.length > 0 || selectedThemes.length > 0
            ? ` plus ${selectedPlugins.length + selectedThemes.length} selected custom extension(s)`
            : ""
        }.`
      : `Promote ${selectedParts.join(", ")} from ${source?.type ?? ""} to ${target?.type ?? ""}.`;

  return (
    <div className="space-y-4">
      {/* Step 1: Source & Target */}
      <SyncRouteSelector
        environments={environments}
        sourceId={sourceId}
        targetId={targetId}
        onSourceChange={handleSourceChange}
        onTargetChange={handleTargetChange}
        sourceHint="(tested updates)"
        targetHint="(will be updated)"
        onSwap={() => {
          setSourceId(targetId);
          setTargetId(sourceId);
          resetComparisonState();
        }}
      />

      {/* Step 2: Inspect & Compare */}
      <div className="rounded-xl border border-border/75 bg-card/60 p-4 sm:p-5 space-y-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-primary text-[11px] font-bold tabular-nums">
              2
            </span>
            <h4 className="text-sm font-semibold">
              Inspect Versions &amp; Readiness
            </h4>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant={comparison ? "outline" : "default"}
              size="sm"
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
              size="sm"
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
        </div>

        {comparison && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border/40">
            <span className="text-xs text-muted-foreground">
              Choose promotion strategy:
            </span>
            <div className="flex items-center gap-1 rounded-lg border border-border/70 bg-muted/40 p-0.5">
              <Button
                type="button"
                size="sm"
                variant={mode === "selective" ? "default" : "ghost"}
                className="h-7 px-2.5 text-xs"
                onClick={() => setMode("selective")}
              >
                <SlidersHorizontal className="h-3.5 w-3.5 mr-1.5" />
                Selective Updates
              </Button>
              <Button
                type="button"
                size="sm"
                variant={mode === "lockfile" ? "default" : "ghost"}
                className="h-7 px-2.5 text-xs"
                onClick={() => setMode("lockfile")}
              >
                <Lock className="h-3.5 w-3.5 mr-1.5" />
                Full Composer Lock
              </Button>
            </div>
          </div>
        )}

        {preflightMatchesSelection && preflightReport && (
          <PreflightReportCard
            report={preflightReport}
            configureEnvironmentHref={configureTargetHref}
          />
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

        {comparison?.unreachableRepositories &&
          comparison.unreachableRepositories.length > 0 && (
            <div className="flex items-start gap-2.5 rounded-xl border border-destructive/35 bg-destructive/10 p-3 text-xs text-foreground">
              <AlertTriangle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
              <div>
                <span className="font-medium">
                  Unreachable custom Composer repository host(s):{" "}
                  <code className="font-mono">
                    {comparison.unreachableRepositories.join(", ")}
                  </code>
                </span>
                <p className="text-muted-foreground mt-0.5">
                  Standard packages (WP Core / WPackagist) will attempt
                  temporary custom-repo bypass during sync, while custom
                  packages from these hosts require replacing or removing the
                  offline repository.
                </p>
              </div>
            </div>
          )}

        {comparison?.diskDrifts && comparison.diskDrifts.length > 0 && (
          <div className="flex items-start gap-2.5 rounded-xl border border-warning/35 bg-warning/10 p-3 text-xs text-foreground">
            <AlertTriangle className="h-4 w-4 text-warning shrink-0 mt-0.5" />
            <div>
              <span className="font-medium">
                Disk vs Composer lockfile drift detected:{" "}
                <code className="font-mono">
                  {comparison.diskDrifts.join(" · ")}
                </code>
              </span>
            </div>
          </div>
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
      </div>

      {/* Step 3: Promote & Monitor */}
      {(comparison || progress || jobDone) && (
        <div className="rounded-xl border border-border/75 bg-card/60 p-4 sm:p-5 space-y-4 shadow-2xs">
          {comparison && (
            <>
              {needsDbBackup &&
                target &&
                !target.google_drive_folder_id &&
                !skipSafetyBackup && (
                  <div className="flex items-start justify-between gap-3 flex-wrap rounded-xl border border-warning/30 bg-warning/10 p-3.5 text-sm">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <AlertTriangle className="h-4 w-4 mt-0.5 flex-none text-warning" />
                      <div>
                        <p className="font-medium text-foreground">
                          Google Drive folder required when Core DB upgrade may run
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          Updating WordPress Core runs{" "}
                          <code className="font-mono">wp core update-db</code>.
                          Configure a Google Drive folder on{" "}
                          <strong>{target.type}</strong>
                          {isAdmin
                            ? ', or enable "Skip DB safety backup" below'
                            : ""}
                          .
                        </p>
                      </div>
                    </div>
                    {configureTargetHref && (
                      <Button
                        asChild
                        variant="outline"
                        size="sm"
                        className="h-8 text-xs gap-1.5 shrink-0"
                      >
                        <Link to={configureTargetHref}>
                          <Settings className="h-3.5 w-3.5" />
                          Configure Environment
                        </Link>
                      </Button>
                    )}
                  </div>
                )}

              {needsDbBackup && isAdmin && (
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
                      Target Composer &amp; extension file snapshots are still
                      created automatically before updates run.
                    </p>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-primary text-[11px] font-bold tabular-nums">
                    3
                  </span>
                  <div className="text-xs">
                    <p className="font-semibold text-sm">
                      {mode === "lockfile"
                        ? "Full Composer Lockfile parity"
                        : selectedParts.length > 0
                          ? `Selected: ${selectedParts.join(", ")}`
                          : "Select at least one package above"}
                    </p>
                    <p className="text-muted-foreground">
                      Automatic snapshot rollback and hybrid health check run on
                      every promotion.
                    </p>
                  </div>
                </div>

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
            </>
          )}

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
    </div>
  );
}
