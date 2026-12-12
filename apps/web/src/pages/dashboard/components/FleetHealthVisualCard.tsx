import React from "react";
import { Link } from "react-router-dom";
import { ShieldCheck, ArrowUpRight } from "lucide-react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { ChartTooltip } from "@/components/charts/ChartTooltip";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/crud";
import { cn } from "@/lib/utils";
import type { HealthScore } from "../types";

const HEALTH_COLORS = [
  "hsl(var(--chart-3))",
  "hsl(var(--chart-4))",
  "hsl(var(--chart-5))",
];

interface FleetHealthVisualCardProps {
  healthScores: HealthScore[] | undefined;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  reducedMotion: boolean;
}

interface HealthDriverMetric {
  label: string;
  pct: number;
}

function computeHealthDrivers(scores: HealthScore[]): HealthDriverMetric[] {
  if (scores.length === 0) {
    return [
      { label: "Backup Recency", pct: 0 },
      { label: "Uptime Health", pct: 0 },
      { label: "Domain Safety", pct: 0 },
      { label: "Plugin Scans", pct: 0 },
      { label: "Job Reliability", pct: 0 },
    ];
  }

  const count = scores.length;
  const avg = (getter: (item: HealthScore) => number, maxPoints: number) =>
    Math.round(
      (scores.reduce((sum, item) => sum + getter(item), 0) /
        (count * maxPoints)) *
        100,
    );

  return [
    { label: "Backup Recency", pct: avg((s) => s.breakdown.backupRecency, 25) },
    { label: "Uptime Health", pct: avg((s) => s.breakdown.uptimePct, 25) },
    { label: "Domain Safety", pct: avg((s) => s.breakdown.domainExpiry, 20) },
    {
      label: "Plugin Scans",
      pct: avg((s) => s.breakdown.pluginScanFreshness, 15),
    },
    { label: "Job Reliability", pct: avg((s) => s.breakdown.jobFailureRate, 15) },
  ];
}

function barToneClass(pct: number): string {
  if (pct >= 80) return "bg-success";
  if (pct >= 50) return "bg-warning";
  return "bg-destructive";
}

export function FleetHealthVisualCard({
  healthScores,
  isLoading,
  isError,
  onRetry,
  reducedMotion,
}: FleetHealthVisualCardProps): React.ReactElement {
  const scores = healthScores ?? [];
  const healthyCount = scores.filter((h) => h.score >= 80).length;
  const warningCount = scores.filter(
    (h) => h.score >= 50 && h.score < 80,
  ).length;
  const criticalCount = scores.filter((h) => h.score < 50).length;
  const hasHealthData = scores.length > 0;
  const avgHealthScore = hasHealthData
    ? Math.round(scores.reduce((sum, item) => sum + item.score, 0) / scores.length)
    : null;

  const healthData = [
    { name: "Healthy", value: healthyCount },
    { name: "Warning", value: warningCount },
    { name: "Critical", value: criticalCount },
  ];
  const nonZeroHealthSlices = healthData.some((d) => d.value > 0);
  const drivers = computeHealthDrivers(scores);
  const lowestEnvs = [...scores].sort((a, b) => a.score - b.score).slice(0, 2);

  return (
    <Card className="flex flex-col justify-between">
      <CardHeader className="pb-3 border-b border-border/50">
        <CardTitle className="flex items-center justify-between text-base">
          <span className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-success" />
            Fleet Health Score
          </span>
          <span className="text-xs font-normal text-muted-foreground tabular-nums">
            {isLoading ? "…" : `${scores.length} scored`}
          </span>
        </CardTitle>
      </CardHeader>

      <CardContent className="pt-4 flex-1 flex flex-col justify-between gap-4">
        {isLoading ? (
          <div className="space-y-4">
            <div className="flex justify-center py-1">
              <Skeleton className="h-[132px] w-[132px] rounded-full" />
            </div>
            <div className="space-y-2">
              <Skeleton className="h-7 w-full rounded-lg" />
              <Skeleton className="h-7 w-full rounded-lg" />
              <Skeleton className="h-7 w-full rounded-lg" />
            </div>
          </div>
        ) : isError ? (
          <ErrorState
            title="Health scores unavailable"
            onRetry={onRetry}
            className="py-6"
          />
        ) : (
          <>
            <div className="flex items-center gap-4">
              <div className="relative h-[126px] w-[126px] shrink-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    {nonZeroHealthSlices && (
                      <Tooltip content={<ChartTooltip />} />
                    )}
                    <Pie
                      data={
                        nonZeroHealthSlices
                          ? healthData
                          : [{ name: "Unscored", value: 1 }]
                      }
                      cx="50%"
                      cy="50%"
                      innerRadius={41}
                      outerRadius={56}
                      paddingAngle={nonZeroHealthSlices ? 3 : 0}
                      dataKey="value"
                      isAnimationActive={!reducedMotion}
                    >
                      {nonZeroHealthSlices ? (
                        healthData.map((slice, index) => (
                          <Cell
                            key={slice.name}
                            fill={HEALTH_COLORS[index % HEALTH_COLORS.length]}
                          />
                        ))
                      ) : (
                        <Cell fill="hsl(var(--muted))" />
                      )}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <span className="text-xl font-bold text-foreground tabular-nums">
                    {avgHealthScore !== null ? avgHealthScore : "—"}
                  </span>
                  <span className="text-[11px] text-muted-foreground font-medium">
                    Avg Score
                  </span>
                </div>
              </div>

              <div className="flex-1 space-y-1.5 text-xs min-w-0">
                <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-muted/40">
                  <span className="flex items-center gap-1.5 truncate">
                    <span className="h-2 w-2 rounded-full bg-success shrink-0" />
                    <span className="truncate">Healthy (80+)</span>
                  </span>
                  <span className="font-semibold text-foreground tabular-nums">
                    {healthyCount}
                  </span>
                </div>
                <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-muted/40">
                  <span className="flex items-center gap-1.5 truncate">
                    <span className="h-2 w-2 rounded-full bg-warning shrink-0" />
                    <span className="truncate">Warning (50–79)</span>
                  </span>
                  <span className="font-semibold text-foreground tabular-nums">
                    {warningCount}
                  </span>
                </div>
                <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-muted/40">
                  <span className="flex items-center gap-1.5 truncate">
                    <span className="h-2 w-2 rounded-full bg-destructive shrink-0" />
                    <span className="truncate">Critical (&lt;50)</span>
                  </span>
                  <span className="font-semibold text-foreground tabular-nums">
                    {criticalCount}
                  </span>
                </div>
              </div>
            </div>

            {/* Health Score Drivers */}
            <div className="space-y-2 pt-3 border-t border-border/50">
              <p className="text-xs font-semibold text-foreground">
                Health Score Drivers
              </p>
              <div className="space-y-1.5">
                {drivers.map((driver) => (
                  <div key={driver.label} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-muted-foreground">
                        {driver.label}
                      </span>
                      <span className="font-medium text-foreground tabular-nums">
                        {driver.pct}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                      <div
                        className={cn(
                          "h-full rounded-full transition-all",
                          barToneClass(driver.pct),
                        )}
                        style={{ width: `${Math.min(100, driver.pct)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {lowestEnvs.length > 0 && (
              <div className="space-y-1.5 pt-2.5 border-t border-border/50">
                <p className="text-[11px] font-medium text-muted-foreground">
                  Lowest scoring environments
                </p>
                {lowestEnvs.map((env) => (
                  <Link
                    key={env.environmentId}
                    to={`/projects/${env.projectId}?env=${env.environmentId}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/25 px-2.5 py-1.5 text-xs hover:border-primary/40 hover:bg-muted/45 transition-colors"
                  >
                    <span className="truncate font-medium text-foreground">
                      {env.projectName}{" "}
                      <span className="text-muted-foreground font-normal capitalize">
                        ({env.envType})
                      </span>
                    </span>
                    <span className="flex items-center gap-1 font-semibold tabular-nums shrink-0 text-foreground">
                      {env.score}/100
                      <ArrowUpRight className="h-3 w-3 text-muted-foreground" />
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
