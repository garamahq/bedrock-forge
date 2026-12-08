import { ArrowLeftRight, ArrowRight, Globe, HardDrive, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { Environment } from "../types";

function EnvEndpointCard({
  title,
  hint,
  placeholder,
  value,
  otherValue,
  environments,
  onChange,
  isTarget,
}: {
  title: string;
  hint?: string;
  placeholder: string;
  value: string;
  otherValue: string;
  environments: Environment[];
  onChange: (val: string) => void;
  isTarget?: boolean;
}) {
  const selected = environments.find((e) => e.id.toString() === value) ?? null;
  const isProdTarget =
    isTarget && selected?.type.toLowerCase() === "production";

  return (
    <div
      className={cn(
        "rounded-xl border p-4 space-y-3 bg-card transition-colors",
        isProdTarget
          ? "border-destructive/40 ring-1 ring-destructive/15"
          : "border-border/75",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {title}
          </span>
          {hint && (
            <span className="text-[11px] text-muted-foreground truncate">
              {hint}
            </span>
          )}
        </div>
        {selected && (
          <StatusBadge
            status={isProdTarget ? "critical" : selected.type}
            label={selected.type}
            className="text-[11px] px-2 py-0"
          />
        )}
      </div>

      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="bg-background">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {environments.map((e) => (
            <SelectItem
              key={e.id}
              value={e.id.toString()}
              disabled={e.id.toString() === otherValue}
            >
              <span className="capitalize">{e.type}</span>
              <span className="text-muted-foreground ml-1.5 text-xs">
                ({e.server.name})
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {selected ? (
        <div className="pt-1 space-y-1.5 text-xs border-t border-border/40">
          <div className="flex items-center justify-between gap-2 text-muted-foreground">
            <span className="flex items-center gap-1.5 min-w-0">
              <Server className="h-3.5 w-3.5 shrink-0 opacity-70" />
              <span className="truncate font-medium text-foreground">
                {selected.server.name}
              </span>
            </span>
            {isTarget && (
              <Badge
                variant={selected.google_drive_folder_id ? "success" : "warning"}
                className="text-[10px] px-1.5 py-0 gap-1 shrink-0"
              >
                <HardDrive className="h-2.5 w-2.5" />
                {selected.google_drive_folder_id ? "Drive ready" : "No Drive"}
              </Badge>
            )}
          </div>
          {selected.url && (
            <p className="flex items-center gap-1.5 text-primary truncate font-mono text-[11px]">
              <Globe className="h-3 w-3 shrink-0 opacity-70" />
              <span className="truncate">{selected.url}</span>
            </p>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground/80 italic pt-1 border-t border-dashed border-border/50">
          Choose an environment above to inspect server &amp; URL.
        </p>
      )}
    </div>
  );
}

export function SyncRouteSelector({
  environments,
  sourceId,
  targetId,
  onSourceChange,
  onTargetChange,
  sourceHint,
  targetHint,
  onSwap,
}: {
  environments: Environment[];
  sourceId: string;
  targetId: string;
  onSourceChange: (val: string) => void;
  onTargetChange: (val: string) => void;
  sourceHint?: string;
  targetHint?: string;
  onSwap?: () => void;
}) {
  return (
    <div className="rounded-xl border border-border/75 bg-card/60 p-4 sm:p-5 space-y-3 shadow-2xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-primary text-[11px] font-bold tabular-nums">
            1
          </span>
          <h4 className="text-sm font-semibold">Select Source &amp; Target</h4>
        </div>
        {onSwap && sourceId && targetId && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onSwap}
            className="h-7 px-2 text-xs gap-1 text-muted-foreground hover:text-foreground"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            Swap
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-3 items-center">
        <EnvEndpointCard
          title="Source"
          hint={sourceHint}
          placeholder="Select source…"
          value={sourceId}
          otherValue={targetId}
          environments={environments}
          onChange={onSourceChange}
        />

        <div className="flex justify-center">
          <div className="h-8 w-8 rounded-full border border-border/60 bg-muted/40 flex items-center justify-center text-muted-foreground">
            <ArrowRight className="h-4 w-4 rotate-90 md:rotate-0" />
          </div>
        </div>

        <EnvEndpointCard
          title="Target"
          hint={targetHint}
          placeholder="Select target…"
          value={targetId}
          otherValue={sourceId}
          environments={environments}
          onChange={onTargetChange}
          isTarget
        />
      </div>
    </div>
  );
}
