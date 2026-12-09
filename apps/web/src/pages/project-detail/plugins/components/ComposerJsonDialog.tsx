import React from "react";
import { Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ExecutionLogPanel } from "@/components/ui/execution-log-panel";

interface ComposerJsonDialogProps {
  open: boolean;
  loading: boolean;
  data: Record<string, unknown> | null;
  jobExecutionId: number | null;
  onClose: () => void;
}

export function ComposerJsonDialog({
  open,
  loading,
  data,
  jobExecutionId,
  onClose,
}: ComposerJsonDialogProps): React.ReactElement {
  return (
    <Dialog
      open={open}
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >
      <DialogContent className="sm:max-w-2xl max-h-[80vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>composer.json</DialogTitle>
        </DialogHeader>
        <div className="flex-1 overflow-auto min-h-0 mt-2">
          {loading ? (
            <div className="space-y-4 py-4">
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Reading composer.json…
              </div>
              <ExecutionLogPanel
                jobExecutionId={jobExecutionId}
                isActive={loading}
              />
            </div>
          ) : data ? (
            <pre className="text-xs font-mono bg-muted/40 rounded-lg p-4 overflow-auto whitespace-pre-wrap">
              {JSON.stringify(data, null, 2)}
            </pre>
          ) : (
            <p className="text-sm text-muted-foreground text-center py-8">
              No composer.json data available.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
