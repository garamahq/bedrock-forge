import React from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  FolderKanban,
  Globe,
  Server,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { DashboardSummary } from "../types";
import type { DashboardEnvironment } from "./QuickBackupDialog";

interface DashboardKpiStripProps {
  summary: DashboardSummary | undefined;
  environments: DashboardEnvironment[];
  isLoading: boolean;
}

interface KpiCardProps {
  label: string;
  value: number | string | undefined;
  href: string;
  icon: React.ReactNode;
  subtext: string;
  indicator?: "online";
  valueClassName?: string;
  isLoading?: boolean;
  visual?: React.ReactNode;
}

function KpiCard({
  label,
  value,
  href,
  icon,
  subtext,
  indicator,
  valueClassName = "",
  isLoading = false,
  visual,
}: KpiCardProps): React.ReactElement {
  return (
    <Link to={href} className="block h-full">
      <div className="group h-full flex flex-col justify-between rounded-xl border border-border/75 bg-card p-3.5 shadow-2xs transition-[border-color,box-shadow] duration-150 hover:border-primary/40 hover:shadow-sm">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground">{label}</p>
            <div className="flex items-baseline gap-2 mt-1">
              <div
                className={cn(
                  "text-2xl font-bold tracking-tight text-foreground tabular-nums leading-none",
                  valueClassName,
                )}
              >
                {isLoading ? <Skeleton className="h-7 w-12" /> : (value ?? "—")}
              </div>
              {indicator === "online" && (
                <span
                  className="h-2 w-2 rounded-full bg-success shrink-0"
                  aria-hidden="true"
                />
              )}
            </div>
          </div>
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted/70 text-foreground transition-colors group-hover:bg-primary/10 group-hover:text-primary shrink-0">
            {icon}
          </div>
        </div>

        <div className="mt-3 space-y-1.5">
          {visual}
          <p className="text-xs text-muted-foreground truncate font-medium">
            {subtext}
          </p>
        </div>
      </div>
    </Link>
  );
}

export function DashboardKpiStrip({
  summary,
  environments,
  isLoading,
}: DashboardKpiStripProps): React.ReactElement {
  const avgUptime = summary?.monitors.avgUptime ?? null;
  const prodCount = environments.filter((e) => e.type === "production").length;
  const nonProdCount = Math.max(0, environments.length - prodCount);
  const envTotal = environments.length;
  const prodPct = envTotal > 0 ? Math.round((prodCount / envTotal) * 100) : 0;

  const monitorTotal = summary?.monitors.total ?? 0;
  const monitorUp = summary?.monitors.up ?? 0;
  const monitorSubtext = monitorTotal
    ? `${monitorUp}/${monitorTotal} monitors up`
    : "No active monitors configured";

  const uptimeValueColor =
    avgUptime === null
      ? "text-muted-foreground"
      : avgUptime < 99
        ? "text-warning"
        : "text-success";

  const uptimeBarColor =
    avgUptime === null
      ? "bg-muted-foreground/25"
      : avgUptime < 95
        ? "bg-destructive"
        : avgUptime < 99
          ? "bg-warning"
          : "bg-success";

  const expiringSoon = summary?.domains.expiringSoon ?? 0;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
      <KpiCard
        label="Active Projects"
        value={summary?.projects.total}
        isLoading={isLoading}
        href="/projects"
        icon={<FolderKanban className="h-4 w-4 text-primary" />}
        subtext={
          envTotal > 0
            ? `${prodCount} prod · ${nonProdCount} staging/dev`
            : "Production & staging apps"
        }
        visual={
          <div
            className="h-1.5 w-full rounded-full bg-muted overflow-hidden flex"
            aria-hidden="true"
          >
            <div
              className="h-full bg-primary transition-all"
              style={{ width: `${envTotal > 0 ? prodPct : 0}%` }}
            />
            {envTotal > 0 && prodPct < 100 && (
              <div
                className="h-full bg-info/60 transition-all"
                style={{ width: `${100 - prodPct}%` }}
              />
            )}
          </div>
        }
      />

      <KpiCard
        label="Managed Servers"
        value={summary?.servers.total}
        isLoading={isLoading}
        href="/servers"
        icon={<Server className="h-4 w-4 text-foreground" />}
        subtext={
          (summary?.servers.total ?? 0) > 0
            ? `${summary?.clients.total ?? 0} client accounts linked`
            : "No servers registered"
        }
        indicator={(summary?.servers.total ?? 0) > 0 ? "online" : undefined}
        visual={
          <div
            className="h-1.5 w-full rounded-full bg-muted overflow-hidden"
            aria-hidden="true"
          >
            <div
              className={cn(
                "h-full rounded-full transition-all",
                (summary?.servers.total ?? 0) > 0
                  ? "bg-success/80 w-full"
                  : "bg-muted-foreground/20 w-0",
              )}
            />
          </div>
        }
      />

      <KpiCard
        label="Monitor Uptime"
        value={avgUptime !== null ? `${avgUptime}%` : "—"}
        isLoading={isLoading}
        href="/monitors"
        icon={<Activity className="h-4 w-4 text-foreground" />}
        subtext={monitorSubtext}
        valueClassName={uptimeValueColor}
        visual={
          <div
            className="h-1.5 w-full rounded-full bg-muted overflow-hidden"
            aria-hidden="true"
          >
            <div
              className={cn("h-full rounded-full transition-all", uptimeBarColor)}
              style={{
                width: `${avgUptime !== null ? Math.min(100, Math.max(0, avgUptime)) : 0}%`,
              }}
            />
          </div>
        }
      />

      <KpiCard
        label="Domains Expiring"
        value={expiringSoon}
        isLoading={isLoading}
        href="/domains"
        icon={<Globe className="h-4 w-4 text-foreground" />}
        subtext={
          expiringSoon > 0
            ? "Action needed in 30 days"
            : "No renewals needed in 30d"
        }
        valueClassName={expiringSoon > 0 ? "text-warning" : ""}
        visual={
          <div
            className="h-1.5 w-full rounded-full bg-muted overflow-hidden"
            aria-hidden="true"
          >
            <div
              className={cn(
                "h-full rounded-full transition-all",
                expiringSoon > 0 ? "bg-warning w-2/3" : "bg-success/75 w-full",
              )}
            />
          </div>
        }
      />
    </div>
  );
}
