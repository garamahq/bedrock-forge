import React from "react";
import { AlertCircle, AlertTriangle, Globe, Server, ShieldAlert } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { OverviewData } from "../types";
import { ScoreRing, SummaryBadges } from "../components";
import { SecurityScoreGauge } from "../components/SecurityScoreGauge";
import { SecurityTrendChart } from "../components/SecurityTrendChart";

export function OverviewTab({ data }: { data: OverviewData }) {
  const { totals } = data;
  const topServers = [...data.servers]
    .filter((s) => s.last_scanned_at)
    .sort((a, b) => {
      const aCrit = a.findings_summary.critical + a.findings_summary.high;
      const bCrit = b.findings_summary.critical + b.findings_summary.high;
      return bCrit - aCrit;
    })
    .slice(0, 3);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-1 overflow-hidden border-border/65 shadow-2xs bg-card">
          <CardContent className="p-6 flex flex-col items-center justify-center min-h-[240px]">
            <SecurityScoreGauge score={totals.global_score ?? 0} size={232} />
          </CardContent>
        </Card>

        <div className="lg:col-span-2 grid grid-cols-2 gap-4">
          <Card className="border-border/65 bg-card shadow-2xs hover:border-border transition-colors">
            <CardContent className="p-5 flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  Servers Scanned
                </p>
                <div className="flex items-baseline gap-2 mt-2">
                  <p className="text-3xl font-bold tracking-tight tabular-nums">
                    {totals.servers_scanned}
                  </p>
                  <p className="text-xs text-muted-foreground">Total infra</p>
                </div>
              </div>
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-muted/75 text-foreground shrink-0">
                <Server className="h-4 w-4" aria-hidden="true" />
              </div>
            </CardContent>
          </Card>

          <Card className="border-border/65 bg-card shadow-2xs hover:border-border transition-colors">
            <CardContent className="p-5 flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  Websites Scanned
                </p>
                <div className="flex items-baseline gap-2 mt-2">
                  <p className="text-3xl font-bold tracking-tight tabular-nums">
                    {totals.environments_scanned}
                  </p>
                  <p className="text-xs text-muted-foreground">WP Envs</p>
                </div>
              </div>
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-muted/75 text-foreground shrink-0">
                <Globe className="h-4 w-4" aria-hidden="true" />
              </div>
            </CardContent>
          </Card>

          <Card className="border-border/65 bg-card shadow-2xs hover:border-border transition-colors">
            <CardContent className="p-5 flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  Critical Threats
                </p>
                <p
                  className={`text-3xl font-bold mt-2 tracking-tight tabular-nums ${
                    totals.critical > 0 ? "text-destructive" : "text-foreground"
                  }`}
                >
                  {totals.critical}
                </p>
              </div>
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-destructive/10 text-destructive shrink-0">
                <AlertCircle className="h-4 w-4" aria-hidden="true" />
              </div>
            </CardContent>
          </Card>

          <Card className="border-border/65 bg-card shadow-2xs hover:border-border transition-colors">
            <CardContent className="p-5 flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  High Risk Findings
                </p>
                <p
                  className={`text-3xl font-bold mt-2 tracking-tight tabular-nums ${
                    totals.high > 0 ? "text-warning" : "text-foreground"
                  }`}
                >
                  {totals.high}
                </p>
              </div>
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-warning/10 text-warning shrink-0">
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <SecurityTrendChart data={data.history} />

      {topServers.length > 0 && (
        <Card className="border-border/75 bg-card shadow-2xs">
          <CardHeader className="pb-2 border-b border-border/50">
            <CardTitle className="text-sm font-semibold">
              Servers needing attention
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y divide-border/55">
              {topServers.map((s) => (
                <div key={s.id} className="flex items-center gap-4 px-4 py-3">
                  <ScoreRing score={s.score} />
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-sm">{s.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {s.ip_address}
                    </p>
                  </div>
                  <SummaryBadges summary={s.findings_summary} />
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {data.servers.length === 0 && (
        <div className="text-center py-16 text-muted-foreground rounded-xl border border-border/75 bg-card">
          <ShieldAlert className="h-12 w-12 mx-auto mb-3 opacity-30" />
          <p className="font-medium text-foreground">No scans run yet</p>
          <p className="text-sm mt-1">
            Switch to the Server Security tab and run your first scan.
          </p>
        </div>
      )}
    </div>
  );
}
