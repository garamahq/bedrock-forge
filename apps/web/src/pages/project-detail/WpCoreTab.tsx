import { useState, useRef, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  RefreshCw,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  ArrowUpCircle,
  Cpu,
} from "lucide-react";
import { api } from "@/lib/api-client";
import { toast } from "@/hooks/use-toast";
import {
  showEnhancedErrorToast,
  InlineErrorAlert,
} from "@/lib/error-explanation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { Checkbox } from "@/components/ui/checkbox";
import { ExecutionLogPanel } from "@/components/ui/execution-log-panel";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useWebSocketEvent, useSubscribeEnvironment } from "@/lib/websocket";

interface Environment {
  id: number;
  type: string;
  server: { name: string };
}

interface WpCoreStatus {
  current_version: string;
  updates: Array<{ version: string; update_type: string }>;
}

interface WpCoreUpdateResult {
  updated: boolean;
  new_version: string | null;
  update_output: string;
  db_update_output: string;
}

interface WpJobLog<T> {
  id: number;
  status: "queued" | "active" | "completed" | "failed" | "dead_letter" | string;
  execution_log: T | null;
  last_error?: string | null;
  completed_at?: string | null;
}

function isValidCoreStatus(val: unknown): val is WpCoreStatus {
  if (!val || typeof val !== "object" || Array.isArray(val)) return false;
  const candidate = val as Record<string, unknown>;
  return (
    typeof candidate.current_version === "string" &&
    candidate.current_version.trim().length > 0 &&
    Array.isArray(candidate.updates)
  );
}

function isValidCoreUpdateResult(val: unknown): val is WpCoreUpdateResult {
  if (!val || typeof val !== "object" || Array.isArray(val)) return false;
  const candidate = val as Record<string, unknown>;
  return typeof candidate.updated === "boolean";
}

export function WpCoreTab({ environments }: { environments: Environment[] }) {
  const queryClient = useQueryClient();
  const defaultEnvId =
    environments.find((e) => e.type === "production")?.id ??
    environments[0]?.id ??
    null;

  const [searchParams, setSearchParams] = useSearchParams();
  const envParam = searchParams.get("env");
  const initialEnvId = envParam ? Number(envParam) : null;
  const validInitialEnv = environments.find((e) => e.id === initialEnvId)
    ? initialEnvId
    : defaultEnvId;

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
    }
  }, [envParam, environments]);

  const handleSelectEnv = (envId: number) => {
    setSelectedEnvId(envId);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("env", String(envId));
        return next;
      },
      { replace: true },
    );
  };

  const [coreStatus, setCoreStatus] = useState<WpCoreStatus | null>(null);
  const [updateResult, setUpdateResult] = useState<WpCoreUpdateResult | null>(
    null,
  );
  const [checkJobId, setCheckJobId] = useState<string | null>(null);
  const [updateJobId, setUpdateJobId] = useState<string | null>(null);
  const [checkExecId, setCheckExecId] = useState<number | null>(null);
  const [updateExecId, setUpdateExecId] = useState<number | null>(null);
  const [lastFailedExecId, setLastFailedExecId] = useState<number | null>(null);
  const [lastFailedError, setLastFailedError] = useState<string | null>(null);
  const [lastTargetVersion, setLastTargetVersion] = useState<string | null>(
    null,
  );
  const [syncLockfile, setSyncLockfile] = useState(false);

  const checkJobIdRef = useRef<string | null>(null);
  const updateJobIdRef = useRef<string | null>(null);
  const checkExecIdRef = useRef<number | null>(null);
  const updateExecIdRef = useRef<number | null>(null);

  useEffect(() => {
    setCoreStatus(null);
    setUpdateResult(null);
    setCheckJobId(null);
    setUpdateJobId(null);
    setCheckExecId(null);
    setUpdateExecId(null);
    setLastFailedExecId(null);
    setLastFailedError(null);
    setLastTargetVersion(null);
    checkJobIdRef.current = null;
    updateJobIdRef.current = null;
    checkExecIdRef.current = null;
    updateExecIdRef.current = null;
  }, [selectedEnvId]);

  // Pre-load the latest completed wp:core-check execution for this environment
  const { data: latestCheckHistory } = useQuery<{
    data: Array<{ id: number; execution_log?: unknown; completed_at?: string | null }>;
  }>({
    queryKey: ["wp-core-latest-check", selectedEnvId],
    queryFn: () =>
      api.get(
        `/job-executions?environment_id=${selectedEnvId}&job_type=wp:core-check&status=completed&limit=1`,
      ),
    enabled: !!selectedEnvId,
    staleTime: 15_000,
    retry: false,
  });

  useEffect(() => {
    const latest = latestCheckHistory?.data?.[0];
    if (latest && isValidCoreStatus(latest.execution_log) && !coreStatus) {
      setCoreStatus(latest.execution_log);
    }
  }, [latestCheckHistory, coreStatus]);

  useSubscribeEnvironment(selectedEnvId);

  useWebSocketEvent("job:completed", (data) => {
    const event = data as {
      queueName: string;
      jobId?: string;
      environmentId?: number;
    };

    if (event.queueName !== "wp-actions") return;

    const isCheckJob =
      event.jobId != null && event.jobId === checkJobIdRef.current;
    if (isCheckJob) {
      const execId = checkExecIdRef.current;
      setCheckJobId(null);
      setCheckExecId(null);
      checkJobIdRef.current = null;
      checkExecIdRef.current = null;

      if (execId) {
        api
          .get<{ execution_log: unknown }>(`/job-executions/${execId}/log`)
          .then((res) => {
            if (isValidCoreStatus(res?.execution_log)) {
              setCoreStatus(res.execution_log);
            } else {
              showEnhancedErrorToast(
                new Error(
                  "Core check returned an incomplete or unrecognized payload. Please retry Check Version.",
                ),
                "Could not read core version",
              );
            }
          })
          .catch((err) =>
            showEnhancedErrorToast(err, "Failed to load check result"),
          );
      }
    }

    const isUpdateJob =
      event.jobId != null && event.jobId === updateJobIdRef.current;
    if (isUpdateJob) {
      const execId = updateExecIdRef.current;
      setUpdateJobId(null);
      setUpdateExecId(null);
      updateJobIdRef.current = null;
      updateExecIdRef.current = null;

      if (execId) {
        api
          .get<{ execution_log: unknown }>(`/job-executions/${execId}/log`)
          .then((res) => {
            const result = res?.execution_log;
            if (isValidCoreUpdateResult(result)) {
              setUpdateResult(result);
              setLastFailedExecId(null);
              setLastFailedError(null);
              setCoreStatus((prev) =>
                prev && result.new_version
                  ? {
                      ...prev,
                      current_version: result.new_version,
                      updates: [],
                    }
                  : prev,
              );
              void queryClient.invalidateQueries({
                queryKey: ["wp-core-latest-check", selectedEnvId],
              });
              void queryClient.invalidateQueries({
                queryKey: ["plugin-scans", selectedEnvId],
              });
              toast({
                title: result.updated
                  ? "WordPress core updated"
                  : "WordPress already up to date",
              });
            } else {
              showEnhancedErrorToast(
                new Error("No structured result returned from core update"),
                "Core update result unavailable",
              );
            }
          })
          .catch((err) =>
            showEnhancedErrorToast(err, "Failed to load update result"),
          );
      }
    }
  });

  useWebSocketEvent("job:failed", (data) => {
    const event = data as {
      queueName: string;
      jobId?: string;
      error?: string;
    };

    if (event.queueName !== "wp-actions") return;

    if (event.jobId != null && event.jobId === checkJobIdRef.current) {
      const execId = checkExecIdRef.current;
      const errMsg = event.error ?? "An unexpected error occurred";
      setCheckJobId(null);
      setCheckExecId(null);
      checkJobIdRef.current = null;
      checkExecIdRef.current = null;
      if (execId) setLastFailedExecId(execId);
      setLastFailedError(errMsg);
      showEnhancedErrorToast(new Error(errMsg), "Core check failed");
    }

    if (event.jobId != null && event.jobId === updateJobIdRef.current) {
      const execId = updateExecIdRef.current;
      const errMsg = event.error ?? "An unexpected error occurred";
      setUpdateJobId(null);
      setUpdateExecId(null);
      updateJobIdRef.current = null;
      updateExecIdRef.current = null;
      if (execId) setLastFailedExecId(execId);
      setLastFailedError(errMsg);
      showEnhancedErrorToast(new Error(errMsg), "Core update failed");
    }
  });

  const checkMutation = useMutation({
    mutationFn: () =>
      api.post<{ jobExecutionId: number; bullJobId: string }>(
        `/environments/${selectedEnvId}/wp-actions/core/check`,
        {},
      ),
    onSuccess: (data) => {
      const jobId = data?.bullJobId ?? null;
      setCheckJobId(jobId);
      checkJobIdRef.current = jobId;
      setCheckExecId(data?.jobExecutionId ?? null);
      checkExecIdRef.current = data?.jobExecutionId ?? null;
      setCoreStatus(null);
      setUpdateResult(null);
      setLastFailedExecId(null);
      setLastFailedError(null);
      toast({ title: "Core version check queued" });
    },
    onError: (err) => showEnhancedErrorToast(err, "Failed to queue check"),
  });

  const updateMutation = useMutation({
    mutationFn: (opts?: { targetVersion?: string; syncLockfile?: boolean }) => {
      const target = opts?.targetVersion;
      if (target) setLastTargetVersion(target);
      return api.post<{ jobExecutionId: number; bullJobId: string }>(
        `/environments/${selectedEnvId}/wp-actions/core/update`,
        {
          ...(target ? { target_version: target } : {}),
          ...(opts?.syncLockfile !== undefined
            ? { sync_lockfile: opts.syncLockfile }
            : syncLockfile
              ? { sync_lockfile: true }
              : {}),
        },
      );
    },
    onSuccess: (data) => {
      const jobId = data?.bullJobId ?? null;
      setUpdateJobId(jobId);
      updateJobIdRef.current = jobId;
      setUpdateExecId(data?.jobExecutionId ?? null);
      updateExecIdRef.current = data?.jobExecutionId ?? null;
      setLastFailedExecId(null);
      setLastFailedError(null);
      toast({ title: "Core update queued" });
    },
    onError: (err) => showEnhancedErrorToast(err, "Failed to queue update"),
  });

  const isChecking = !!checkJobId || checkMutation.isPending;
  const isUpdating = !!updateJobId || updateMutation.isPending;
  const isBusy = isChecking || isUpdating;

  const { data: checkJobLog } = useQuery<WpJobLog<unknown>>({
    queryKey: ["wp-core-check-job", checkExecId],
    queryFn: () => api.get(`/job-executions/${checkExecId}/log`),
    enabled: checkExecId !== null && !!checkJobId,
    refetchInterval: checkJobId ? 2_000 : false,
    staleTime: 0,
  });

  const { data: updateJobLog } = useQuery<WpJobLog<unknown>>({
    queryKey: ["wp-core-update-job", updateExecId],
    queryFn: () => api.get(`/job-executions/${updateExecId}/log`),
    enabled: updateExecId !== null && !!updateJobId,
    refetchInterval: updateJobId ? 2_000 : false,
    staleTime: 0,
  });

  useEffect(() => {
    if (!checkJobLog) return;
    if (checkJobLog.status === "completed") {
      setCheckJobId(null);
      setCheckExecId(null);
      checkJobIdRef.current = null;
      checkExecIdRef.current = null;
      if (isValidCoreStatus(checkJobLog.execution_log)) {
        setCoreStatus(checkJobLog.execution_log);
      } else {
        showEnhancedErrorToast(
          new Error(
            "Core check completed without valid version telemetry. Please re-run Check Version.",
          ),
          "Incomplete core check output",
        );
      }
    } else if (
      checkJobLog.status === "failed" ||
      checkJobLog.status === "dead_letter"
    ) {
      const execId = checkExecIdRef.current ?? checkJobLog.id;
      const errMsg = checkJobLog.last_error ?? "An unexpected error occurred";
      setCheckJobId(null);
      setCheckExecId(null);
      checkJobIdRef.current = null;
      checkExecIdRef.current = null;
      setLastFailedExecId(execId);
      setLastFailedError(errMsg);
      showEnhancedErrorToast(new Error(errMsg), "Core check failed");
    }
  }, [checkJobLog?.status, checkJobLog?.last_error, checkJobLog?.execution_log]);

  useEffect(() => {
    if (!updateJobLog) return;
    if (updateJobLog.status === "completed") {
      setUpdateJobId(null);
      setUpdateExecId(null);
      updateJobIdRef.current = null;
      updateExecIdRef.current = null;
      if (isValidCoreUpdateResult(updateJobLog.execution_log)) {
        const result = updateJobLog.execution_log;
        setUpdateResult(result);
        setLastFailedExecId(null);
        setLastFailedError(null);
        setCoreStatus((prev) =>
          prev && result.new_version
            ? { ...prev, current_version: result.new_version, updates: [] }
            : prev,
        );
        void queryClient.invalidateQueries({
          queryKey: ["wp-core-latest-check", selectedEnvId],
        });
        void queryClient.invalidateQueries({
          queryKey: ["plugin-scans", selectedEnvId],
        });
      }
    } else if (
      updateJobLog.status === "failed" ||
      updateJobLog.status === "dead_letter"
    ) {
      const execId = updateExecIdRef.current ?? updateJobLog.id;
      const errMsg = updateJobLog.last_error ?? "An unexpected error occurred";
      setUpdateJobId(null);
      setUpdateExecId(null);
      updateJobIdRef.current = null;
      updateExecIdRef.current = null;
      setLastFailedExecId(execId);
      setLastFailedError(errMsg);
      showEnhancedErrorToast(new Error(errMsg), "Core update failed");
    }
  }, [
    updateJobLog?.status,
    updateJobLog?.last_error,
    updateJobLog?.execution_log,
  ]);

  const availableUpdates = coreStatus?.updates ?? [];
  const hasUpdate = coreStatus != null && availableUpdates.length > 0;
  const majorUpdate =
    availableUpdates.find((u) => u.update_type === "major") ?? null;
  const primaryUpdate = majorUpdate ?? availableUpdates[0] ?? null;
  const latestVersion = primaryUpdate?.version ?? null;
  const isLockfileMismatchError =
    !!lastFailedError &&
    /lockfile mismatch|partial update|fixed to .* \(lock file version\)/i.test(
      lastFailedError,
    );

  return (
    <div className="space-y-4">
      {/* Controls */}
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={String(selectedEnvId ?? "")}
          onValueChange={(v) => handleSelectEnv(Number(v))}
        >
          <SelectTrigger className="w-52">
            <SelectValue placeholder="Select environment" />
          </SelectTrigger>
          <SelectContent>
            {environments.map((env) => (
              <SelectItem key={env.id} value={String(env.id)}>
                <span className="capitalize">{env.type}</span>
                <span className="ml-1.5 text-xs text-muted-foreground">
                  {env.server.name}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="flex items-center gap-2 ml-auto">
          <Button
            size="sm"
            variant="outline"
            onClick={() => checkMutation.mutate()}
            disabled={!selectedEnvId || isBusy}
          >
            {isChecking ? (
              <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
            )}
            {isChecking ? "Checking…" : "Check Version"}
          </Button>

          {hasUpdate &&
            availableUpdates.map((upd) => {
              const isPrimary = upd.version === latestVersion;
              return (
                <Button
                  key={`${upd.version}-${upd.update_type}`}
                  size="sm"
                  variant={isPrimary ? "default" : "outline"}
                  onClick={() =>
                    updateMutation.mutate({ targetVersion: upd.version })
                  }
                  disabled={!selectedEnvId || isBusy}
                >
                  {isUpdating ? (
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  ) : (
                    <ArrowUpCircle className="h-3.5 w-3.5 mr-1.5" />
                  )}
                  {isUpdating
                    ? "Updating…"
                    : `Update to ${upd.version}${availableUpdates.length > 1 ? ` (${upd.update_type})` : ""}`}
                </Button>
              );
            })}
        </div>
      </div>

      {hasUpdate && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
          <Checkbox
            checked={syncLockfile}
            onCheckedChange={(v) => setSyncLockfile(v === true)}
          />
          <span>
            Sync drifted <code className="font-mono">composer.json</code>{" "}
            lockfile packages if a partial core update is blocked
          </span>
        </label>
      )}

      {lastFailedError && (
        <div className="space-y-2">
          <InlineErrorAlert
            error={lastFailedError}
            title="WordPress Core operation failed"
          />
          {isLockfileMismatchError && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  updateMutation.mutate({
                    targetVersion:
                      lastTargetVersion ?? latestVersion ?? undefined,
                    syncLockfile: true,
                  })
                }
                disabled={!selectedEnvId || isBusy}
              >
                <ArrowUpCircle className="h-3.5 w-3.5 mr-1.5" />
                Sync Lockfile &amp; Retry
              </Button>
            </div>
          )}
          {lastFailedExecId && (
            <ExecutionLogPanel jobExecutionId={lastFailedExecId} />
          )}
        </div>
      )}

      {/* Checking spinner */}
      {isChecking && !coreStatus && (
        <Card>
          <CardContent className="py-8 flex flex-col items-center gap-2 text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
            <p className="text-sm">Checking WordPress core version…</p>
          </CardContent>
        </Card>
      )}

      {/* Status card */}
      {coreStatus && (
        <Card
          className={
            hasUpdate
              ? "border-warning/40 bg-warning/5"
              : "border-success/35 bg-success/5"
          }
        >
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base flex items-center gap-2">
                <Cpu className="h-4 w-4 text-primary" />
                WordPress Core
              </CardTitle>
              <StatusBadge
                status={hasUpdate ? "warning" : "ready"}
                label={hasUpdate ? "Update available" : "Up to date"}
                showDot
                className="text-xs"
              />
            </div>
            <CardDescription>
              Installed version and update availability across Bedrock &amp;
              standard environments
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center gap-3">
              <span className="text-sm text-muted-foreground">
                Installed version
              </span>
              <Badge variant="secondary" className="font-mono text-sm tabular-nums">
                {coreStatus.current_version}
              </Badge>
            </div>

            {hasUpdate ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-warning">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span className="text-sm font-medium tabular-nums">
                    Update available: {latestVersion}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {coreStatus.updates.map((upd) => (
                    <Badge
                      key={`${upd.version}-${upd.update_type}`}
                      variant="outline"
                      className="font-mono text-xs tabular-nums border-warning/40"
                    >
                      v{upd.version} · {upd.update_type}
                    </Badge>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-success">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span className="text-sm font-medium">Core is up to date</span>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Update result card */}
      {updateResult && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <CheckCircle2
                className={`h-4 w-4 ${updateResult.updated ? "text-success" : "text-muted-foreground"}`}
              />
              Update Result
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {updateResult.updated ? (
              <p className="text-sm text-success tabular-nums">
                WordPress updated to <strong>{updateResult.new_version}</strong>
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                WordPress was already up to date.
              </p>
            )}
            {updateResult.update_output && (
              <pre className="text-xs font-mono bg-muted rounded p-2 overflow-x-auto whitespace-pre-wrap">
                {updateResult.update_output}
              </pre>
            )}
            {updateResult.db_update_output && (
              <>
                <p className="text-xs font-medium text-muted-foreground">
                  DB update
                </p>
                <pre className="text-xs font-mono bg-muted rounded p-2 overflow-x-auto whitespace-pre-wrap">
                  {updateResult.db_update_output}
                </pre>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {/* Empty state */}
      {!isChecking && !coreStatus && (
        <Card>
          <CardContent className="py-12 flex flex-col items-center gap-3 text-muted-foreground">
            <Cpu className="h-8 w-8 opacity-40" />
            <p className="text-sm">
              Run a version check to see the current WordPress core status.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
