import React from "react";
import { Globe, Shield, Type } from "lucide-react";
import { isMonitorWorking } from "@bedrock-forge/shared";
import { StatusIcon } from "@/components/ui/status-icon";
import type { Monitor } from "../types";

export function StatusDot({
  status,
  isUp,
}: {
  status: number | null;
  isUp?: boolean | null;
}): React.ReactElement {
  if (status === null && (isUp === null || isUp === undefined)) {
    return <StatusIcon status="pending" size="sm" />;
  }
  return isMonitorWorking({ last_status: status, last_is_up: isUp }) ? (
    <StatusIcon status="up" size="sm" />
  ) : (
    <StatusIcon status="down" size="sm" />
  );
}

export function SslBadge({
  monitor,
}: {
  monitor: Pick<Monitor, "check_ssl" | "ssl_days_remaining" | "ssl_issuer">;
}): React.ReactElement | null {
  if (!monitor.check_ssl) return null;
  const days = monitor.ssl_days_remaining;
  if (days === null) {
    return (
      <span
        role="img"
        title="SSL check pending"
        aria-label="SSL check pending"
        className="inline-flex items-center"
      >
        <Shield className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
        <span className="sr-only">SSL pending</span>
      </span>
    );
  }
  const color =
    days <= 7
      ? "text-destructive"
      : days <= 30
        ? "text-warning"
        : "text-success";
  const label = `SSL: ${days}d remaining${monitor.ssl_issuer ? ` · ${monitor.ssl_issuer}` : ""}`;
  return (
    <span
      title={label}
      aria-label={label}
      className={`inline-flex items-center gap-0.5 text-xs font-medium tabular-nums ${color}`}
    >
      <Shield className="h-3.5 w-3.5" aria-hidden="true" />
      {days}d
    </span>
  );
}

export function DnsBadge({
  monitor,
}: {
  monitor: Pick<Monitor, "check_dns" | "dns_resolves">;
}): React.ReactElement | null {
  if (!monitor.check_dns) return null;
  if (monitor.dns_resolves === null) {
    return (
      <span
        role="img"
        title="DNS check pending"
        aria-label="DNS check pending"
        className="inline-flex items-center"
      >
        <Globe className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
        <span className="sr-only">DNS pending</span>
      </span>
    );
  }
  const ok = monitor.dns_resolves;
  const title = ok ? "DNS: resolves" : "DNS: FAILED";
  return (
    <span
      role="img"
      title={title}
      aria-label={title}
      className="inline-flex items-center"
    >
      <Globe
        className={`h-3.5 w-3.5 ${ok ? "text-success" : "text-destructive"}`}
        aria-hidden="true"
      />
      <span className="sr-only">{ok ? "DNS OK" : "DNS failed"}</span>
    </span>
  );
}

export function KeywordBadge({
  monitor,
}: {
  monitor: Pick<Monitor, "check_keyword" | "keyword" | "keyword_found">;
}): React.ReactElement | null {
  if (!monitor.check_keyword || !monitor.keyword) return null;
  if (monitor.keyword_found === null) {
    return (
      <span
        role="img"
        title={`Keyword "${monitor.keyword}": pending`}
        aria-label={`Keyword "${monitor.keyword}": pending`}
        className="inline-flex items-center"
      >
        <Type className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
        <span className="sr-only">Keyword pending</span>
      </span>
    );
  }
  const found = monitor.keyword_found;
  const title = `Keyword "${monitor.keyword}": ${found ? "found" : "NOT FOUND"}`;
  return (
    <span
      role="img"
      title={title}
      aria-label={title}
      className="inline-flex items-center"
    >
      <Type
        className={`h-3.5 w-3.5 ${found ? "text-success" : "text-destructive"}`}
        aria-hidden="true"
      />
      <span className="sr-only">{found ? "Keyword found" : "Keyword missing"}</span>
    </span>
  );
}
