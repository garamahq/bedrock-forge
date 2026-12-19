import * as React from "react";
import {
  AlertOctagon,
  AlertTriangle,
  Ban,
  CheckCircle2,
  CircleDashed,
  Clock,
  Loader2,
  PauseCircle,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

interface StatusIconConfig {
  icon: LucideIcon;
  defaultLabel: string;
  iconClassName: string;
}

const STATUS_ICON_MAP: Record<string, StatusIconConfig> = {
  completed: {
    icon: CheckCircle2,
    defaultLabel: "Completed",
    iconClassName: "text-success",
  },
  success: {
    icon: CheckCircle2,
    defaultLabel: "Success",
    iconClassName: "text-success",
  },
  up: {
    icon: CheckCircle2,
    defaultLabel: "Up",
    iconClassName: "text-success",
  },
  ok: {
    icon: CheckCircle2,
    defaultLabel: "OK",
    iconClassName: "text-success",
  },
  found: {
    icon: CheckCircle2,
    defaultLabel: "Found",
    iconClassName: "text-success",
  },
  resolved: {
    icon: CheckCircle2,
    defaultLabel: "Resolved",
    iconClassName: "text-success",
  },
  healthy: {
    icon: CheckCircle2,
    defaultLabel: "Healthy",
    iconClassName: "text-success",
  },
  failed: {
    icon: XCircle,
    defaultLabel: "Failed",
    iconClassName: "text-destructive",
  },
  failure: {
    icon: XCircle,
    defaultLabel: "Failed",
    iconClassName: "text-destructive",
  },
  error: {
    icon: XCircle,
    defaultLabel: "Error",
    iconClassName: "text-destructive",
  },
  down: {
    icon: XCircle,
    defaultLabel: "Down",
    iconClassName: "text-destructive",
  },
  missing: {
    icon: XCircle,
    defaultLabel: "Missing",
    iconClassName: "text-destructive",
  },
  expired: {
    icon: XCircle,
    defaultLabel: "Expired",
    iconClassName: "text-destructive",
  },
  dead_letter: {
    icon: AlertOctagon,
    defaultLabel: "Dead Letter",
    iconClassName: "text-destructive",
  },
  warning: {
    icon: AlertTriangle,
    defaultLabel: "Warning",
    iconClassName: "text-warning",
  },
  degraded: {
    icon: AlertTriangle,
    defaultLabel: "Degraded",
    iconClassName: "text-warning",
  },
  expiring: {
    icon: AlertTriangle,
    defaultLabel: "Expiring soon",
    iconClassName: "text-warning",
  },
  active: {
    icon: Loader2,
    defaultLabel: "Running",
    iconClassName: "text-info motion-safe:animate-spin",
  },
  running: {
    icon: Loader2,
    defaultLabel: "Running",
    iconClassName: "text-info motion-safe:animate-spin",
  },
  in_progress: {
    icon: Loader2,
    defaultLabel: "In Progress",
    iconClassName: "text-info motion-safe:animate-spin",
  },
  queued: {
    icon: Clock,
    defaultLabel: "Queued",
    iconClassName: "text-muted-foreground",
  },
  pending: {
    icon: Clock,
    defaultLabel: "Pending",
    iconClassName: "text-muted-foreground",
  },
  waiting: {
    icon: Clock,
    defaultLabel: "Waiting",
    iconClassName: "text-muted-foreground",
  },
  paused: {
    icon: PauseCircle,
    defaultLabel: "Paused",
    iconClassName: "text-muted-foreground",
  },
  disabled: {
    icon: PauseCircle,
    defaultLabel: "Disabled",
    iconClassName: "text-muted-foreground",
  },
  discarded: {
    icon: Ban,
    defaultLabel: "Removed",
    iconClassName: "text-muted-foreground",
  },
  cancelled: {
    icon: Ban,
    defaultLabel: "Cancelled",
    iconClassName: "text-muted-foreground",
  },
  canceled: {
    icon: Ban,
    defaultLabel: "Cancelled",
    iconClassName: "text-muted-foreground",
  },
};

export interface StatusIconProps {
  /** Operational or check status string (e.g. "completed", "failed", "active", "queued", "up", "down"). */
  status: string;
  /** Optional custom accessible label and tooltip heading overriding the default status label. */
  label?: string;
  /** Optional extra detail shown below the heading inside the tooltip and appended to the native title. */
  tooltipDetail?: string;
  /** Size preset for the rendered icon (`sm` = 14px, `md` = 16px). */
  size?: "sm" | "md";
  /** Wrap the icon with a hover Tooltip (set false when rendered inside an existing Tooltip). */
  showTooltip?: boolean;
  /** Additional utility classes for the wrapper element. */
  className?: string;
  /** Additional utility classes for the underlying Lucide icon. */
  iconClassName?: string;
}

function normalizeStatusKey(status: string): string {
  return status.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

/**
 * Resolves the human-readable status label for screen readers and hover tooltips.
 */
export function resolveStatusIconLabel(status: string, label?: string): string {
  if (label) return label;
  const key = normalizeStatusKey(status);
  return STATUS_ICON_MAP[key]?.defaultLabel ?? (key ? key.replace(/_/g, " ") : "Unknown");
}

/**
 * Icon-only semantic status indicator with accessible screen-reader text and hover tooltip.
 */
export function StatusIcon({
  status,
  label,
  tooltipDetail,
  size = "md",
  showTooltip = true,
  className,
  iconClassName,
}: StatusIconProps) {
  const key = normalizeStatusKey(status);
  const config = STATUS_ICON_MAP[key] ?? {
    icon: CircleDashed,
    defaultLabel: resolveStatusIconLabel(status),
    iconClassName: "text-muted-foreground",
  };

  const Icon = config.icon;
  const resolvedLabel = label ?? config.defaultLabel;
  const nativeTitle = tooltipDetail ? `${resolvedLabel}: ${tooltipDetail}` : resolvedLabel;
  const sizeClass = size === "sm" ? "h-3.5 w-3.5" : "h-4 w-4";

  const indicator = (
    <span
      role="img"
      className={cn("inline-flex items-center justify-center shrink-0", className)}
      title={nativeTitle}
      aria-label={nativeTitle}
      data-status={key}
    >
      <Icon
        className={cn(sizeClass, config.iconClassName, iconClassName)}
        aria-hidden="true"
      />
      <span className="sr-only">{resolvedLabel}</span>
    </span>
  );

  if (!showTooltip) {
    return indicator;
  }

  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>{indicator}</TooltipTrigger>
        <TooltipContent side="top" className="max-w-xs space-y-0.5 text-left">
          <p className="font-semibold">{resolvedLabel}</p>
          {tooltipDetail && (
            <p className="text-[11px] font-normal text-muted-foreground line-clamp-3 break-words">
              {tooltipDetail}
            </p>
          )}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
