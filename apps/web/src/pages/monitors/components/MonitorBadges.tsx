import React from "react";
import { AlertCircle, CheckCircle2, Clock, Globe, Shield, Type } from "lucide-react";
import { isMonitorWorking } from "@bedrock-forge/shared";
import type { Monitor } from "../types";

export function StatusDot({
  status,
  isUp,
}: {
  status: number | null;
  isUp?: boolean | null;
}): React.ReactElement {
  if (status === null && (isUp === null || isUp === undefined)) {
    return <Clock className="h-3.5 w-3.5 text-muted-foreground/60 inline-block shrink-0" />;
  }
  return isMonitorWorking({ last_status: status, last_is_up: isUp }) ? (
    <CheckCircle2 className="h-3.5 w-3.5 text-muted-foreground inline-block shrink-0" />
  ) : (
    <AlertCircle className="h-3.5 w-3.5 text-destructive inline-block shrink-0" />
  );
}

export function SslBadge({
  monitor,
}: {
  monitor: Monitor;
}): React.ReactElement | null {
  if (!monitor.check_ssl) return null;
  const days = monitor.ssl_days_remaining;
  if (days === null) {
    return (
      <span title="SSL check pending">
        <Shield className="h-3 w-3 text-muted-foreground" />
      </span>
    );
  }
  const color =
    days <= 7
      ? "text-destructive"
      : days <= 30
        ? "text-warning"
        : "text-muted-foreground";
  return (
    <span
      title={`SSL: ${days}d remaining${monitor.ssl_issuer ? " · " + monitor.ssl_issuer : ""}`}
      className={`flex items-center gap-0.5 text-xs font-medium tabular-nums ${color}`}
    >
      <Shield className="h-3 w-3" />
      {days}d
    </span>
  );
}

export function DnsBadge({
  monitor,
}: {
  monitor: Monitor;
}): React.ReactElement | null {
  if (!monitor.check_dns) return null;
  if (monitor.dns_resolves === null) {
    return (
      <span title="DNS check pending">
        <Globe className="h-3 w-3 text-muted-foreground" />
      </span>
    );
  }
  return (
    <span title={`DNS: ${monitor.dns_resolves ? "resolves" : "FAILED"}`}>
      <Globe
        className={`h-3 w-3 ${monitor.dns_resolves ? "text-muted-foreground" : "text-destructive"}`}
      />
    </span>
  );
}

export function KeywordBadge({
  monitor,
}: {
  monitor: Monitor;
}): React.ReactElement | null {
  if (!monitor.check_keyword || !monitor.keyword) return null;
  if (monitor.keyword_found === null) {
    return (
      <span title="Keyword check pending">
        <Type className="h-3 w-3 text-muted-foreground" />
      </span>
    );
  }
  return (
    <span
      title={`Keyword "${monitor.keyword}": ${monitor.keyword_found ? "found" : "NOT FOUND"}`}
    >
      <Type
        className={`h-3 w-3 ${monitor.keyword_found ? "text-success" : "text-destructive"}`}
      />
    </span>
  );
}
