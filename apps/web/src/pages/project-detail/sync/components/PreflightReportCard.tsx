import { CheckCircle2, AlertTriangle, XCircle, ShieldCheck } from "lucide-react";
import type { PreflightReport, PreflightStatus } from "@bedrock-forge/shared";

const STATUS_META: Record<
  PreflightStatus,
  {
    icon: typeof CheckCircle2;
    badge: string;
    iconColor: string;
    label: string;
  }
> = {
  pass: {
    icon: CheckCircle2,
    badge:
      "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
    iconColor: "text-emerald-500",
    label: "Ready",
  },
  warn: {
    icon: AlertTriangle,
    badge:
      "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
    iconColor: "text-amber-500",
    label: "Warnings",
  },
  block: {
    icon: XCircle,
    badge: "border-destructive/40 bg-destructive/10 text-destructive",
    iconColor: "text-destructive",
    label: "Blocked",
  },
};

export function PreflightReportCard({ report }: { report: PreflightReport }) {
  const overallMeta = STATUS_META[report.overall];

  return (
    <div
      data-testid="preflight-report-card"
      className="rounded-xl border border-border/70 bg-card/60 p-4 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <ShieldCheck className="h-4 w-4 text-primary" />
          Preflight Verification
          <span className="text-xs font-normal text-muted-foreground">
            ({report.durationMs}ms)
          </span>
        </div>
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${overallMeta.badge}`}
        >
          {overallMeta.label}
        </span>
      </div>

      <ul className="divide-y divide-border/50 text-sm">
        {report.checks.map((item) => {
          const meta = STATUS_META[item.status];
          const Icon = meta.icon;
          return (
            <li key={item.id} className="py-2 first:pt-0 last:pb-0 flex gap-2.5">
              <Icon className={`h-4 w-4 mt-0.5 shrink-0 ${meta.iconColor}`} />
              <div className="min-w-0 flex-1">
                <p className="font-medium leading-snug">{item.title}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {item.summary}
                </p>
                {item.detail && (
                  <p className="text-xs text-muted-foreground/80 mt-0.5 font-mono break-all">
                    {item.detail}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
