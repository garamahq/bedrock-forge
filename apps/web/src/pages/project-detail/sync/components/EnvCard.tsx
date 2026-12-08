import { CheckCircle2, XCircle, Loader2, Clock, Server } from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import { Environment } from "../types";

export function EnvCard({
  env,
  label,
}: {
  env: Environment | null;
  label: string;
}) {
  if (!env) {
    return (
      <div className="flex-1 border border-dashed border-border/80 rounded-xl p-5 text-center text-muted-foreground text-xs bg-muted/20">
        Select {label.toLowerCase()} environment
      </div>
    );
  }
  const isProd = env.type.toLowerCase() === "production";
  return (
    <div
      className={`flex-1 border rounded-xl p-4 space-y-1.5 bg-card shadow-2xs ${
        isProd && label === "Target"
          ? "border-destructive/40 ring-1 ring-destructive/15"
          : "border-border/75"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground font-medium">
          {label}
        </span>
        <StatusBadge
          status={isProd ? "critical" : env.type}
          label={env.type}
          className="text-[11px] px-2 py-0"
        />
      </div>
      <p className="text-xs text-muted-foreground flex items-center gap-1.5">
        <Server className="h-3.5 w-3.5 opacity-70 shrink-0" />
        <span className="truncate font-medium text-foreground">
          {env.server.name}
        </span>
      </p>
      {env.url && (
        <p className="text-xs text-primary truncate font-mono">{env.url}</p>
      )}
    </div>
  );
}

export function StatusIcon({ status }: { status: string }) {
  if (status === "completed")
    return <CheckCircle2 className="h-3.5 w-3.5 text-success" />;
  if (status === "failed")
    return <XCircle className="h-3.5 w-3.5 text-destructive" />;
  if (status === "active")
    return <Loader2 className="h-3.5 w-3.5 text-info animate-spin" />;
  return <Clock className="h-3.5 w-3.5 text-muted-foreground" />;
}
