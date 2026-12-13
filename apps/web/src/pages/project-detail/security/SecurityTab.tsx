import React, { useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  Loader2,
  Lock,
  RefreshCw,
  Shield,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AcknowledgeFindingDialog,
  type FindingEntry,
} from "../../security/components";
import {
  DEFAULT_ENVIRONMENT_HARDENING_ACTION_IDS,
  ENVIRONMENT_HARDENING_ACTIONS,
  isRiskyEnvironmentHardeningAction,
} from "../../security/constants";
import {
  useProjectSecurityMutations,
  useProjectSecurityQueries,
} from "./hooks";
import { FindingsPanel } from "./components/FindingsPanel";
import { HardeningPanel } from "./components/HardeningPanel";
import { PostureSummaryRow } from "./components/PostureSummaryRow";
import { SchedulePanel } from "./components/SchedulePanel";
import type { SecureGuardPreset, SecurityTabEnvironment } from "./types";

const CLOSED_FINDING_STATUSES = new Set([
  "resolved",
  "remediated",
  "false_positive",
  "ignored",
]);

function isOpenFindingEntry(row: FindingEntry): boolean {
  if ("finding_id" in row) return true;
  return !CLOSED_FINDING_STATUSES.has(row.status);
}

export function SecurityTab({
  projectId,
  environments,
}: {
  projectId: number;
  environments: SecurityTabEnvironment[];
}): React.ReactElement {
  const [searchParams, setSearchParams] = useSearchParams();
  const envParam = Number(searchParams.get("env"));
  const selectedEnvId =
    environments.find((e) => e.id === envParam)?.id ??
    environments[0]?.id ??
    null;

  const [selectedHardening, setSelectedHardening] = useState<string[]>(
    DEFAULT_ENVIRONMENT_HARDENING_ACTION_IDS,
  );
  const [hardenExecId, setHardenExecId] = useState<number | null>(null);
  const [ackDialog, setAckDialog] = useState<FindingEntry | null>(null);
  const [secureGuardPreset, setSecureGuardPreset] =
    useState<SecureGuardPreset>("balanced");
  const [riskyLabels, setRiskyLabels] = useState<string[]>([]);
  const [confirmRiskyOpen, setConfirmRiskyOpen] = useState(false);

  const activeEnv = environments.find((e) => e.id === selectedEnvId);

  const { overviewQuery, findingsQuery, scheduleQuery, hardenLogQuery } =
    useProjectSecurityQueries(selectedEnvId, hardenExecId);

  const {
    scanMutation,
    hardenMutation,
    updateScheduleMutation,
    deleteScheduleMutation,
    installSecureGuardMutation,
    deployWatchdogMutation,
  } = useProjectSecurityMutations(
    projectId,
    selectedEnvId,
    (execId) => setHardenExecId(execId),
  );

  const envSummary = overviewQuery.data?.environments?.find(
    (e) => e.id === selectedEnvId,
  );
  const openFindings = (findingsQuery.data?.data ?? []).filter(
    isOpenFindingEntry,
  );

  const confirmRiskyHardeningActions = (actions: string[]): boolean => {
    const risky = actions.filter(isRiskyEnvironmentHardeningAction);
    if (risky.length === 0) return true;
    const labels = risky.map(
      (id) =>
        ENVIRONMENT_HARDENING_ACTIONS.find((action) => action.id === id)
          ?.label ?? id,
    );
    setRiskyLabels(labels);
    setConfirmRiskyOpen(true);
    return false;
  };

  const toggleHardening = (id: string) => {
    setSelectedHardening((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleFixFinding = (actionId: string) => {
    if (!confirmRiskyHardeningActions([actionId])) return;
    setSelectedHardening((prev) =>
      prev.includes(actionId) ? prev : [...prev, actionId],
    );
    hardenMutation.mutate([actionId]);
  };

  const applySelectedHardening = () => {
    if (confirmRiskyHardeningActions(selectedHardening)) {
      hardenMutation.mutate(selectedHardening);
    }
  };

  const handleRiskyConfirmed = () => {
    setConfirmRiskyOpen(false);
    setRiskyLabels([]);
    hardenMutation.mutate(selectedHardening);
  };

  const handleRiskyCancelled = () => {
    setConfirmRiskyOpen(false);
    setRiskyLabels([]);
  };

  if (environments.length === 0) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-muted-foreground">
          <Shield className="h-12 w-12 mx-auto opacity-20 mb-3" />
          <p>No environments configured for this project.</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      <Dialog
        open={confirmRiskyOpen}
        onOpenChange={(v) => !v && handleRiskyCancelled()}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-warning" />
              Confirm destructive actions
            </DialogTitle>
            <DialogDescription className="space-y-2">
              <p>
                The following actions can modify files or update code on the
                server. Apply them only if you understand the consequences.
              </p>
              <ul className="list-disc pl-4 space-y-1">
                {riskyLabels.map((label) => (
                  <li key={label} className="font-medium text-foreground">
                    {label}
                  </li>
                ))}
              </ul>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={handleRiskyCancelled}>
              Cancel
            </Button>
            <Button
              onClick={handleRiskyConfirmed}
              className="bg-warning text-warning-foreground hover:bg-warning/90"
            >
              Apply anyway
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-muted/30 border p-4 rounded-xl">
          <div className="space-y-1">
            <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Select Environment
            </Label>
            <Select
              value={selectedEnvId ? String(selectedEnvId) : ""}
              onValueChange={(v) => {
                const id = Number(v);
                setHardenExecId(null);
                setSearchParams((prev) => {
                  const next = new URLSearchParams(prev);
                  next.set("env", String(id));
                  return next;
                });
              }}
            >
              <SelectTrigger className="w-64 bg-background">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {environments.map((e) => (
                  <SelectItem key={e.id} value={String(e.id)}>
                    <span className="capitalize font-medium">{e.type}</span>
                    <span className="text-xs text-muted-foreground ml-2">
                      — {e.url}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {activeEnv && (
            <div className="flex flex-wrap items-center gap-2.5 sm:mt-5">
              <Button
                variant="outline"
                onClick={() => scanMutation.mutate()}
                disabled={scanMutation.isPending || overviewQuery.isLoading}
              >
                {scanMutation.isPending ? (
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4 mr-2" />
                )}
                Scan Now
              </Button>
              <Button
                onClick={applySelectedHardening}
                disabled={
                  hardenMutation.isPending || selectedHardening.length === 0
                }
              >
                {hardenMutation.isPending ? (
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                ) : (
                  <Lock className="h-4 w-4 mr-2" />
                )}
                Apply Hardening
              </Button>
            </div>
          )}
        </div>

        {activeEnv && (
          <PostureSummaryRow
            activeEnv={activeEnv}
            envSummary={envSummary}
            isOverviewLoading={overviewQuery.isLoading}
            isOverviewError={overviewQuery.isError}
            openFindings={openFindings}
            secureGuardPreset={secureGuardPreset}
            onPresetChange={setSecureGuardPreset}
            onInstallSecureGuard={() =>
              installSecureGuardMutation.mutate(secureGuardPreset)
            }
            isInstallingSecureGuard={installSecureGuardMutation.isPending}
            onDeployWatchdog={() => deployWatchdogMutation.mutate()}
            isDeployingWatchdog={deployWatchdogMutation.isPending}
          />
        )}

        <HardeningPanel
          selectedHardening={selectedHardening}
          onToggleHardening={toggleHardening}
          onSelectPresetActions={setSelectedHardening}
          isHardeningPending={hardenMutation.isPending}
          hardenExecId={hardenExecId}
          hardenJobLog={hardenLogQuery.data}
          isScanning={scanMutation.isPending}
          onVerifyScan={() => scanMutation.mutate()}
        />

        {selectedEnvId && (
          <FindingsPanel
            openFindings={openFindings}
            isLoading={findingsQuery.isFetching}
            onFix={handleFixFinding}
            onAck={(r) => setAckDialog(r)}
          />
        )}

        {selectedEnvId && (
          <SchedulePanel
            key={selectedEnvId}
            scheduleData={scheduleQuery.data}
            isLoading={scheduleQuery.isLoading}
            isSaving={updateScheduleMutation.isPending}
            isDeleting={deleteScheduleMutation.isPending}
            onSave={(form) => updateScheduleMutation.mutateAsync(form)}
            onDelete={() => deleteScheduleMutation.mutateAsync()}
          />
        )}

        {ackDialog && (
          <AcknowledgeFindingDialog
            open={ackDialog !== null}
            onClose={() => {
              setAckDialog(null);
              void findingsQuery.refetch();
            }}
            finding={ackDialog}
          />
        )}
      </div>
    </>
  );
}
