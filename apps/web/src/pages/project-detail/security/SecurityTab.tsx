import React, { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  FileCode2,
  GlobeLock,
  Loader2,
  Lock,
  PackageCheck,
  RefreshCw,
  Settings2,
  Shield,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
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

type PillarId = "core_env" | "plugins_cves" | "admins_db" | "malware_files" | "ssl_headers";

const SITE_PILLARS: Array<{
  id: PillarId;
  label: string;
  categories: string[];
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: "core_env",
    label: "Core & .env Config",
    categories: [
      "WORDPRESS_CORE",
      "WP_CONFIG",
      "FILE_PERMISSIONS",
      "VERSION_DISCLOSURE",
      "PHP_CONFIG",
      "CONFIG_DRIFT",
    ],
    icon: Settings2,
  },
  {
    id: "plugins_cves",
    label: "Plugins, Themes & Composer",
    categories: [
      "VULNERABLE_PLUGINS",
      "ABANDONED_PLUGINS",
      "INACTIVE_PLUGINS",
      "VULNERABLE_THEMES",
      "INACTIVE_THEMES",
      "COMPOSER_VULNERABILITIES",
    ],
    icon: PackageCheck,
  },
  {
    id: "admins_db",
    label: "Admins & Database",
    categories: ["WP_USERS", "WP_DATABASE", "EXPOSED_BACKUPS"],
    icon: Database,
  },
  {
    id: "malware_files",
    label: "Malware & Integrity",
    categories: [
      "MALWARE",
      "MALWARE_INDICATORS",
      "SUSPICIOUS_FILES",
      "HTACCESS",
      "WORLD_WRITABLE",
      "BASE_DRIFT",
      "WEB_LOG_THREATS",
    ],
    icon: FileCode2,
  },
  {
    id: "ssl_headers",
    label: "SSL, Headers & DNS",
    categories: ["SSL_TLS", "HTTP_HEADERS", "DNS_SECURITY"],
    icon: GlobeLock,
  },
];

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
  const [activePillar, setActivePillar] = useState<PillarId | null>(null);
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
  const openFindings = useMemo(
    () => (findingsQuery.data?.data ?? []).filter(isOpenFindingEntry),
    [findingsQuery.data?.data],
  );

  const hasBeenScanned = Boolean(envSummary?.last_scanned_at);

  const pillarSummaries = useMemo(() => {
    return SITE_PILLARS.map((pillar) => {
      const matched = openFindings.filter((f) =>
        pillar.categories.includes(f.category),
      );
      const urgent = matched.filter(
        (f) => f.severity === "critical" || f.severity === "high",
      ).length;
      const status: "unscanned" | "urgent" | "review" | "healthy" =
        !hasBeenScanned && matched.length === 0
          ? "unscanned"
          : urgent > 0
            ? "urgent"
            : matched.length > 0
              ? "review"
              : "healthy";
      return {
        ...pillar,
        count: matched.length,
        urgent,
        status,
      };
    });
  }, [openFindings, hasBeenScanned]);

  const activePillarDef = SITE_PILLARS.find((p) => p.id === activePillar) ?? null;

  const visibleFindings = useMemo(() => {
    if (!activePillarDef) return openFindings;
    return openFindings.filter((f) =>
      activePillarDef.categories.includes(f.category),
    );
  }, [openFindings, activePillarDef]);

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
            <Label className="text-xs font-semibold text-muted-foreground">
              Select Environment
            </Label>
            <Select
              value={selectedEnvId ? String(selectedEnvId) : ""}
              onValueChange={(v) => {
                const id = Number(v);
                setHardenExecId(null);
                setActivePillar(null);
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

        {/* 5-Pillar Site Security Health Summary (clickable filter cards) */}
        <div
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3"
          role="group"
          aria-label="Site security pillars"
        >
          {pillarSummaries.map((pillar) => {
            const Icon = pillar.icon;
            const isSelected = activePillar === pillar.id;
            return (
              <button
                key={pillar.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() =>
                  setActivePillar((prev) =>
                    prev === pillar.id ? null : pillar.id,
                  )
                }
                className={`text-left rounded-xl border p-3.5 transition-all space-y-2 ${
                  isSelected
                    ? "border-primary bg-primary/5 ring-1 ring-primary"
                    : "border-border/70 bg-card hover:border-border"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <Icon className="h-4 w-4 text-primary shrink-0" />
                  {pillar.status === "urgent" ? (
                    <Badge
                      variant="destructive"
                      className="text-xs px-1.5 py-0 gap-1"
                    >
                      <AlertCircle className="h-2.5 w-2.5" />
                      {pillar.count} issue{pillar.count !== 1 ? "s" : ""}
                    </Badge>
                  ) : pillar.status === "review" ? (
                    <Badge
                      variant="warning"
                      className="text-xs px-1.5 py-0"
                    >
                      {pillar.count} tip{pillar.count !== 1 ? "s" : ""}
                    </Badge>
                  ) : pillar.status === "healthy" ? (
                    <Badge
                      variant="success"
                      className="text-xs px-1.5 py-0 gap-1"
                    >
                      <CheckCircle2 className="h-2.5 w-2.5" />
                      Healthy
                    </Badge>
                  ) : (
                    <Badge
                      variant="outline"
                      className="text-xs px-1.5 py-0 text-muted-foreground gap-1"
                    >
                      <Clock className="h-2.5 w-2.5" />
                      Not checked
                    </Badge>
                  )}
                </div>
                <p className="text-xs font-semibold text-foreground leading-snug">
                  {pillar.label}
                </p>
              </button>
            );
          })}
        </div>

        {/* Open Findings first so urgent vulnerabilities are never buried */}
        {selectedEnvId && (
          <FindingsPanel
            openFindings={visibleFindings}
            isLoading={findingsQuery.isFetching}
            onFix={handleFixFinding}
            onAck={(r) => setAckDialog(r)}
            activePillarLabel={activePillarDef?.label ?? null}
            onClearPillar={() => setActivePillar(null)}
            projectId={projectId}
            selectedEnvId={selectedEnvId}
          />
        )}

        {/* Preventive Hardening Controls below active findings */}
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
