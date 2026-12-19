import React from "react";
import { Clock, Info } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

interface RetentionSettingsProps {
  data?: Record<string, string>;
  isLoading: boolean;
  isPending: boolean;
  onUpdate: (key: string, value: string) => void;
}

export function RetentionSettings({
  data,
  isLoading,
  isPending,
  onUpdate,
}: RetentionSettingsProps) {
  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-3 border-b border-border/50">
        <CardTitle className="text-base flex items-center gap-2">
          <Clock className="h-4 w-4 text-primary" />
          Retention &amp; Cleanup
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-6 space-y-6">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-6 border rounded-xl p-5 bg-muted/20">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5">
                <Label className="text-sm font-bold">Monitor Log Retention</Label>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="cursor-help text-muted-foreground hover:text-foreground">
                      <Info className="h-3.5 w-3.5" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    Determines how long status history and logs for monitors are preserved before automated rotation deletes them.
                  </TooltipContent>
                </Tooltip>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed max-w-md">
                How long to keep historical uptime check results, incident logs,
                and status change history.
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <div className="relative">
                <Input
                  type="number"
                  min={1}
                  max={365}
                  defaultValue={data?.monitor_log_retention_days || "30"}
                  onBlur={(e) => {
                    const val = e.target.value.trim();
                    if (val !== data?.monitor_log_retention_days) {
                      onUpdate("monitor_log_retention_days", val);
                    }
                  }}
                  className="w-24 h-9 pr-14 text-right font-mono text-xs tabular-nums"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground pointer-events-none">
                  days
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-6 border rounded-xl p-5 bg-muted/20">
          <div className="space-y-1">
            <div className="flex items-center gap-1.5">
              <Label className="text-sm font-bold">
                Auto-cleanup temporary files
              </Label>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="cursor-help text-muted-foreground hover:text-foreground">
                    <Info className="h-3.5 w-3.5" />
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  Enables cron-based background cleanup of stale database dumps and build assets.
                </TooltipContent>
              </Tooltip>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed max-w-md">
              Automatically delete temporary sync files and intermediate
              database dumps older than 24 hours to save disk space.
            </p>
          </div>
          <Switch
            checked={data?.auto_cleanup_enabled === "true"}
            onCheckedChange={(checked) =>
              onUpdate("auto_cleanup_enabled", String(checked))
            }
            disabled={isLoading || isPending}
          />
        </div>
      </CardContent>
    </Card>
  );
}
