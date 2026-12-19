import React from "react";
import { RefreshCw, Download, ExternalLink } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { ActionIconButton } from "@/components/ui/action-icon-button";
import { Button } from "@/components/ui/button";
import { StatusIcon } from "@/components/ui/status-icon";
import { useSystemBackups, useSystemBackupFolder } from "../hooks";
import { SystemBackupItem } from "../types";
import { triggerAuthenticatedBackupDownload } from "@/lib/download";
import { toast } from "@/hooks/use-toast";

import { useState } from "react";
import { ErrorState, Pagination } from "@/components/crud";
import { resolveGdriveFolderUrl } from "@/lib/backup-links";

export function BackupHistoryList() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const limit = 20;
  const {
    data: systemBackups,
    isLoading: backupsLoading,
    isError: backupsError,
    error: backupsErrorObj,
    refetch: refetchBackups,
  } = useSystemBackups(page, limit);
  const { data: systemBackupFolder } = useSystemBackupFolder();

  function formatBytes(bytes: string | null): string {
    if (!bytes) return "—";
    const n = Number(bytes);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  const STATUS_LABELS: Record<SystemBackupItem["status"], string> = {
    completed: "Completed",
    failed: "Failed",
    running: "Running",
    pending: "Pending",
  };

  return (
    <div className="border rounded-lg bg-card">
      <div className="flex items-center justify-between px-4 py-3 border-b">
        <h3 className="font-medium text-sm">Backup History</h3>
        <Button
          variant="ghost"
          size="sm"
          className="h-7"
          onClick={() => qc.invalidateQueries({ queryKey: ["system-backups"] })}
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </Button>
      </div>

      {backupsLoading && (
        <p className="px-4 py-3 text-sm text-muted-foreground">Loading…</p>
      )}

      {!backupsLoading && backupsError && (
        <ErrorState
          title="Could not load system backups"
          description={
            backupsErrorObj instanceof Error
              ? backupsErrorObj.message
              : "Failed to fetch system backup history."
          }
          onRetry={() => refetchBackups()}
        />
      )}

      {!backupsLoading && !backupsError && systemBackups && !systemBackups.items.length && (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          No backups yet. Click &quot;Backup Now&quot; to create your first
          system backup.
        </p>
      )}

      {(systemBackups?.items ?? []).map((b) => (
        <div
          key={b.id}
          className="flex items-start justify-between px-4 py-3 gap-4 border-b last:border-0"
        >
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2">
              <StatusIcon
                status={b.status}
                label={STATUS_LABELS[b.status]}
                size="sm"
                tooltipDetail={b.error_message ?? undefined}
              />
              <span className="text-xs text-muted-foreground">
                {new Date(b.created_at).toLocaleString()}
              </span>
            </div>
            {b.file_path && (
              <p className="text-xs text-muted-foreground font-mono truncate max-w-xs">
                {b.file_path.split("/").pop()}
              </p>
            )}
            {b.error_message && (
              <p className="text-xs text-destructive truncate max-w-sm">
                {b.error_message}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {b.status === "completed" && (
              <>
                <ActionIconButton
                  icon={Download}
                  label="Download backup"
                  tooltip="Download backup (stream from Drive)"
                  onClick={() => {
                    void triggerAuthenticatedBackupDownload(
                      `/system-backups/${b.id}/download-ticket`,
                      `/api/system-backups/${b.id}/download`,
                    ).catch((err) => {
                      toast({
                        title: "Download failed",
                        description:
                          err instanceof Error
                            ? err.message
                            : "Could not start system backup download",
                        variant: "destructive",
                      });
                    });
                  }}
                />
                {(() => {
                  const driveUrl = resolveGdriveFolderUrl(
                    b.file_path,
                    systemBackupFolder?.folder_id,
                  );
                  if (!driveUrl) return null;
                  return (
                    <ActionIconButton
                      icon={ExternalLink}
                      label="Open Google Drive folder"
                      tooltip="Open Google Drive folder"
                      tone="primary"
                      onClick={() => window.open(driveUrl, "_blank", "noopener")}
                    />
                  );
                })()}
              </>
            )}
            <div className="text-xs text-muted-foreground tabular-nums text-right">
              {formatBytes(b.size_bytes)}
            </div>
          </div>
        </div>
      ))}
      {!backupsLoading &&
        !backupsError &&
        systemBackups &&
        Math.ceil(systemBackups.total / limit) > 1 && (
          <div className="px-4 py-3 border-t">
            <Pagination
              page={page}
              totalPages={Math.max(1, Math.ceil(systemBackups.total / limit))}
              onPageChange={setPage}
            />
          </div>
        )}
    </div>
  );
}
