import * as React from "react";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type StatusVariant = NonNullable<BadgeProps["variant"]>;

const STATUS_VARIANT_MAP: Record<string, StatusVariant> = {
  // Success states (health & execution only — distinct from environment tier)
  completed: "success",
  success: "success",
  online: "success",
  up: "success",
  healthy: "success",
  ready: "success",
  verified: "success",
  resolved: "success",
  clean: "success",
  in_sync: "success",

  // Environment tiers (explicit visual separation from operational health)
  production: "default",
  prod: "default",
  staging: "outline",
  stage: "outline",
  development: "secondary",
  dev: "secondary",

  // Info / active states
  active: "info",
  running: "info",
  in_progress: "info",
  queued: "info",
  pending: "info",
  info: "info",

  // Warning states
  warning: "warning",
  degraded: "warning",
  expiring: "warning",
  outdated: "warning",
  drifted: "warning",
  partial: "warning",
  paused: "warning",

  // Destructive states
  failed: "destructive",
  error: "destructive",
  offline: "destructive",
  down: "destructive",
  critical: "destructive",
  expired: "destructive",
  vulnerable: "destructive",

  // Neutral / secondary states
  cancelled: "secondary",
  canceled: "secondary",
  archived: "secondary",
  unknown: "secondary",
  bedrock: "secondary",
  inactive: "secondary",
  disabled: "secondary",
};

const DOT_COLOR_MAP: Record<StatusVariant, string> = {
  default: "bg-primary",
  secondary: "bg-muted-foreground/70",
  destructive: "bg-destructive",
  outline: "bg-foreground/70",
  success: "bg-success",
  warning: "bg-warning",
  info: "bg-info",
};

export interface StatusBadgeProps extends Omit<BadgeProps, "variant"> {
  /** Operational status key used to resolve semantic color tokens. */
  status: string;
  /** Optional custom label overriding the formatted status text. */
  label?: React.ReactNode;
  /** Render a status dot inside the badge. */
  showDot?: boolean;
  /** Animate the status dot for live / active / alerting states. */
  pulse?: boolean;
  /** Override the resolved badge variant when needed. */
  variant?: StatusVariant;
}

export function resolveStatusVariant(status: string): StatusVariant {
  const normalized = status.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return STATUS_VARIANT_MAP[normalized] ?? "secondary";
}

export function StatusBadge({
  status,
  label,
  showDot = false,
  pulse = false,
  variant,
  className,
  ...props
}: StatusBadgeProps) {
  const resolvedVariant = variant ?? resolveStatusVariant(status);
  const dotClass = DOT_COLOR_MAP[resolvedVariant];
  const displayLabel = label ?? status.replace(/[_:]/g, " ");

  return (
    <Badge
      variant={resolvedVariant}
      className={cn("capitalize font-medium whitespace-nowrap", className)}
      {...props}
    >
      {(showDot || pulse) && (
        <span className="relative flex h-1.5 w-1.5 shrink-0" aria-hidden="true">
          {pulse && (
            <span
              className={cn(
                "absolute inline-flex h-full w-full animate-ping rounded-full opacity-75",
                dotClass,
              )}
            />
          )}
          <span
            className={cn(
              "relative inline-flex h-1.5 w-1.5 rounded-full",
              dotClass,
            )}
          />
        </span>
      )}
      <span>{displayLabel}</span>
    </Badge>
  );
}
