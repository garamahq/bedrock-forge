import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";

interface PageHeaderProps {
  title: string;
  onCreate?: () => void;
  createLabel?: string;
  children?: React.ReactNode;
}

export function PageHeader({
  title,
  onCreate,
  createLabel,
  children,
}: PageHeaderProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 pb-1">
      <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight bg-gradient-to-r from-foreground via-foreground/90 to-foreground/75 bg-clip-text text-transparent">
        {title}
      </h1>
      <div className="flex items-center gap-2.5">
        {children}
        {onCreate && (
          <Button onClick={onCreate} size="sm" className="shadow-xs font-semibold">
            <Plus className="h-4 w-4 mr-1.5" />
            {createLabel ?? `New ${title.replace(/s$/, "")}`}
          </Button>
        )}
      </div>
    </div>
  );
}
