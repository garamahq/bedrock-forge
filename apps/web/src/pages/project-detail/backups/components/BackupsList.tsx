import { useState, Fragment } from "react";
import {
  Trash2,
  RotateCcw,
  Download,
  XCircle,
  ExternalLink,
} from "lucide-react";
import { ActionIconButton } from "@/components/ui/action-icon-button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ExecutionLogPanel,
  ExpandLogButton,
} from "@/components/ui/execution-log-panel";
import { Backup, Environment } from "../types";
import { resolveGdriveFolderUrl } from "@/lib/backup-links";
import { BACKUP_TYPE_LABELS, formatBytes } from "../utils";
import { StatusIcon } from "@/components/ui/status-icon";
import { triggerAuthenticatedBackupDownload } from "@/lib/download";
import { toast } from "@/hooks/use-toast";

export function BackupsList({
  data,
  isLoading,
  selectedEnv,
  onRestoreClick,
  onDeleteClick,
  canDelete,
  cancelBackupMutation,
}: {
  data?: { items: Backup[]; total: number };
  isLoading: boolean;
  selectedEnv?: Environment;
  onRestoreClick: (b: Backup) => void;
  onDeleteClick: (b: Backup) => void;
  canDelete: boolean;
  cancelBackupMutation: { isPending: boolean; mutate: (id: number) => void };
}) {
  const [expandedLogId, setExpandedLogId] = useState<number | null>(null);

  if (isLoading) {
    return (
      <div className="space-y-2">
        {[1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-12 rounded-lg" />
        ))}
      </div>
    );
  }

  return (
    <div className="border border-border/75 rounded-xl overflow-hidden shadow-2xs bg-card">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
        <thead className="border-b border-border/60 bg-muted/45">
          <tr>
            <th className="text-left px-4 py-2.5 text-xs font-semibold text-muted-foreground">
              Type
            </th>
            <th className="text-left px-4 py-2.5 text-xs font-semibold text-muted-foreground">
              Size
            </th>
            <th className="text-left px-4 py-2.5 text-xs font-semibold text-muted-foreground">
              Status
            </th>
            <th className="text-left px-4 py-2.5 text-xs font-semibold text-muted-foreground">
              Created
            </th>
            <th className="w-36" />
          </tr>
        </thead>
        <tbody className="divide-y divide-border/40">
          {data?.items.map((b) => (
            <Fragment key={b.id}>
              <tr className="hover:bg-muted/30 transition-colors">
                <td className="px-4 py-3">
                  <Badge variant="outline" className="text-xs">
                    {BACKUP_TYPE_LABELS[b.type]}
                  </Badge>
                </td>
                <td className="px-4 py-3 text-muted-foreground">
                  {b.size_bytes ? formatBytes(b.size_bytes) : "—"}
                </td>
                <td className="px-4 py-3">
                  <StatusIcon
                    status={b.status}
                    tooltipDetail={
                      b.error_message ?? b.jobExecution?.last_error ?? undefined
                    }
                  />{" "}
                  {b.status === "failed" &&
                    (b.error_message ?? b.jobExecution?.last_error) && (
                      <p
                        className="text-xs text-destructive mt-0.5 max-w-xs truncate"
                        title={
                          b.error_message ??
                          b.jobExecution?.last_error ??
                          undefined
                        }
                      >
                        {b.error_message ?? b.jobExecution?.last_error}
                      </p>
                    )}{" "}
                </td>
                <td className="px-4 py-3 text-muted-foreground text-xs">
                  {new Date(b.created_at).toLocaleString()}
                </td>
                <td className="px-2 py-3">
                  <div className="flex items-center gap-1 justify-end">
                    <ExpandLogButton
                      expanded={expandedLogId === b.jobExecution?.id}
                      onToggle={() =>
                        setExpandedLogId((prev) =>
                          prev === b.jobExecution?.id
                            ? null
                            : (b.jobExecution?.id ?? null),
                        )
                      }
                      disabled={!b.jobExecution?.id}
                    />{" "}
                    {b.status === "running" && b.jobExecution?.id && (
                      <ActionIconButton
                        icon={XCircle}
                        label="Force stop backup"
                        tooltip="Force stop backup"
                        tone="destructive"
                        disabled={cancelBackupMutation.isPending}
                        onClick={() =>
                          cancelBackupMutation.mutate(b.jobExecution!.id)
                        }
                      />
                    )}{" "}
                    {b.status === "completed" && (
                      <ActionIconButton
                        icon={RotateCcw}
                        label="Restore backup"
                        tooltip="Restore"
                        tone="primary"
                        onClick={() => onRestoreClick(b)}
                      />
                    )}
                    {b.status === "completed" && (
                      <>
                        <ActionIconButton
                          icon={Download}
                          label="Download backup"
                          tooltip="Download backup (stream from Drive)"
                          onClick={() => {
                            void triggerAuthenticatedBackupDownload(
                              `/backups/${b.id}/download-ticket`,
                              `/api/backups/${b.id}/download`,
                            ).catch((err) => {
                              toast({
                                title: "Download failed",
                                description:
                                  err instanceof Error
                                    ? err.message
                                    : "Could not start backup download",
                                variant: "destructive",
                              });
                            });
                          }}
                        />
                        {(() => {
                          const driveUrl = resolveGdriveFolderUrl(
                            b.file_path,
                            selectedEnv?.google_drive_folder_id,
                          );
                          if (!driveUrl) return null;
                          return (
                            <ActionIconButton
                              icon={ExternalLink}
                              label="Open in Google Drive"
                              tooltip="Open in Google Drive"
                              tone="primary"
                              onClick={() =>
                                window.open(driveUrl, "_blank", "noopener")
                              }
                            />
                          );
                        })()}
                      </>
                    )}
                    {canDelete &&
                      b.status !== "pending" &&
                      b.status !== "running" &&
                      b.jobExecution?.status !== "queued" &&
                      b.jobExecution?.status !== "active" && (
                      <ActionIconButton
                        icon={Trash2}
                        label="Delete backup"
                        tooltip="Delete"
                        tone="destructive"
                        onClick={() => onDeleteClick(b)}
                      />
                    )}
                  </div>
                </td>
              </tr>
              {expandedLogId === b.jobExecution?.id && (
                <tr key={`log-${b.id}`}>
                  <td colSpan={5} className="px-4 pb-3 bg-muted/30">
                    <ExecutionLogPanel
                      jobExecutionId={b.jobExecution?.id ?? null}
                    />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
      </div>
      {!data?.items.length && (
        <p className="text-center text-muted-foreground py-10 text-sm">
          No backups for this environment yet.
        </p>
      )}
    </div>
  );
}
