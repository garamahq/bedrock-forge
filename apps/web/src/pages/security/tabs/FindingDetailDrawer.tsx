import React, { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  HelpCircle,
  History,
  Info,
  Server as ServerIcon,
  ShieldAlert,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import {
  SECURITY_CATEGORY_META,
  type SecurityFindingCategory,
} from "@bedrock-forge/shared";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api } from "@/lib/api-client";
import { toast } from "@/hooks/use-toast";
import type { SecurityFindingItem, FindingStatus } from "../types";
import {
  SECURITY_SEVERITY_CLASSES as SEVERITY_BADGE_CLASSES,
  SECURITY_STATUS_CLASSES as STATUS_BADGE_CLASSES,
} from "../components";

interface FindingDetailDrawerProps {
  findingId: number | null;
  onClose: () => void;
  onRemediateClick?: (finding: SecurityFindingItem) => void;
}

const INTENT_GROUP_BANNER: Record<
  "active_threat" | "vulnerability" | "exposure" | "hardening",
  { badge: string; tone: string; guidance: string }
> = {
  active_threat: {
    badge: "Active Threat Signal",
    tone: "bg-destructive/10 border-destructive/30 text-foreground",
    guidance:
      "This finding indicates potential malicious code, unauthorized runtime execution, or tampering. Inspect the evidence below before making changes.",
  },
  vulnerability: {
    badge: "Known Security Vulnerability (CVE)",
    tone: "bg-warning/10 border-warning/35 text-foreground",
    guidance:
      "An installed component matches a published security advisory. Updating to the patched version resolves the risk safely.",
  },
  exposure: {
    badge: "Sensitive Exposure / Access Risk",
    tone: "bg-warning/10 border-warning/35 text-foreground",
    guidance:
      "Sensitive files, database settings, administrator accounts, or certificates are exposed or misconfigured.",
  },
  hardening: {
    badge: "Preventive Hardening Tip",
    tone: "bg-muted/50 border-border text-foreground",
    guidance:
      "This is a preventive defense-in-depth improvement — not evidence of an active breach.",
  },
};

function renderStructuredEvidence(evidence: unknown) {
  if (!evidence) return null;
  if (typeof evidence === "string") {
    return (
      <div className="bg-muted/40 p-3 rounded-lg border border-border/60 text-xs font-mono whitespace-pre-wrap break-words">
        {evidence}
      </div>
    );
  }
  if (typeof evidence !== "object" || Array.isArray(evidence)) {
    return null;
  }

  const rec = evidence as Record<string, unknown>;
  const cve =
    typeof rec.cve === "string"
      ? rec.cve
      : Array.isArray(rec.cves) && typeof rec.cves[0] === "string"
        ? (rec.cves as string[]).join(", ")
        : null;
  const cvss =
    typeof rec.cvss === "number"
      ? rec.cvss
      : typeof rec.cvssScore === "number"
        ? rec.cvssScore
        : null;
  const fixedIn =
    typeof rec.fixedIn === "string"
      ? rec.fixedIn
      : typeof rec.fixed_in === "string"
        ? rec.fixed_in
        : null;
  const installedVersion =
    typeof rec.installedVersion === "string"
      ? rec.installedVersion
      : typeof rec.version === "string"
        ? rec.version
        : null;
  const references = Array.isArray(rec.references)
    ? rec.references.filter(
        (u): u is string => typeof u === "string" && /^https?:\/\//i.test(u),
      )
    : [];

  const listEntries = Object.entries(rec).filter(
    ([k, v]) =>
      k !== "references" &&
      k !== "cves" &&
      Array.isArray(v) &&
      v.length > 0,
  );

  const scalarEntries = Object.entries(rec).filter(
    ([k, v]) =>
      ![
        "cve",
        "cves",
        "cvss",
        "cvssScore",
        "fixedIn",
        "fixed_in",
        "installedVersion",
        "version",
        "references",
      ].includes(k) &&
      (typeof v === "string" || typeof v === "number" || typeof v === "boolean"),
  );

  return (
    <div className="space-y-3">
      {(cve || cvss !== null || fixedIn || installedVersion) && (
        <div className="rounded-lg border border-border/75 bg-muted/25 p-3.5 space-y-2">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            {cve && (
              <div>
                <span className="text-muted-foreground block">Advisory ID</span>
                <span className="font-mono font-bold text-destructive">
                  {cve}
                </span>
              </div>
            )}
            {cvss !== null && (
              <div>
                <span className="text-muted-foreground block">CVSS Score</span>
                <span className="font-mono font-bold">{cvss} / 10</span>
              </div>
            )}
            {installedVersion && (
              <div>
                <span className="text-muted-foreground block">Installed</span>
                <span className="font-mono font-semibold">
                  v{installedVersion}
                </span>
              </div>
            )}
            {fixedIn && (
              <div>
                <span className="text-muted-foreground block">Patched In</span>
                <span className="font-mono font-bold text-success">
                  v{fixedIn}
                </span>
              </div>
            )}
          </div>

          {references.length > 0 && (
            <div className="pt-2 border-t border-border/50 space-y-1">
              <span className="text-xs font-semibold text-muted-foreground block">
                Official Advisory References
              </span>
              <div className="flex flex-wrap gap-2">
                {references.slice(0, 4).map((url) => {
                  let host = "Advisory";
                  try {
                    host = new URL(url).hostname.replace(/^www\./, "");
                  } catch {
                    // fallback label
                  }
                  return (
                    <a
                      key={url}
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-primary hover:underline bg-background px-2 py-1 rounded border border-border/60"
                    >
                      {host}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {scalarEntries.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-lg border border-border/60 bg-muted/20 p-3 text-xs">
          {scalarEntries.map(([key, val]) => (
            <div key={key} className="min-w-0">
              <span className="text-muted-foreground capitalize block">
                {key.replace(/([A-Z])/g, " $1").replace(/_/g, " ")}
              </span>
              <span className="font-mono font-medium break-all text-foreground">
                {String(val)}
              </span>
            </div>
          ))}
        </div>
      )}

      {listEntries.map(([key, arr]) => {
        const items = arr as unknown[];
        return (
          <div
            key={key}
            className="rounded-lg border border-border/60 bg-muted/20 p-3 space-y-1.5"
          >
            <span className="text-xs font-semibold text-muted-foreground block">
              {key.replace(/([A-Z])/g, " $1").replace(/_/g, " ")} ({items.length})
            </span>
            <ul className="max-h-44 overflow-y-auto space-y-1 text-xs font-mono">
              {items.slice(0, 25).map((entry, idx) => (
                <li
                  key={idx}
                  className="bg-background/80 px-2 py-1 rounded border border-border/40 break-all"
                >
                  {typeof entry === "object" && entry !== null
                    ? Object.entries(entry as Record<string, unknown>)
                        .map(([ek, ev]) => `${ek}: ${String(ev)}`)
                        .join(" · ")
                    : String(entry)}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

export function FindingDetailDrawer({
  findingId,
  onClose,
  onRemediateClick,
}: FindingDetailDrawerProps) {
  const queryClient = useQueryClient();
  const [transitionDialog, setTransitionDialog] = useState<{
    status: FindingStatus;
    title: string;
  } | null>(null);
  const [transitionNote, setTransitionNote] = useState("");

  const { data: finding, isLoading } = useQuery<SecurityFindingItem>({
    queryKey: ["security", "finding", findingId],
    queryFn: () => api.get(`/security/findings/${findingId}`),
    enabled: findingId !== null,
  });

  const transitionMutation = useMutation<
    SecurityFindingItem,
    Error,
    { status: FindingStatus; note?: string }
  >({
    mutationFn: ({
      status,
      note,
    }: {
      status: FindingStatus;
      note?: string;
    }) =>
      api.post(`/security/findings/${findingId}/transition`, {
        status,
        note: note?.trim() || undefined,
      }),
    onSuccess: (updated) => {
      toast({
        title: "Finding updated",
        description: `Status changed to ${(updated?.status || "updated").replace("_", " ")}`,
      });
      setTransitionDialog(null);
      setTransitionNote("");
      void queryClient.invalidateQueries({
        queryKey: ["security", "finding", findingId],
      });
      void queryClient.invalidateQueries({
        queryKey: ["security", "findings"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["security", "overview"],
      });
    },
    onError: (err) => {
      toast({
        title: "Failed to update status",
        description: err.message || "An error occurred",
        variant: "destructive",
      });
    },
  });

  const handleStatusChange = (status: FindingStatus, title: string) => {
    setTransitionDialog({ status, title });
    setTransitionNote("");
  };

  const submitTransition = () => {
    if (!transitionDialog) return;
    transitionMutation.mutate({
      status: transitionDialog.status,
      note: transitionNote,
    });
  };

  const copyRawJson = () => {
    if (!finding?.evidence) return;
    const raw =
      typeof finding.evidence === "string"
        ? finding.evidence
        : JSON.stringify(finding.evidence, null, 2);
    void navigator.clipboard?.writeText(raw);
    toast({ title: "Copied raw evidence JSON" });
  };

  const catMeta = finding
    ? SECURITY_CATEGORY_META[finding.category as SecurityFindingCategory]
    : undefined;
  const intentBanner =
    INTENT_GROUP_BANNER[catMeta?.group ?? "hardening"];

  const projectLink =
    finding?.environment?.project?.id && finding.environment.id
      ? ["VULNERABLE_PLUGINS", "ABANDONED_PLUGINS", "INACTIVE_PLUGINS"].includes(
          finding.category,
        )
        ? {
            to: `/projects/${finding.environment.project.id}?tab=plugins&env=${finding.environment.id}`,
            label: "Open Safe Plugin Updater",
          }
        : finding.category === "WORDPRESS_CORE"
          ? {
              to: `/projects/${finding.environment.project.id}?tab=wp-core&env=${finding.environment.id}`,
              label: "Open WordPress Core Updater",
            }
          : {
              to: `/projects/${finding.environment.project.id}?tab=security&env=${finding.environment.id}`,
              label: "Open Site Security Workspace",
            }
      : null;

  return (
    <>
      <Sheet
        open={findingId !== null}
        onOpenChange={(open) => !open && onClose()}
      >
        <SheetContent className="sm:max-w-2xl overflow-y-auto w-full p-6 space-y-6">
          {isLoading && (
            <div className="flex items-center justify-center py-20 text-muted-foreground text-sm">
              <Clock className="h-5 w-5 animate-spin mr-2" />
              Loading finding details...
            </div>
          )}

          {!isLoading && finding && (
            <>
              <SheetHeader className="space-y-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge
                    variant="outline"
                    className={`font-semibold uppercase text-xs ${SEVERITY_BADGE_CLASSES[finding.severity]}`}
                  >
                    {finding.severity}
                  </Badge>
                  <Badge
                    variant="outline"
                    className={`capitalize text-xs ${STATUS_BADGE_CLASSES[finding.status]}`}
                  >
                    {finding.status.replace("_", " ")}
                  </Badge>
                  <Badge variant="secondary" className="text-xs">
                    {catMeta?.label ?? finding.category}
                  </Badge>
                </div>
                <SheetTitle className="text-lg font-bold leading-snug">
                  {finding.title}
                </SheetTitle>
                <SheetDescription className="text-sm text-muted-foreground leading-relaxed">
                  {finding.description}
                </SheetDescription>
              </SheetHeader>

              {/* 1. Plain-Language Meaning Banner */}
              <div className={`rounded-xl border p-3.5 space-y-1 ${intentBanner.tone}`}>
                <div className="text-xs font-bold flex items-center gap-1.5">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  {intentBanner.badge}
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {catMeta?.summary
                    ? `${catMeta.summary} ${intentBanner.guidance}`
                    : intentBanner.guidance}
                </p>
              </div>

              {/* 2. Guided Action & Triage Buttons */}
              <div className="space-y-2.5 pt-1 pb-3 border-y border-border">
                <div className="flex flex-wrap gap-2">
                  {projectLink && (
                    <Button size="sm" variant="default" asChild>
                      <Link to={projectLink.to} onClick={onClose}>
                        {projectLink.label}
                        <ArrowUpRight className="h-3.5 w-3.5 ml-1" />
                      </Link>
                    </Button>
                  )}

                  {finding.remediation_available && (
                    <Button
                      size="sm"
                      variant={projectLink ? "secondary" : "default"}
                      onClick={() => onRemediateClick?.(finding)}
                    >
                      <Wrench className="h-3.5 w-3.5 mr-1.5" />
                      Guided Remediation
                    </Button>
                  )}

                  {finding.status !== "investigating" && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        handleStatusChange(
                          "investigating",
                          "Start Investigation",
                        )
                      }
                    >
                      <Eye className="h-3.5 w-3.5 mr-1.5 text-info" />
                      Investigate
                    </Button>
                  )}
                  {finding.status !== "acknowledged" && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        handleStatusChange(
                          "acknowledged",
                          "Acknowledge Finding",
                        )
                      }
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1.5 text-warning" />
                      Acknowledge
                    </Button>
                  )}
                  {finding.status !== "resolved" && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        handleStatusChange("resolved", "Mark as Resolved")
                      }
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1.5 text-success" />
                      Resolve
                    </Button>
                  )}
                  {finding.status !== "ignored" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-muted-foreground"
                      onClick={() =>
                        handleStatusChange(
                          "ignored",
                          "Ignore Permanently (Mute Future Alerts)",
                        )
                      }
                    >
                      <XCircle className="h-3.5 w-3.5 mr-1.5" />
                      Ignore Permanently
                    </Button>
                  )}
                  {finding.status !== "false_positive" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-muted-foreground"
                      onClick={() =>
                        handleStatusChange(
                          "false_positive",
                          "Mark as False Positive",
                        )
                      }
                    >
                      <HelpCircle className="h-3.5 w-3.5 mr-1.5" />
                      False Positive
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  Items marked <strong>Ignored</strong> or{" "}
                  <strong>False Positive</strong> stay muted permanently and
                  will not re-open on future scheduled scans.
                </p>
              </div>

              {/* Target & Scope */}
              <div className="space-y-2.5">
                <h4 className="text-xs font-semibold text-muted-foreground">
                  Affected Target
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm bg-muted/40 p-3.5 rounded-lg border border-border/50">
                  {finding.server && (
                    <div className="flex items-center gap-2">
                      <ServerIcon className="h-4 w-4 text-muted-foreground" />
                      <div>
                        <div className="text-xs text-muted-foreground">
                          Server
                        </div>
                        <div className="font-medium">{finding.server.name}</div>
                        <div className="text-xs text-muted-foreground font-mono">
                          {finding.server.ip_address}
                        </div>
                      </div>
                    </div>
                  )}
                  {finding.environment && (
                    <div className="flex items-center gap-2">
                      <Globe className="h-4 w-4 text-muted-foreground" />
                      <div>
                        <div className="text-xs text-muted-foreground">
                          Website Environment
                        </div>
                        <div className="font-medium">
                          {finding.environment.project?.name || "Project"} (
                          {finding.environment.type})
                        </div>
                        <div className="text-xs text-muted-foreground truncate max-w-[220px]">
                          {finding.environment.url}
                        </div>
                      </div>
                    </div>
                  )}
                  {finding.resource && (
                    <div className="sm:col-span-2 flex items-start gap-2 pt-1 border-t border-border/40">
                      <FileText className="h-4 w-4 text-muted-foreground mt-0.5" />
                      <div className="min-w-0">
                        <div className="text-xs text-muted-foreground">
                          Affected Resource
                        </div>
                        <div className="font-mono text-xs break-all bg-background/80 px-2 py-1 rounded border border-border/50 mt-1">
                          {finding.resource}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* How to Fix / Recommendation */}
              {finding.recommendation && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5">
                    <Info className="h-3.5 w-3.5 text-info" />
                    How to Fix Safely
                  </h4>
                  <div className="p-3.5 bg-info/10 border border-info/25 rounded-lg text-sm leading-relaxed text-foreground">
                    {finding.recommendation}
                  </div>
                </div>
              )}

              {/* 3. Structured Visual Evidence + Collapsible Raw JSON */}
              {Boolean(finding.evidence) && (
                <div className="space-y-2.5">
                  <h4 className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5">
                    <Terminal className="h-3.5 w-3.5 text-warning" />
                    Evidence &amp; Technical Context
                  </h4>

                  {renderStructuredEvidence(finding.evidence)}

                  <details className="rounded-lg border border-border/70 bg-muted/30">
                    <summary className="cursor-pointer select-none px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground flex items-center justify-between">
                      <span>Technical Raw JSON</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-xs"
                        onClick={(e) => {
                          e.preventDefault();
                          copyRawJson();
                        }}
                      >
                        <Copy className="h-3 w-3 mr-1" />
                        Copy
                      </Button>
                    </summary>
                    <div className="p-3 border-t border-border/60 overflow-x-auto">
                      <pre className="text-xs font-mono text-foreground whitespace-pre-wrap break-words">
                        {typeof finding.evidence === "string"
                          ? finding.evidence
                          : JSON.stringify(finding.evidence, null, 2)}
                      </pre>
                    </div>
                  </details>
                </div>
              )}

              {/* 4. Timestamps & Audit History */}
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-muted-foreground">
                  Detection Timeline
                </h4>
                <div className="grid grid-cols-3 gap-2 text-xs text-muted-foreground bg-muted/20 p-3 rounded-lg border border-border/40">
                  <div>
                    <span className="block font-medium text-foreground">
                      First Seen
                    </span>
                    {new Date(finding.first_seen_at).toLocaleString()}
                  </div>
                  <div>
                    <span className="block font-medium text-foreground">
                      Last Seen
                    </span>
                    {new Date(finding.last_seen_at).toLocaleString()}
                  </div>
                  <div>
                    <span className="block font-medium text-foreground">
                      Resolved At
                    </span>
                    {finding.resolved_at
                      ? new Date(finding.resolved_at).toLocaleString()
                      : "Open"}
                  </div>
                </div>
              </div>

              {finding.transitions && finding.transitions.length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5">
                    <History className="h-3.5 w-3.5" />
                    Activity History
                  </h4>
                  <div className="space-y-2 border-l-2 border-border pl-3 ml-1.5">
                    {finding.transitions.map((t) => (
                      <div
                        key={t.id}
                        className="text-xs space-y-0.5 relative py-1"
                      >
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-foreground capitalize">
                            {t.to_status.replace("_", " ")}
                          </span>
                          {t.from_status && (
                            <span className="text-muted-foreground">
                              from {t.from_status.replace("_", " ")}
                            </span>
                          )}
                          <span className="text-muted-foreground text-xs">
                            {new Date(t.created_at).toLocaleString()}
                          </span>
                        </div>
                        {t.actor && (
                          <div className="text-muted-foreground text-xs">
                            by {t.actor.name} ({t.actor.email})
                          </div>
                        )}
                        {t.note && (
                          <div className="bg-muted/40 text-foreground p-2 rounded text-xs mt-1 border border-border/40">
                            {t.note}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Status Transition Dialog */}
      <Dialog
        open={transitionDialog !== null}
        onOpenChange={(open) => !open && setTransitionDialog(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{transitionDialog?.title}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <p className="text-sm text-muted-foreground">
              Add an optional note to record context for this status update in
              the audit trail.
            </p>
            <Textarea
              placeholder="e.g. Verified legitimate script; accepted risk for staging..."
              value={transitionNote}
              onChange={(e) => setTransitionNote(e.target.value)}
              rows={3}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setTransitionDialog(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={submitTransition}
              disabled={transitionMutation.isPending}
            >
              {transitionMutation.isPending ? "Updating..." : "Confirm Status"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
