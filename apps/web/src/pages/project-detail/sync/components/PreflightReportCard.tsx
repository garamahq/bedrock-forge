import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ShieldCheck,
  Settings,
} from "lucide-react";
import { Link } from "react-router-dom";
import type { PreflightReport, PreflightStatus } from "@bedrock-forge/shared";
import { Button } from "@/components/ui/button";

const STATUS_META: Record<
  PreflightStatus,
  {
    icon: typeof CheckCircle2;
    badge: string;
    rowBg: string;
    iconColor: string;
    label: string;
    rowLabel: string;
  }
> = {
  pass: {
    icon: CheckCircle2,
    badge: "border-success/30 bg-success/10 text-success",
    rowBg: "",
    iconColor: "text-success",
    label: "Ready",
    rowLabel: "Ready",
  },
  warn: {
    icon: AlertTriangle,
    badge: "border-warning/35 bg-warning/10 text-warning",
    rowBg: "rounded-lg border border-warning/30 bg-warning/5 px-3 py-2",
    iconColor: "text-warning",
    label: "Warnings",
    rowLabel: "Warning",
  },
  block: {
    icon: XCircle,
    badge: "border-destructive/40 bg-destructive/10 text-destructive",
    rowBg: "rounded-lg border border-destructive/35 bg-destructive/5 px-3 py-2",
    iconColor: "text-destructive",
    label: "Blocked",
    rowLabel: "Blocked",
  },
};

export function PreflightReportCard({
  report,
  configureEnvironmentHref,
  onConfigureTarget,
}: {
  report: PreflightReport;
  configureEnvironmentHref?: string;
  onConfigureTarget?: () => void;
}) {
  const overallMeta = STATUS_META[report.overall];
  const blockers = report.checks.filter((c) => c.status === "block");
  const warnings = report.checks.filter((c) => c.status === "warn");

  const isTargetConfigIssue = (item: PreflightReport["checks"][number]) =>
    item.status !== "pass" &&
    (item.id === "backup" ||
      item.id === "ssh-target" ||
      /google drive|folder|root|ssh/i.test(item.summary));

  return (
    <div
      data-testid="preflight-report-card"
      className="rounded-xl border border-border/70 bg-card/60 p-4 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <ShieldCheck className="h-4 w-4 text-primary" />
          Preflight Verification
          <span className="text-xs font-normal text-muted-foreground tabular-nums">
            ({report.durationMs}ms)
          </span>
        </div>
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${overallMeta.badge}`}
        >
          {overallMeta.label}
        </span>
      </div>

      {(blockers.length > 0 || warnings.length > 0) && (
        <div className="space-y-1.5 text-xs">
          {blockers.length > 0 && (
            <div className="rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2 text-destructive font-medium">
              {blockers.length} blocker{blockers.length === 1 ? "" : "s"}:{" "}
              {blockers.map((b) => b.title).join(" · ")}
            </div>
          )}
          {warnings.length > 0 && (
            <div className="rounded-lg border border-warning/35 bg-warning/10 px-3 py-2 text-foreground">
              <span className="font-semibold text-warning">
                {warnings.length} warning{warnings.length === 1 ? "" : "s"}:{" "}
              </span>
              <span>{warnings.map((w) => w.title).join(" · ")}</span>
            </div>
          )}
        </div>
      )}

      <ul className="space-y-1.5 text-sm">
        {report.checks.map((item) => {
          const meta = STATUS_META[item.status];
          const Icon = meta.icon;
          const isAlertRow = item.status !== "pass";
          return (
            <li
              key={item.id}
              className={
                isAlertRow
                  ? `flex gap-2.5 ${meta.rowBg}`
                  : "py-2 border-b border-border/40 last:border-b-0 flex gap-2.5"
              }
            >
              <Icon className={`h-4 w-4 mt-0.5 shrink-0 ${meta.iconColor}`} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium leading-snug">{item.title}</p>
                  {isAlertRow && (
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium shrink-0 ${meta.badge}`}
                    >
                      {meta.rowLabel}
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {item.summary}
                </p>
                {item.detail && (
                  <p className="text-xs text-muted-foreground/80 mt-0.5 font-mono break-all">
                    {item.detail}
                  </p>
                )}
                {isTargetConfigIssue(item) &&
                  (configureEnvironmentHref || onConfigureTarget) && (
                    <div className="mt-2">
                      {onConfigureTarget ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 text-xs gap-1.5"
                          onClick={onConfigureTarget}
                        >
                          <Settings className="h-3 w-3" />
                          Configure Environment
                        </Button>
                      ) : configureEnvironmentHref ? (
                        <Button
                          asChild
                          variant="outline"
                          size="sm"
                          className="h-7 text-xs gap-1.5"
                        >
                          <Link to={configureEnvironmentHref}>
                            <Settings className="h-3 w-3" />
                            Configure Environment
                          </Link>
                        </Button>
                      ) : null}
                    </div>
                  )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
