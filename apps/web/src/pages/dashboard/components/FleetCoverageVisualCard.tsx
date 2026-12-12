import React from "react";
import { Layers, HardDrive, Activity } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { DashboardEnvironment } from "./QuickBackupDialog";

interface FleetCoverageVisualCardProps {
  environments: DashboardEnvironment[];
  monitorCount: number;
  runningJobCount: number;
  isLoading?: boolean;
}

interface RadialMeterProps {
  label: string;
  valueLabel: string;
  pct: number;
  strokeClass: string;
}

function RadialMeter({
  label,
  valueLabel,
  pct,
  strokeClass,
}: RadialMeterProps): React.ReactElement {
  const clamped = Math.min(100, Math.max(0, Math.round(pct)));
  const radius = 24;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;

  return (
    <div className="flex flex-col items-center gap-1.5 rounded-lg border border-border/60 bg-muted/25 p-2.5 text-center">
      <div className="relative h-14 w-14 flex items-center justify-center">
        <svg className="h-14 w-14 -rotate-90" viewBox="0 0 60 60">
          <circle
            cx="30"
            cy="30"
            r={radius}
            fill="none"
            strokeWidth="5"
            className="stroke-muted"
          />
          <circle
            cx="30"
            cy="30"
            r={radius}
            fill="none"
            strokeWidth="5"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className={strokeClass}
          />
        </svg>
        <span className="absolute text-xs font-bold tabular-nums text-foreground">
          {valueLabel}
        </span>
      </div>
      <span className="text-[11px] font-medium text-muted-foreground leading-tight">
        {label}
      </span>
    </div>
  );
}

export function FleetCoverageVisualCard({
  environments,
  monitorCount,
  runningJobCount,
  isLoading = false,
}: FleetCoverageVisualCardProps): React.ReactElement {
  const total = environments.length;
  const prodCount = environments.filter((e) => e.type === "production").length;
  const stagingCount = environments.filter((e) => e.type === "staging").length;
  const otherCount = Math.max(0, total - prodCount - stagingCount);
  const driveCount = environments.filter(
    (e) => Boolean(e.google_drive_folder_id),
  ).length;

  const prodPct = total > 0 ? Math.round((prodCount / total) * 100) : 0;
  const stagingPct = total > 0 ? Math.round((stagingCount / total) * 100) : 0;
  const otherPct = Math.max(0, 100 - prodPct - stagingPct);
  const drivePct = total > 0 ? Math.round((driveCount / total) * 100) : 0;
  const monitorCoveragePct =
    total > 0 ? Math.min(100, Math.round((monitorCount / total) * 100)) : 0;

  return (
    <Card className="flex flex-col justify-between">
      <CardHeader className="pb-3 border-b border-border/50">
        <CardTitle className="flex items-center justify-between text-base">
          <span className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-primary" />
            Fleet Readiness &amp; Mix
          </span>
          <span className="text-xs font-normal text-muted-foreground tabular-nums">
            {total} {total === 1 ? "env" : "envs"}
          </span>
        </CardTitle>
      </CardHeader>

      <CardContent className="pt-4 space-y-4 flex-1 flex flex-col justify-between">
        {isLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-4 w-full" />
            <div className="grid grid-cols-3 gap-2">
              <Skeleton className="h-24 rounded-lg" />
              <Skeleton className="h-24 rounded-lg" />
              <Skeleton className="h-24 rounded-lg" />
            </div>
          </div>
        ) : (
          <>
            {/* Environment Mix Segmented Bar */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-foreground">
                  Environment Tier Split
                </span>
                <span className="text-muted-foreground tabular-nums">
                  {prodCount} prod · {stagingCount} staging
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-muted overflow-hidden flex">
                {total > 0 && (
                  <>
                    {prodPct > 0 && (
                      <div
                        className="h-full bg-primary"
                        style={{ width: `${prodPct}%` }}
                        title={`Production: ${prodCount}`}
                      />
                    )}
                    {stagingPct > 0 && (
                      <div
                        className="h-full bg-info"
                        style={{ width: `${stagingPct}%` }}
                        title={`Staging: ${stagingCount}`}
                      />
                    )}
                    {otherPct > 0 && (
                      <div
                        className="h-full bg-muted-foreground/40"
                        style={{ width: `${otherPct}%` }}
                        title={`Other: ${otherCount}`}
                      />
                    )}
                  </>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-primary" />
                  Production ({prodCount})
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-info" />
                  Staging ({stagingCount})
                </span>
                {otherCount > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-muted-foreground/50" />
                    Other ({otherCount})
                  </span>
                )}
              </div>
            </div>

            {/* 3 Circular Gauges */}
            <div className="grid grid-cols-3 gap-2">
              <RadialMeter
                label="Offsite Drive Coverage"
                valueLabel={`${drivePct}%`}
                pct={drivePct}
                strokeClass="stroke-primary"
              />
              <RadialMeter
                label="Monitor Coverage"
                valueLabel={`${monitorCoveragePct}%`}
                pct={monitorCoveragePct}
                strokeClass="stroke-success"
              />
              <RadialMeter
                label="Prod Share"
                valueLabel={`${prodPct}%`}
                pct={prodPct}
                strokeClass="stroke-info"
              />
            </div>

            <div className="flex items-center justify-between pt-2.5 border-t border-border/50 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <HardDrive className="h-3.5 w-3.5 text-primary" />
                {driveCount}/{total} offsite Drive
              </span>
              <span className="inline-flex items-center gap-1.5 tabular-nums">
                <Activity className="h-3.5 w-3.5 text-info" />
                {runningJobCount} running jobs
              </span>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
