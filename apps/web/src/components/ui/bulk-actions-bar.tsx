import React from "react";
import { Button } from "@/components/ui/button";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

interface BulkAction {
  label: string;
  onClick: () => void;
  icon?: React.ComponentType<{ className?: string }>;
  variant?:
    | "default"
    | "outline"
    | "destructive"
    | "secondary"
    | "ghost"
    | "link";
}

interface BulkActionsBarProps {
  selectedCount: number;
  onClear: () => void;
  actions: BulkAction[];
  className?: string;
}

export function BulkActionsBar({
  selectedCount,
  onClear,
  actions,
  className,
}: BulkActionsBarProps) {
  if (selectedCount === 0) return null;

  return (
    <div
      className={cn(
        "fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex flex-wrap items-center gap-3 px-4 py-2.5 rounded-2xl bg-card/95 backdrop-blur-md border border-border/80 shadow-2xl shadow-black/20 dark:shadow-black/50 animate-in fade-in-0 slide-in-from-bottom-4 duration-200 max-w-[calc(100vw-2rem)]",
        className,
      )}
    >
      <div className="flex items-center gap-2 border-r border-border/70 pr-3">
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 rounded-full"
          aria-label="Clear selection"
          onClick={onClear}
        >
          <X className="h-4 w-4" />
        </Button>
        <span className="text-sm font-medium tabular-nums">
          {selectedCount} item{selectedCount !== 1 ? "s" : ""} selected in this view
        </span>
      </div>

      <div className="flex items-center gap-2">
        {actions.map((action, i) => (
          <Button
            key={i}
            variant={action.variant ?? "secondary"}
            size="sm"
            className="h-8 gap-1.5"
            onClick={action.onClick}
          >
            {action.icon && <action.icon className="h-3.5 w-3.5" />}
            {action.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
