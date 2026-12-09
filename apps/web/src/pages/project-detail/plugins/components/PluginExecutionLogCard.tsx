import React from "react";
import { RotateCcw, Terminal, X, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ExecutionLogPanel } from "@/components/ui/execution-log-panel";
import { StatusBadge } from "@/components/ui/status-badge";

interface PluginExecutionLogCardProps {
  jobExecutionId: number;
  status: "idle" | "running" | "completed" | "failed" | null;
  error: string | null;
  onClose: () => void;
  onResetAndRefresh: () => void;
}

export function PluginExecutionLogCard({
  jobExecutionId,
  status,
  error,
  onClose,
  onResetAndRefresh,
}: PluginExecutionLogCardProps): React.ReactElement {
  return (
    <Card className="border border-border/80 bg-card/60 backdrop-blur-sm shadow-sm transition-colors duration-300 overflow-hidden">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 py-3 px-4 bg-muted/40 border-b border-border/60">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-primary animate-pulse" />
          <CardTitle className="text-xs font-semibold text-foreground uppercase tracking-wider">
            Execution Progress & Log
          </CardTitle>
        </div>
        <div className="flex items-center gap-2">
          {status === "running" && (
            <StatusBadge
              status="running"
              showDot
              pulse
              className="text-[10px]"
            />
          )}
          {status === "completed" && (
            <StatusBadge
              status="completed"
              label="Success"
              className="text-[10px]"
            />
          )}
          {status === "failed" && (
            <StatusBadge
              status="failed"
              label="Failed"
              className="text-[10px]"
            />
          )}
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-muted-foreground hover:text-foreground"
            aria-label="Close execution log"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-4 max-h-[350px] overflow-y-auto font-mono text-sm">
        {status === "failed" && error && (
          <div className="mb-3 p-3 rounded-lg border border-destructive/30 bg-destructive/10 text-foreground flex items-center justify-between gap-3">
            <div className="flex items-start gap-2">
              <XCircle className="h-4 w-4 text-destructive mt-0.5 flex-shrink-0" />
              <div>
                <p className="font-semibold text-xs text-destructive">
                  Operation Failed
                </p>
                <p className="text-xs mt-0.5 font-mono break-all text-destructive">
                  {error}
                </p>
              </div>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs border-destructive/30 hover:bg-destructive/10 text-destructive flex-shrink-0"
              onClick={onResetAndRefresh}
            >
              <RotateCcw className="h-3 w-3 mr-1" />
              Reset & Refresh
            </Button>
          </div>
        )}
        <ExecutionLogPanel
          jobExecutionId={jobExecutionId}
          isActive={status === "running"}
        />
      </CardContent>
    </Card>
  );
}
