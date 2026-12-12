import { Link } from "react-router-dom";
import { BrandMark } from "@/components/BrandMark";
import { Button } from "@/components/ui/button";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";

export function NotFoundPage() {
  useDocumentTitle("Page Not Found");
  return (
    <div className="flex flex-col items-center justify-center min-h-[calc(100dvh-8.5rem)] rounded-2xl border border-border/50 bg-background/60 bf-surface-grid gap-6 text-center px-4 py-12">
      <div className="rounded-2xl border border-border/80 bg-card p-8 shadow-sm max-w-md space-y-3">
        <BrandMark size="md" className="mx-auto mb-2" />
        <p className="text-xs font-mono font-semibold text-primary tracking-wider">
          HTTP 404
        </p>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          Page not found
        </h1>
        <p className="text-sm text-muted-foreground leading-relaxed">
          The route you requested does not exist or may have moved. Return to the
          dashboard to continue managing your environments.
        </p>
        <div className="pt-2">
          <Button asChild>
            <Link to="/dashboard">Return to Dashboard</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
