import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  Database,
  ShieldOff,
  ShieldCheck,
  Loader2,
  Files,
  Settings,
  Upload,
} from "lucide-react";
import { useWebSocketEvent } from "@/lib/websocket";
import { toast } from "@/hooks/use-toast";
import { showEnhancedErrorToast } from "@/lib/error-explanation";
import { useAuthStore } from "@/store/auth.store";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Environment, JobProgress, JobResult, Scope } from "../types";
import { syncApi } from "../api";
import { useSyncPreflightMutation } from "../hooks";
import { JobProgressPanel } from "./JobProgressPanel";
import { PreflightReportCard } from "./PreflightReportCard";
import { SyncRouteSelector } from "./SyncRouteSelector";

const SCOPE_OPTIONS = [
  {
    value: "database",
    label: "Database only",
    icon: Database,
    desc: "mysqldump + import + URL search-replace (DROP & recreate)",
  },
  {
    value: "files",
    label: "Files only",
    icon: Files,
    desc: "Full site via rsync — excludes .env, wp-config.php, .htaccess",
  },
  {
    value: "both",
    label: "Database + Files",
    icon: Upload,
    desc: "Database first (clean slate), then full site files",
  },
] as const;

export function PushPanel({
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
  const [sourceId, setSourceId] = useState<string>("");
  const [targetId, setTargetId] = useState<string>("");
  const [scope, setScope] = useState<Scope>("database");
  const [skipSafetyBackup, setSkipSafetyBackup] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [jobExecutionId, setJobExecutionId] = useState<number | null>(null);
  const [progress, setProgress] = useState<JobProgress | null>(null);
  const [jobDone, setJobDone] = useState<JobResult | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const preflightMutation = useSyncPreflightMutation();
  const preflightReport = preflightMutation.data ?? null;
  const preflightMatchesSelection =
    preflightReport !== null &&
    preflightReport.sourceEnvironmentId === Number(sourceId) &&
    preflightReport.targetEnvironmentId === Number(targetId) &&
    preflightReport.scope === scope;
  const isBlockedByPreflight =
    preflightMatchesSelection && preflightReport?.overall === "block";

  const source = environments.find((e) => e.id.toString() === sourceId) ?? null;
  const target = environments.find((e) => e.id.toString() === targetId) ?? null;

  const pushMutation = useMutation({
    mutationFn: () =>
      syncApi.pushEnvironment({
        sourceEnvironmentId: Number(sourceId),
        targetEnvironmentId: Number(targetId),
        scope,
        skipSafetyBackup,
      }),
    onSuccess: (res) => {
      setJobId(res.jobId);
      setJobExecutionId(res.jobExecutionId);
      setJobDone(null);
      setProgress(null);
      qc.invalidateQueries({ queryKey: ["sync-history", projectId] });
      toast({ title: "Sync job queued", description: `Job ${res.jobId}` });
    },
    onError: (err: unknown) => {
      showEnhancedErrorToast(err, "Sync failed to queue");
    },
  });

  const cancelPushMutation = useMutation({
    mutationFn: (execId: number) => syncApi.cancelSyncExecution(execId),
    onSuccess: () => {
      setJobId(null);
      setJobExecutionId(null);
      setProgress(null);
      setJobDone({ jobId: "", status: "failed", message: "Cancelled by user" });
      qc.invalidateQueries({ queryKey: ["sync-history", projectId] });
      toast({ title: "Sync job cancelled" });
    },
    onError: (err) => showEnhancedErrorToast(err, "Could not cancel sync"),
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
      qc.invalidateQueries({ queryKey: ["backups"] });
      toast({ title: "Sync completed successfully" });
    }
  });
  useWebSocketEvent("job:failed", (raw: unknown) => {
    const r = raw as JobResult;
    if (r.jobId === jobId) {
      setJobDone({ ...r, status: "failed" });
      qc.invalidateQueries({ queryKey: ["sync-history", projectId] });
      showEnhancedErrorToast(r.message ?? "Sync failed", "Sync failed");
    }
  });

  const needsGdrive = scope !== "files";
  const hasGdrive =
    !needsGdrive ||
    skipSafetyBackup ||
    !target ||
    !!target.google_drive_folder_id;
  const canPush = sourceId && targetId && sourceId !== targetId && hasGdrive;
  const isBusy = pushMutation.isPending || (!!jobId && !jobDone);
  const configureTargetHref = target
    ? `/projects/${projectId}?tab=environments&env=${target.id}`
    : undefined;

  const hasDbProtections =
    (scope === "database" || scope === "both") &&
    target &&
    ((target.protected_tables?.length ?? 0) > 0 ||
      (target.protected_post_types?.length ?? 0) > 0 ||
      (target.sql_protection_queries?.length ?? 0) > 0);

  return (
    <div className="space-y-4">
      {/* Step 1: Source & Target */}
      <SyncRouteSelector
        environments={environments}
        sourceId={sourceId}
        targetId={targetId}
        onSourceChange={(val) => {
          setSourceId(val);
          preflightMutation.reset();
        }}
        onTargetChange={(val) => {
          setTargetId(val);
          preflightMutation.reset();
        }}
        targetHint="(will be overwritten)"
        onSwap={() => {
          setSourceId(targetId);
          setTargetId(sourceId);
          preflightMutation.reset();
        }}
      />

      {/* Step 2: Scope & Protections */}
      <div className="rounded-xl border border-border/75 bg-card/60 p-4 sm:p-5 space-y-4 shadow-2xs">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-bold tabular-nums">
            2
          </span>
          <h4 className="text-sm font-semibold">What to sync</h4>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          {SCOPE_OPTIONS.map(({ value, label, icon: Icon, desc }) => (
            <button
              key={value}
              type="button"
              onClick={() => setScope(value as Scope)}
              className={`rounded-xl border p-3.5 text-left transition-[border-color,background-color,box-shadow] duration-150 space-y-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                scope === value
                  ? "border-primary/80 bg-primary/10 shadow-xs ring-1 ring-primary/30"
                  : "border-border/70 bg-background/60 hover:border-border hover:bg-muted/40"
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Icon
                  className={`h-4 w-4 ${
                    scope === value ? "text-primary" : "text-muted-foreground"
                  }`}
                />
                {label}
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                {desc}
              </p>
            </button>
          ))}
        </div>

        {hasDbProtections && target && (
          <div className="rounded-xl border border-info/25 bg-info/8 p-3.5 text-xs space-y-2">
            <div className="flex items-center gap-2 font-semibold text-foreground">
              <Database className="h-3.5 w-3.5 text-info" />
              <span>Target data protections active on {target.type}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {target.protected_tables?.map((t) => (
                <Badge key={`tbl-${t}`} variant="secondary" className="font-mono text-xs">
                  Table: {t}
                </Badge>
              ))}
              {target.protected_post_types?.map((cpt) => (
                <Badge key={`cpt-${cpt}`} variant="outline" className="font-mono text-xs">
                  Post type: {cpt}
                </Badge>
              ))}
              {target.sql_protection_queries &&
                target.sql_protection_queries.length > 0 && (
                  <Badge variant="outline" className="text-xs">
                    {target.sql_protection_queries.length} post-import SQL query/queries
                  </Badge>
                )}
            </div>
          </div>
        )}

        {needsGdrive &&
          target &&
          !target.google_drive_folder_id &&
          !skipSafetyBackup && (
            <div className="flex items-start justify-between gap-3 flex-wrap rounded-xl border border-warning/30 bg-warning/10 p-3.5 text-sm">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <AlertTriangle className="h-4 w-4 mt-0.5 flex-none text-warning" />
                <div>
                  <p className="font-medium text-foreground">
                    Google Drive folder required for safety backup
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Database operations require a backup before overwriting. Set a
                    Google Drive folder on the <strong>{target.type}</strong>{" "}
                    environment
                    {isAdmin ? ', or enable "Skip safety backup" below' : ""}.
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

        {needsGdrive && isAdmin && (
          <div className="flex items-start gap-2.5 pt-2 border-t border-border/40">
            <Switch
              id="push-skip-backup"
              checked={skipSafetyBackup}
              onCheckedChange={setSkipSafetyBackup}
              className="mt-0.5 shrink-0"
            />
            <div className="space-y-0.5">
              <Label
                htmlFor="push-skip-backup"
                className="flex items-center gap-1.5 cursor-pointer text-sm font-medium"
              >
                <ShieldOff className="h-3.5 w-3.5 text-warning" />
                Skip safety backup (Admin only)
              </Label>
              <p className="text-xs text-muted-foreground">
                Sync database without a prior snapshot. Use when target has no
                Google Drive folder or you accept data-loss risk.
              </p>
            </div>
          </div>
        )}

        {skipSafetyBackup && needsGdrive && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
            <AlertTriangle className="h-3.5 w-3.5 mt-0.5 flex-none" />
            <span>
              <strong>No backup will be taken.</strong> If the push fails there
              will be no automatic recovery point.
            </span>
          </div>
        )}
      </div>

      {/* Step 3: Verify & Execute */}
      <div className="rounded-xl border border-border/75 bg-card/60 p-4 sm:p-5 space-y-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-primary text-[11px] font-bold tabular-nums">
              3
            </span>
            <div>
              <h4 className="text-sm font-semibold">Verify &amp; Execute</h4>
              <p className="text-xs text-muted-foreground">
                {source && target
                  ? `Ready to sync ${scope} from ${source.type} to ${target.type}`
                  : "Select source and target above to verify readiness and start sync"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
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
                  operation: "sync:push",
                  sourceEnvironmentId: Number(sourceId),
                  targetEnvironmentId: Number(targetId),
                  scope,
                  skipSafetyBackup,
                })
              }
            >
              {preflightMutation.isPending ? (
                <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4 mr-1.5" />
              )}
              {preflightMutation.isPending
                ? "Running preflight…"
                : "Run Preflight Check"}
            </Button>

            <Button
              disabled={!canPush || isBusy || isBlockedByPreflight}
              variant="destructive"
              onClick={() => setConfirmOpen(true)}
            >
              <Upload
                className={`h-4 w-4 mr-1.5 ${isBusy ? "animate-pulse" : ""}`}
              />
              {isBusy ? "Syncing…" : "Start Sync"}
            </Button>
          </div>
        </div>

        {preflightMatchesSelection && preflightReport && (
          <PreflightReportCard
            report={preflightReport}
            configureEnvironmentHref={configureTargetHref}
          />
        )}

        <JobProgressPanel
          progress={progress}
          jobDone={jobDone}
          jobExecutionId={jobExecutionId}
          isBusy={isBusy}
          onCancel={
            jobExecutionId && !jobDone
              ? () => cancelPushMutation.mutate(jobExecutionId)
              : undefined
          }
          isCancelling={cancelPushMutation.isPending}
        />
      </div>

      <AlertDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Confirm Sync — This will overwrite data"
        description={`The ${target?.type ?? ""} environment on ${target?.server.name ?? ""} will have ${
          scope === "database"
            ? "its database overwritten"
            : scope === "files"
              ? "all non-excluded files across its site root overwritten, and stale non-excluded target files may be deleted (excludes .env, wp-config.php, .htaccess, storage, and caches)"
              : "its database overwritten and all non-excluded files across its site root overwritten, and stale non-excluded target files may be deleted (excludes .env, wp-config.php, .htaccess, storage, and caches)"
        } with data from ${source?.type ?? ""}.${skipSafetyBackup && needsGdrive ? " No backup will be taken." : ""}`}
        confirmLabel="Yes, start sync"
        confirmVariant="destructive"
        onConfirm={() => {
          setConfirmOpen(false);
          pushMutation.mutate();
        }}
      />
    </div>
  );
}
