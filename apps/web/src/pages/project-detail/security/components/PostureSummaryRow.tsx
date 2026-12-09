import React from "react";
import {
  Clock,
  ExternalLink,
  Loader2,
  Shield,
  ShieldCheck,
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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { FindingEntry } from "../../../security/components";
import type {
  EnvironmentSummary,
  SecureGuardPreset,
  SecurityTabEnvironment,
} from "../types";

interface PostureSummaryRowProps {
  activeEnv: SecurityTabEnvironment;
  envSummary: EnvironmentSummary | undefined;
  isOverviewLoading: boolean;
  isOverviewError: boolean;
  openFindings: FindingEntry[];
  secureGuardPreset: SecureGuardPreset;
  onPresetChange: (preset: SecureGuardPreset) => void;
  onInstallSecureGuard: () => void;
  isInstallingSecureGuard: boolean;
  onDeployWatchdog: () => void;
  isDeployingWatchdog: boolean;
}

export function PostureSummaryRow({
  activeEnv,
  envSummary,
  isOverviewLoading,
  isOverviewError,
  openFindings,
  secureGuardPreset,
  onPresetChange,
  onInstallSecureGuard,
  isInstallingSecureGuard,
  onDeployWatchdog,
  isDeployingWatchdog,
}: PostureSummaryRowProps): React.ReactElement {
  const score = envSummary?.score ?? null;
  const isSecurityScanStale =
    Boolean(envSummary?.last_scanned_at) &&
    Date.now() - new Date(envSummary!.last_scanned_at!).getTime() >
      30 * 24 * 60 * 60 * 1000;
  const scoreColor =
    score === null
      ? "text-muted-foreground border-muted-foreground/30"
      : score >= 80
        ? "text-success border-success/40"
        : score >= 50
          ? "text-warning border-warning/40"
          : "text-destructive border-destructive/40";

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
      <Card className="md:col-span-2 overflow-hidden border-border/50">
        <CardHeader className="pb-3 bg-muted/10 border-b border-border/30">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <Shield className="h-4 w-4 text-primary" />
            Security Posture Assessment
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-6">
          <div className="flex flex-col sm:flex-row items-center gap-6">
            <div
              className={`w-28 h-28 rounded-full border-[6px] flex flex-col items-center justify-center ${scoreColor} bg-background shadow-inner`}
            >
              <span className="text-3xl font-extrabold tracking-tight">
                {score !== null ? score : "—"}
              </span>
              <span className="text-[10px] font-bold uppercase tracking-widest opacity-80 mt-[-2px]">
                SCORE
              </span>
            </div>

            <div className="flex-1 space-y-3 text-center sm:text-left">
              <div>
                <h4 className="text-base font-bold capitalize">
                  {activeEnv.type} Environment Security
                </h4>
                <p className="text-xs text-muted-foreground mt-0.5 font-mono">
                  Target server: {activeEnv.server.name} (
                  {activeEnv.server.ip_address})
                </p>
              </div>

              <div className="flex flex-wrap justify-center sm:justify-start gap-1.5">
                {envSummary?.findings_summary && (
                  <>
                    {envSummary.findings_summary.critical > 0 && (
                      <Badge
                        variant="destructive"
                        className="font-semibold text-xs"
                      >
                        {envSummary.findings_summary.critical} Critical
                      </Badge>
                    )}
                    {envSummary.findings_summary.high > 0 && (
                      <Badge
                        variant="destructive"
                        className="font-semibold text-xs opacity-90"
                      >
                        {envSummary.findings_summary.high} High
                      </Badge>
                    )}
                    {envSummary.findings_summary.medium > 0 && (
                      <Badge
                        variant="warning"
                        className="font-semibold text-xs"
                      >
                        {envSummary.findings_summary.medium} Medium
                      </Badge>
                    )}
                    {envSummary.findings_summary.low > 0 && (
                      <Badge variant="info" className="font-medium text-xs">
                        {envSummary.findings_summary.low} Low
                      </Badge>
                    )}
                    {envSummary.last_scanned_at &&
                      !isSecurityScanStale &&
                      envSummary.findings_summary.critical === 0 &&
                      envSummary.findings_summary.high === 0 &&
                      envSummary.findings_summary.medium === 0 &&
                      envSummary.findings_summary.low === 0 && (
                        <Badge
                          variant="success"
                          className="font-semibold text-xs"
                        >
                          No Vulnerabilities Found
                        </Badge>
                      )}
                  </>
                )}
                {!isOverviewLoading &&
                  !isOverviewError &&
                  envSummary &&
                  !envSummary.last_scanned_at && (
                    <Badge variant="outline" className="font-medium text-xs">
                      Not scanned yet
                    </Badge>
                  )}
                {isSecurityScanStale && (
                  <Badge variant="warning" className="font-medium text-xs">
                    Scan is stale
                  </Badge>
                )}
                {isOverviewError && (
                  <Badge variant="outline" className="font-medium text-xs">
                    Security status unavailable
                  </Badge>
                )}
              </div>

              {envSummary?.last_scanned_at && (
                <p className="text-xs text-muted-foreground flex items-center gap-1 justify-center sm:justify-start">
                  <Clock className="h-3.5 w-3.5" />
                  Last completed audit:{" "}
                  {new Date(envSummary.last_scanned_at).toLocaleString()}
                </p>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-border/50 bg-gradient-to-br from-background to-muted/20 flex flex-col justify-between">
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="text-xs font-bold uppercase tracking-widest text-primary flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4" />
              Secure Guard Integration
            </CardTitle>
            <a
              href="https://github.com/garamahq/wp-secure-guard"
              target="_blank"
              rel="noreferrer"
              className="text-[11px] text-muted-foreground hover:text-foreground flex items-center gap-1"
            >
              garamahq/wp-secure-guard
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <CardDescription className="text-xs">
            Official default security plugin for Bedrock Forge environments
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 pt-1 text-xs">
          <div className="rounded-lg bg-muted/40 p-3 border border-border/40 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Plugin Status:</span>
              {openFindings.some(
                (f) =>
                  f.category === "SECURE_GUARD" &&
                  f.title.toLowerCase().includes("not active"),
              ) ? (
                <Badge variant="warning" className="text-[10px]">
                  Not Active
                </Badge>
              ) : (
                <Badge variant="success" className="text-[10px]">
                  Active & Protected
                </Badge>
              )}
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Watchdog MU-Plugin:</span>
              {openFindings.some(
                (f) =>
                  f.category === "SECURE_GUARD" &&
                  f.title.toLowerCase().includes("watchdog"),
              ) ? (
                <Badge variant="secondary" className="text-[10px]">
                  Not Deployed
                </Badge>
              ) : (
                <Badge variant="success" className="text-[10px]">
                  Deployed & Enforcing
                </Badge>
              )}
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <div className="flex items-center gap-2">
              <Label className="text-[11px] shrink-0 text-muted-foreground">
                Preset:
              </Label>
              <Select
                value={secureGuardPreset}
                onValueChange={(value) => {
                  if (
                    ["beginner", "balanced", "maximum", "custom"].includes(
                      value,
                    )
                  ) {
                    onPresetChange(value as SecureGuardPreset);
                  }
                }}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="beginner">
                    Beginner (Permissive)
                  </SelectItem>
                  <SelectItem value="balanced">
                    Balanced (Recommended)
                  </SelectItem>
                  <SelectItem value="maximum">Maximum (Strict JWT)</SelectItem>
                  <SelectItem value="custom">Custom</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                size="sm"
                className="h-8 text-xs flex-1 gap-1.5"
                onClick={onInstallSecureGuard}
                disabled={isInstallingSecureGuard}
              >
                {isInstallingSecureGuard ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Shield className="h-3.5 w-3.5" />
                )}
                Install / Update Plugin
              </Button>

              <Button
                size="sm"
                variant="outline"
                className="h-8 text-xs gap-1.5"
                onClick={onDeployWatchdog}
                disabled={isDeployingWatchdog}
              >
                {isDeployingWatchdog ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" />
                )}
                Deploy Watchdog
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
