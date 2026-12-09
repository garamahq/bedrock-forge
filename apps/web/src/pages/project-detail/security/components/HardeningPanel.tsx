import React from "react";
import {
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  ENVIRONMENT_HARDENING_ACTIONS,
  HARDENING_ACTION_GROUP_LABELS,
  HARDENING_PRESETS,
} from "../../../security/constants";
import type { HardeningJobLogResponse } from "../types";

interface HardeningPanelProps {
  selectedHardening: string[];
  onToggleHardening: (id: string) => void;
  onSelectPresetActions: (actions: string[]) => void;
  isHardeningPending: boolean;
  hardenExecId: number | null;
  hardenJobLog: HardeningJobLogResponse | undefined;
  isScanning: boolean;
  onVerifyScan: () => void;
}

export function HardeningPanel({
  selectedHardening,
  onToggleHardening,
  onSelectPresetActions,
  isHardeningPending,
  hardenExecId,
  hardenJobLog,
  isScanning,
  onVerifyScan,
}: HardeningPanelProps): React.ReactElement {
  const hardenDone =
    hardenJobLog?.status === "completed" || hardenJobLog?.status === "failed";

  const groupedHardeningActions = Object.entries(HARDENING_ACTION_GROUP_LABELS)
    .map(([group, label]) => ({
      group,
      label,
      actions: ENVIRONMENT_HARDENING_ACTIONS.filter(
        (action) => action.group === group,
      ),
    }))
    .filter((group) => group.actions.length > 0);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <Card className="border-border/50 shadow-sm">
        <CardHeader>
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <Lock className="h-4 w-4 text-primary" />
            Environment Hardening Actions
          </CardTitle>
          <CardDescription className="text-xs">
            Select environment and web-root protections to deploy. Destructive
            cleanup and update actions are opt-in.
          </CardDescription>
        </CardHeader>
        <CardContent className="max-h-[520px] space-y-4 overflow-y-auto pr-1">
          <div className="grid grid-cols-1 gap-2">
            {HARDENING_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                disabled={isHardeningPending}
                className="rounded-lg border border-border/50 bg-muted/20 p-2.5 text-left transition-colors hover:bg-muted/50 disabled:opacity-60"
                onClick={() => onSelectPresetActions([...preset.actions])}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold">{preset.label}</span>
                  <Badge variant="outline" className="text-[10px]">
                    {preset.actions.length} actions
                  </Badge>
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {preset.description}
                </p>
              </button>
            ))}
          </div>

          {groupedHardeningActions.map((group) => (
            <div key={group.group} className="space-y-2">
              <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                {group.label}
              </p>
              {group.actions.map((action) => (
                <label
                  key={action.id}
                  className="flex cursor-pointer items-start gap-3 rounded-lg border border-border/40 p-2.5 transition-colors hover:bg-muted/40"
                >
                  <input
                    type="checkbox"
                    checked={selectedHardening.includes(action.id)}
                    onChange={() => onToggleHardening(action.id)}
                    disabled={isHardeningPending}
                    className="mt-1 h-3.5 w-3.5 rounded accent-primary"
                  />
                  <div className="space-y-0.5">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <span>{action.label}</span>
                      <Badge
                        variant={
                          action.risk === "risky"
                            ? "destructive"
                            : action.risk === "review"
                              ? "warning"
                              : "success"
                        }
                        className="h-4 px-1.5 text-[10px]"
                      >
                        {action.risk === "risky"
                          ? "Opt-in"
                          : action.risk === "review"
                            ? "Review"
                            : "Safe"}
                      </Badge>
                    </span>
                    <span className="block text-[11px] leading-normal text-muted-foreground">
                      {action.description}
                    </span>
                    <span className="block text-[11px] leading-normal text-muted-foreground/80">
                      {action.preview}
                    </span>
                  </div>
                </label>
              ))}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card className="border-border/50 shadow-sm flex flex-col">
        <CardHeader>
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <Terminal className="h-4 w-4 text-primary" />
            Hardening Executor Log
          </CardTitle>
          <CardDescription className="text-xs">
            Monitor remote server execution details and command results in real
            time.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex-1 flex flex-col min-h-[300px]">
          {!hardenExecId ? (
            <div className="flex-1 flex flex-col items-center justify-center border-2 border-dashed rounded-lg p-6 text-center text-muted-foreground">
              <Terminal className="h-8 w-8 opacity-25 mb-2" />
              <p className="text-xs font-medium">
                No active hardening execution running.
              </p>
              <p className="text-[11px] opacity-75 mt-0.5">
                Select hardening actions and click &quot;Apply Hardening&quot; to
                begin.
              </p>
            </div>
          ) : (
            <div className="flex-1 flex flex-col space-y-4">
              <div className="flex items-center justify-between border bg-muted/40 px-3 py-2 rounded-lg text-xs">
                <div className="flex items-center gap-2">
                  {!hardenDone ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                  ) : hardenJobLog?.status === "completed" ? (
                    <ShieldCheck className="h-4 w-4 text-success" />
                  ) : (
                    <ShieldAlert className="h-4 w-4 text-destructive" />
                  )}
                  <span className="font-semibold capitalize">
                    Status: {hardenJobLog?.status ?? "Queued"}
                  </span>
                </div>
                <span className="text-muted-foreground font-mono text-[10px]">
                  Job ID: #{hardenExecId}
                </span>
              </div>

              {hardenDone && hardenJobLog?.status === "completed" && (
                <div className="rounded-lg border border-success/30 bg-success/10 p-3 text-xs">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="font-semibold text-success">
                        Hardening finished. Verify the result next.
                      </p>
                      <p className="mt-0.5 text-muted-foreground">
                        Run a fresh security scan to confirm exposed paths,
                        XML-RPC, logs, and sensitive files are now blocked.
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 shrink-0"
                      onClick={onVerifyScan}
                      disabled={isScanning}
                    >
                      {isScanning ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      Verify with scan
                    </Button>
                  </div>
                </div>
              )}

              <div className="flex-1 bg-muted/40 text-foreground font-mono text-xs p-3 rounded-lg overflow-y-auto max-h-[320px] space-y-2.5 border border-border/60">
                {hardenJobLog?.execution_log &&
                hardenJobLog.execution_log.length > 0 ? (
                  hardenJobLog.execution_log.map((log, index) => {
                    const statusColor =
                      log.hardenStatus === "applied"
                        ? "text-success font-semibold"
                        : log.hardenStatus === "failed"
                          ? "text-destructive font-semibold"
                          : "text-muted-foreground";
                    return (
                      <div
                        key={index}
                        className="border-b border-border/50 pb-2 last:border-b-0"
                      >
                        <div className="flex justify-between items-center text-[10px] text-muted-foreground mb-0.5">
                          <span>
                            {(log.step ?? "step").replace(/_/g, " ")}
                          </span>
                          <span className={statusColor}>
                            {(log.hardenStatus ?? "info").toUpperCase()}
                          </span>
                        </div>
                        <p className="text-[11px] text-foreground/90 break-words leading-relaxed">
                          {log.detail}
                        </p>
                      </div>
                    );
                  })
                ) : (
                  <div className="text-center text-muted-foreground py-12">
                    <Loader2 className="h-4 w-4 animate-spin mx-auto mb-2" />
                    Establishing SSH tunnel and resolving site layout...
                  </div>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
