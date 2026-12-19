import React from "react";
import { Shield, Info } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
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

interface SafetySettingsProps {
  data?: Record<string, string>;
  isLoading: boolean;
  isPending: boolean;
  onUpdate: (key: string, value: string) => void;
}

export function SafetySettings({
  data,
  isLoading,
  isPending,
  onUpdate,
}: SafetySettingsProps) {
  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-3 border-b border-border/50">
        <CardTitle className="text-base flex items-center gap-2">
          <Shield className="h-4 w-4 text-primary" />
          Safety &amp; Safeguards
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-6 space-y-4">
        <div className="flex items-center justify-between gap-6 border rounded-xl p-5 bg-muted/20">
          <div className="space-y-1">
            <div className="flex items-center gap-1.5">
              <Label htmlFor="safety-backup-toggle" className="text-sm font-bold">
                Snapshot before sync
              </Label>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="cursor-help text-muted-foreground hover:text-foreground">
                    <Info className="h-3.5 w-3.5" />
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  Ensures fallback capability by backing up target WordPress databases and files prior to mutations.
                </TooltipContent>
              </Tooltip>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed max-w-md">
              Recommended. Automatically create a full backup of the target
              environment immediately before every sync operation.
            </p>
          </div>
          <Switch
            id="safety-backup-toggle"
            checked={data?.safety_backup_before_sync === "true"}
            onCheckedChange={(checked) =>
              onUpdate("safety_backup_before_sync", String(checked))
            }
            disabled={isLoading || isPending}
          />
        </div>
      </CardContent>
    </Card>
  );
}
