import React, { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Database,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import type { SecurityFeedsConfigResponse } from "@bedrock-forge/shared";
import { api } from "@/lib/api-client";
import { toast } from "@/hooks/use-toast";
import { useAuthStore } from "@/store/auth.store";
import { ActionIconButton } from "@/components/ui/action-icon-button";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

interface TestFeedsResponse {
  success: boolean;
  message: string;
  wpvulnReachable: boolean;
  config: SecurityFeedsConfigResponse;
}

function renderWpscanStatusBadge(
  status: SecurityFeedsConfigResponse["wpscanStatus"] | undefined,
) {
  switch (status) {
    case "active":
      return (
        <Badge variant="success" className="gap-1">
          <CheckCircle2 className="h-3 w-3" />
          Active
        </Badge>
      );
    case "expiring_soon":
      return (
        <Badge variant="warning" className="gap-1">
          <CalendarClock className="h-3 w-3" />
          Expiring Soon
        </Badge>
      );
    case "quota_exhausted":
      return (
        <Badge variant="warning" className="gap-1">
          <AlertTriangle className="h-3 w-3" />
          Daily Quota Reached
        </Badge>
      );
    case "expired":
      return (
        <Badge variant="destructive" className="gap-1">
          <XCircle className="h-3 w-3" />
          Key Expired
        </Badge>
      );
    case "invalid":
      return (
        <Badge variant="destructive" className="gap-1">
          <XCircle className="h-3 w-3" />
          Invalid Token
        </Badge>
      );
    default:
      return <Badge variant="secondary">Optional · Not Configured</Badge>;
  }
}

export function SecurityFeedsPanel(): React.ReactElement {
  const queryClient = useQueryClient();
  const isAdmin = useAuthStore(
    (s) => s.user?.roles?.includes("admin") ?? false,
  );

  const { data: config, isLoading } = useQuery<SecurityFeedsConfigResponse>({
    queryKey: ["security-feeds-status"],
    queryFn: () => api.get<SecurityFeedsConfigResponse>("/settings/security-feeds"),
  });

  const [newToken, setNewToken] = useState("");
  const [lifetimeMode, setLifetimeMode] = useState<"lifetime" | "dated">(
    "lifetime",
  );
  const [expiryDate, setExpiryDate] = useState("");
  const [wpvulnEnabled, setWpvulnEnabled] = useState(true);
  const [osvComposerEnabled, setOsvComposerEnabled] = useState(true);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    message: string;
  } | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  useEffect(() => {
    if (!config) return;
    setWpvulnEnabled(config.wpvulnEnabled);
    setOsvComposerEnabled(config.osvComposerEnabled);
    if (config.wpscanKeyExpiresAt) {
      setLifetimeMode("dated");
      setExpiryDate(config.wpscanKeyExpiresAt.slice(0, 10));
    } else {
      setLifetimeMode("lifetime");
      setExpiryDate("");
    }
  }, [config]);

  const invalidateFeeds = () => {
    void queryClient.invalidateQueries({ queryKey: ["security-feeds-status"] });
  };

  const saveMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      api.put<SecurityFeedsConfigResponse>("/settings/security-feeds", payload),
    onSuccess: () => {
      setNewToken("");
      invalidateFeeds();
      toast({
        title: "Vulnerability feed settings saved",
        description:
          "Active feeds and WPScan key lifecycle settings have been updated.",
      });
    },
    onError: (err: Error) => {
      toast({
        title: "Could not save feed settings",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const testMutation = useMutation({
    mutationFn: () =>
      api.post<TestFeedsResponse>("/settings/security-feeds/test", {}),
    onSuccess: (res) => {
      setTestResult({ success: res.success, message: res.message });
      invalidateFeeds();
      toast({
        title: res.success ? "Security feeds verified" : "Feed check warning",
        description: res.message,
        variant: res.success ? "default" : "destructive",
      });
    },
    onError: (err: Error) => {
      toast({
        title: "Feed verification failed",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const deleteKeyMutation = useMutation({
    mutationFn: () => api.delete("/settings/security-feeds/wpscan-key"),
    onSuccess: () => {
      setDeleteOpen(false);
      setTestResult(null);
      invalidateFeeds();
      toast({
        title: "WPScan key removed",
        description:
          "WPVulnerability free CVE scanning continues automatically.",
      });
    },
    onError: (err: Error) => {
      toast({
        title: "Failed to remove key",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const handleSave = () => {
    const payload: Record<string, unknown> = {
      wpvulnEnabled,
      osvComposerEnabled,
    };
    if (newToken.trim()) {
      payload.wpscanApiToken = newToken.trim();
    }
    if (lifetimeMode === "lifetime") {
      payload.clearWpscanKeyExpiresAt = true;
    } else if (expiryDate) {
      payload.wpscanKeyExpiresAt = new Date(
        `${expiryDate}T23:59:59.000Z`,
      ).toISOString();
    }
    saveMutation.mutate(payload);
  };

  const quotaLimit = config?.wpscanRequestsLimit ?? null;
  const quotaRemaining = config?.wpscanRequestsRemaining ?? null;
  const quotaPercentage =
    quotaLimit && quotaLimit > 0 && quotaRemaining !== null && quotaRemaining >= 0
      ? Math.max(0, Math.min(100, Math.round((quotaRemaining / quotaLimit) * 100)))
      : null;

  return (
    <div className="space-y-5">
      <Card className="overflow-hidden border-border/75">
        <CardHeader className="bg-muted/35 pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-primary/10 rounded-xl">
                <Database className="h-5 w-5 text-primary" />
              </div>
              <div>
                <CardTitle className="text-base sm:text-lg">
                  Vulnerability Intelligence Feeds
                </CardTitle>
                <CardDescription className="text-xs sm:text-sm">
                  Zero-load CVE detection runs inside the Forge worker with 24-hour
                  cross-site caching — zero extra CPU or SSH load on your servers.
                </CardDescription>
              </div>
            </div>

            {isAdmin && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => testMutation.mutate()}
                disabled={testMutation.isPending || isLoading}
              >
                {testMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
                )}
                Verify Feeds &amp; Quota
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="pt-6 space-y-6">
          {/* Baseline Free Feeds */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-border/75 p-4 bg-muted/15 flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-semibold">
                    WPVulnerability Public CVE Feed
                  </span>
                  <Badge variant="success" className="text-xs">
                    Primary · Free
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Covers WordPress core, plugins, themes, and PHP runtime CVEs
                  with no API key or daily request cap.
                </p>
              </div>
              <Switch
                checked={wpvulnEnabled}
                onCheckedChange={setWpvulnEnabled}
                disabled={!isAdmin || saveMutation.isPending}
                aria-label="Enable WPVulnerability feed"
              />
            </div>

            <div className="rounded-xl border border-border/75 p-4 bg-muted/15 flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-semibold">
                    OSV.dev Bedrock Composer Audit
                  </span>
                  <Badge variant="secondary" className="text-xs">
                    Zero-Load · Free
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Inspects <code className="font-mono">composer.lock</code>{" "}
                  packages off-server against Packagist security advisories.
                </p>
              </div>
              <Switch
                checked={osvComposerEnabled}
                onCheckedChange={setOsvComposerEnabled}
                disabled={!isAdmin || saveMutation.isPending}
                aria-label="Enable OSV Composer vulnerability feed"
              />
            </div>
          </div>

          {/* WPScan Enrichment & Key Lifecycle Card */}
          <div className="rounded-xl border border-border/80 p-5 bg-card space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <KeyRound className="h-4 w-4 text-primary" />
                  <h3 className="text-sm font-bold">
                    WPScan v3 Enrichment &amp; Key Lifecycle
                  </h3>
                  {isLoading ? (
                    <Badge variant="outline">Loading...</Badge>
                  ) : (
                    renderWpscanStatusBadge(config?.wpscanStatus)
                  )}
                  {config?.wpscanPlan && (
                    <Badge variant="outline" className="text-xs capitalize">
                      Plan: {config.wpscanPlan}
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {config?.hasWpscanKey ? (
                    <>
                      Active Key:{" "}
                      <span className="font-mono font-medium text-foreground">
                        {config.wpscanKeyPreview}
                      </span>{" "}
                      (
                      {config.wpscanKeySource === "env"
                        ? "loaded from WPSCAN_API_TOKEN env var"
                        : "encrypted in database"}
                      )
                      {config.wpscanKeyDaysRemaining !== null && (
                        <>
                          {" · "}
                          <span
                            className={
                              config.wpscanKeyDaysRemaining <= 7
                                ? "text-warning font-semibold"
                                : "text-foreground"
                            }
                          >
                            {config.wpscanKeyDaysRemaining <= 0
                              ? "Expired — rotate key below"
                              : `Renews / expires in ${config.wpscanKeyDaysRemaining} day(s)`}
                          </span>
                        </>
                      )}
                      {config.wpscanKeyExpiresAt === null &&
                        " · Lifetime / No expiry set"}
                    </>
                  ) : (
                    "Optional commercial/research enrichment for CVSS scores and premium plugin advisories. WPVulnerability protects your sites even without a WPScan key."
                  )}
                </p>
              </div>

              {isAdmin &&
                config?.hasWpscanKey &&
                config.wpscanKeySource === "database" && (
                  <ActionIconButton
                    variant="outline"
                    icon={Trash2}
                    label="Remove WPScan API key"
                    tooltip="Remove API key"
                    tone="destructive"
                    loading={deleteKeyMutation.isPending}
                    className="shrink-0"
                    onClick={() => setDeleteOpen(true)}
                  />
                )}
            </div>

            {/* Quota Meter */}
            {config?.hasWpscanKey && quotaRemaining !== null && (
              <div className="rounded-lg bg-muted/30 border border-border/60 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-foreground">
                    Daily API Request Budget (24h slug cache active)
                  </span>
                  <span className="font-mono font-semibold">
                    {quotaRemaining < 0
                      ? "Unlimited requests"
                      : `${quotaRemaining}${quotaLimit ? ` / ${quotaLimit}` : ""} remaining today`}
                  </span>
                </div>
                {quotaPercentage !== null && (
                  <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        quotaPercentage <= 15
                          ? "bg-destructive"
                          : quotaPercentage <= 40
                            ? "bg-warning"
                            : "bg-success"
                      }`}
                      style={{ width: `${quotaPercentage}%` }}
                    />
                  </div>
                )}
                {config.wpscanLastCheckedAt && (
                  <p className="text-xs text-muted-foreground">
                    Last quota check:{" "}
                    {new Date(config.wpscanLastCheckedAt).toLocaleString()}
                    {config.wpscanLastError
                      ? ` · Note: ${config.wpscanLastError}`
                      : ""}
                  </p>
                )}
              </div>
            )}

            {isAdmin ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                <div className="space-y-1.5">
                  <Label htmlFor="wpscan-api-token" className="text-xs">
                    {config?.hasWpscanKey
                      ? "Rotate / Renew WPScan API Token"
                      : "WPScan API Token"}
                  </Label>
                  <Input
                    id="wpscan-api-token"
                    type="password"
                    autoComplete="off"
                    value={newToken}
                    onChange={(e) => setNewToken(e.target.value)}
                    placeholder={
                      config?.hasWpscanKey
                        ? "Paste new token to rotate (leave blank to keep current)"
                        : "Paste token from wpscan.com/profile"
                    }
                    className="text-xs font-mono"
                  />
                  <p className="text-xs text-muted-foreground">
                    New tokens are verified against WPScan before replacing an
                    existing working key.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">
                    Key Lifetime / Subscription Expiry
                  </Label>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={
                        lifetimeMode === "lifetime" ? "default" : "outline"
                      }
                      className="text-xs h-9"
                      onClick={() => setLifetimeMode("lifetime")}
                    >
                      Lifetime / No Expiry
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={lifetimeMode === "dated" ? "default" : "outline"}
                      className="text-xs h-9"
                      onClick={() => setLifetimeMode("dated")}
                    >
                      Renewal Date
                    </Button>
                  </div>
                  {lifetimeMode === "dated" && (
                    <Input
                      type="date"
                      aria-label="WPScan key expiry date"
                      value={expiryDate}
                      onChange={(e) => setExpiryDate(e.target.value)}
                      className="text-xs mt-1.5"
                    />
                  )}
                  <p className="text-xs text-muted-foreground">
                    Forge sends a proactive Telegram &amp; inbox reminder 7 days
                    and 1 day before renewal.
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground bg-muted/30 p-3 rounded-lg border border-border/50">
                Administrator permissions are required to rotate the WPScan API
                token or change feed toggles.
              </p>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-2 border-t border-border/60">
              <p className="text-xs text-muted-foreground">
                Note: Free WPScan tokens (25 req/day) are restricted by{" "}
                <a
                  href="https://wpscan.com/api/"
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:text-foreground inline-flex items-center gap-0.5"
                >
                  WPScan terms <ExternalLink className="h-2.5 w-2.5" />
                </a>{" "}
                to non-commercial use. If quota runs out, Forge seamlessly
                continues scanning with WPVulnerability.
              </p>

              {isAdmin && (
                <Button
                  size="sm"
                  onClick={handleSave}
                  disabled={saveMutation.isPending}
                  className="shrink-0"
                >
                  {saveMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5 mr-1.5" />
                  )}
                  Save Feed Settings
                </Button>
              )}
            </div>

            {testResult && (
              <div
                className={`rounded-lg border p-3 text-xs flex items-start gap-2 ${
                  testResult.success
                    ? "bg-success/10 border-success/30 text-foreground"
                    : "bg-warning/10 border-warning/30 text-foreground"
                }`}
              >
                {testResult.success ? (
                  <CheckCircle2 className="h-4 w-4 text-success shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-warning shrink-0 mt-0.5" />
                )}
                <span>{testResult.message}</span>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <AlertDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Remove WPScan API Key?"
        description="This removes the stored WPScan key from Forge. Vulnerability scanning will continue uninterrupted using the free WPVulnerability and OSV.dev feeds."
        confirmLabel="Remove Key"
        isPending={deleteKeyMutation.isPending}
        onConfirm={() => deleteKeyMutation.mutate()}
      />
    </div>
  );
}
