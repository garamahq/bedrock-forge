import * as React from "react";
import { Link } from "react-router-dom";
import type { LucideIcon } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export type ActionTone =
  | "neutral"
  | "primary"
  | "success"
  | "warning"
  | "destructive";

const GHOST_TONE_CLASSES: Record<ActionTone, string> = {
  neutral: "text-muted-foreground hover:text-foreground hover:bg-accent/80",
  primary: "text-muted-foreground hover:text-primary hover:bg-primary/10",
  success: "text-success hover:text-success hover:bg-success/10",
  warning: "text-warning hover:text-warning hover:bg-warning/10",
  destructive:
    "text-destructive/80 hover:text-destructive hover:bg-destructive/10",
};

const OUTLINE_TONE_CLASSES: Record<ActionTone, string> = {
  neutral:
    "border-border/80 bg-card text-muted-foreground hover:text-foreground hover:border-border hover:bg-accent/70 shadow-2xs",
  primary:
    "border-primary/25 bg-card text-primary hover:bg-primary/10 hover:border-primary/45 shadow-2xs",
  success:
    "border-success/30 bg-success/5 text-success hover:bg-success/15 hover:border-success/50 shadow-2xs",
  warning:
    "border-warning/30 bg-warning/5 text-warning hover:bg-warning/15 hover:border-warning/50 shadow-2xs",
  destructive:
    "border-destructive/25 bg-card text-destructive hover:bg-destructive/10 hover:border-destructive/45 shadow-2xs",
};

export interface ActionIconButtonProps
  extends Omit<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    "children" | "aria-label"
  > {
  /** Lucide icon component to render. */
  icon: LucideIcon;
  /** Accessible button label and default tooltip text. */
  label: string;
  /** Optional custom tooltip text overriding `label`. */
  tooltip?: string;
  /** Visual semantic tone for hover/accent styling. */
  tone?: ActionTone;
  /** Visual button chrome (`ghost` for table/card rows, `outline` for page/section headers). */
  variant?: Extract<ButtonProps["variant"], "ghost" | "outline" | "secondary">;
  /** Compact button size preset. */
  size?: "xs" | "sm" | "md";
  /** Spin the icon and disable clicks while an action is running. */
  loading?: boolean;
  /** Render as an internal React Router `<Link>` instead of a `<button>`. */
  to?: string;
  /** Render as an external `<a target="_blank">` link instead of a `<button>`. */
  href?: string;
  /** Call `e.stopPropagation()` before invoking `onClick` (useful inside clickable cards/rows). */
  stopPropagation?: boolean;
  /** Override classes passed directly to the icon SVG. */
  iconClassName?: string;
}

/**
 * Clean, single-click icon action button with consistent semantic hover colors,
 * accessible labeling, and an integrated hover Tooltip.
 */
export const ActionIconButton = React.forwardRef<
  HTMLButtonElement,
  ActionIconButtonProps
>(function ActionIconButton(
  {
    icon: Icon,
    label,
    tooltip,
    tone = "neutral",
    variant = "ghost",
    size = "sm",
    loading = false,
    disabled = false,
    to,
    href,
    stopPropagation = false,
    className,
    iconClassName,
    onClick,
    type = "button",
    ...rest
  },
  ref,
) {
  const tipText = tooltip ?? label;
  const isDisabled = disabled || loading;
  const sizeClass =
    size === "xs" ? "h-7 w-7" : size === "md" ? "h-9 w-9" : "h-8 w-8";
  const resolvedIconSize = size === "md" ? "h-4 w-4" : "h-3.5 w-3.5";
  const toneClass =
    variant === "outline"
      ? OUTLINE_TONE_CLASSES[tone]
      : GHOST_TONE_CLASSES[tone];

  const mergedClassName = cn(
    "rounded-lg shrink-0 transition-colors",
    sizeClass,
    toneClass,
    className,
  );

  const iconEl = (
    <Icon
      className={cn(
        resolvedIconSize,
        loading && "motion-safe:animate-spin",
        iconClassName,
      )}
      aria-hidden="true"
    />
  );

  const handleClick: React.MouseEventHandler<HTMLButtonElement> = (event) => {
    if (stopPropagation) {
      event.stopPropagation();
    }
    onClick?.(event);
  };

  let trigger: React.ReactElement;

  if (to) {
    trigger = (
      <Button
        ref={ref}
        asChild
        variant={variant}
        size="icon"
        className={mergedClassName}
      >
        <Link
          to={to}
          aria-label={label}
          title={tipText}
          onClick={(e) => {
            if (stopPropagation) e.stopPropagation();
            onClick?.(e as unknown as React.MouseEvent<HTMLButtonElement>);
          }}
        >
          {iconEl}
        </Link>
      </Button>
    );
  } else if (href) {
    trigger = (
      <Button
        ref={ref}
        asChild
        variant={variant}
        size="icon"
        className={mergedClassName}
      >
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={label}
          title={tipText}
          onClick={(e) => {
            if (stopPropagation) e.stopPropagation();
            onClick?.(e as unknown as React.MouseEvent<HTMLButtonElement>);
          }}
        >
          {iconEl}
        </a>
      </Button>
    );
  } else {
    trigger = (
      <Button
        ref={ref}
        type={type}
        variant={variant}
        size="icon"
        disabled={isDisabled}
        aria-label={label}
        title={tipText}
        className={mergedClassName}
        onClick={handleClick}
        {...rest}
      >
        {iconEl}
      </Button>
    );
  }

  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>{trigger}</TooltipTrigger>
        <TooltipContent side="top" className="text-xs font-medium">
          {tipText}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
});
