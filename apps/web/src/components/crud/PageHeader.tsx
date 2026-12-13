import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  title: string;
  description?: string;
  badge?: React.ReactNode;
  icon?: React.ReactNode;
  onCreate?: () => void;
  createLabel?: string;
  children?: React.ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  description,
  badge,
  icon,
  onCreate,
  createLabel,
  children,
  className,
}: PageHeaderProps) {
  return (
    <div
      className={cn(
        "flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-1",
        className,
      )}
    >
      <div className="space-y-1 min-w-0">
        <div className="flex items-center gap-2.5 flex-wrap">
          {icon && (
            <span
              aria-hidden="true"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-primary/20 bg-primary/10 text-primary shrink-0"
            >
              {icon}
            </span>
          )}
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
            {title}
          </h1>
          {badge}
        </div>
        {description && (
          <p className="text-xs sm:text-sm text-muted-foreground max-w-2xl leading-relaxed">
            {description}
          </p>
        )}
      </div>
      {(children || onCreate) && (
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {children}
          {onCreate && (
            <Button
              onClick={onCreate}
              size="sm"
              className="h-9 px-3.5 shadow-xs font-medium"
            >
              <Plus className="h-4 w-4 mr-1.5" />
              {createLabel ?? `New ${title.replace(/s$/, "")}`}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
