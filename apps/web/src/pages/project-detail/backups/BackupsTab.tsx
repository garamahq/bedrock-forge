import { useState } from "react";
import {
  AlertCircle,
  ExternalLink,
  HardDrive,
  Loader2,
  Play,
} from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { WS_EVENTS } from "@bedrock-forge/shared";
import { useAuthStore } from "@/store/auth.store";
import { useSubscribeEnvironment, useWebSocketEvent } from "@/lib/websocket";
import { ErrorState } from "@/components/crud";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { BackupScheduleSection } from "./components/BackupScheduleSection";
import { BackupsList } from "./components/BackupsList";
import {
  useBackupsQuery,
  useCancelBackupMutation,
  useCreateBackupMutation,
  useDeleteBackupMutation,
  useRestoreBackupMutation,
} from "./hooks";
import { Backup, BackupKind, Environment } from "./types";

const BACKUP_OPTIONS: Array<{ value: BackupKind; label: string }> = [
  { value: "full", label: "Full (files + DB)" },
  { value: "db_only", label: "Database only" },
  { value: "files_only", label: "Files only" },
  { value: "incremental", label: "Incremental (files + DB)" },
];

export function BackupsTab({
  projectId,
  environments,
}: {
  projectId: number;
  environments: Environment[];
}) {
  const [searchParams] = useSearchParams();
  const isAdmin = useAuthStore(
    (s) => s.user?.roles?.includes("admin") ?? false,
  );

  const requestedEnvId = Number(searchParams.get("env"));
  const selectedEnv =
    environments.find((environment) => environment.id === requestedEnvId) ??
    environments.find((environment) => environment.type === "production") ??
    environments[0];

  const [backupType, setBackupType] = useState<BackupKind>("full");
  const [restoreTarget, setRestoreTarget] = useState<Backup | null>(null);
  const [restoreTargetEnvId, setRestoreTargetEnvId] = useState<number | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<Backup | null>(null);

  const selectedEnvId = selectedEnv?.id ?? null;

  const {
    data: backupsData,
    isLoading: backupsLoading,
    isError: backupsError,
    refetch: refetchBackups,
  } = useBackupsQuery(selectedEnvId);

  const createBackupMutation = useCreateBackupMutation(selectedEnvId);
  const restoreBackupMutation = useRestoreBackupMutation(selectedEnvId);
  const cancelBackupMutation = useCancelBackupMutation(selectedEnvId);
  const deleteBackupMutation = useDeleteBackupMutation(selectedEnvId);

  useSubscribeEnvironment(selectedEnvId);
  useWebSocketEvent(WS_EVENTS.JOB_COMPLETED, () => {
    if (selectedEnvId) {
      void refetchBackups();
    }
  });
  useWebSocketEvent(WS_EVENTS.JOB_FAILED, () => {
    if (selectedEnvId) {
      void refetchBackups();
    }
  });

  if (!selectedEnv) {
    return (
      <div className="rounded-lg border border-dashed p-8 text-center">
        <HardDrive className="mx-auto mb-3 h-9 w-9 text-muted-foreground" />
        <h3 className="font-medium">Add an environment to manage backups</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Backups and schedules are configured per environment.
        </p>
      </div>
    );
  }

  const missingFolderId = !selectedEnv.google_drive_folder_id;
  const backupCenterHref = `/backups?project_id=${projectId}&environment_id=${selectedEnv.id}`;

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-border/70 bg-card p-5 shadow-2xs space-y-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <HardDrive className="mt-0.5 h-5 w-5 text-primary shrink-0" />
            <div>
              <h3 className="font-semibold">Environment Backups</h3>
              <p className="mt-0.5 text-sm text-muted-foreground">
                Create, download, restore, and schedule backups directly for{" "}
                <span className="capitalize font-medium text-foreground">
                  {selectedEnv.type}
                </span>{" "}
                ({selectedEnv.server.name}).
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <Select
              value={backupType}
              onValueChange={(value) => setBackupType(value as BackupKind)}
            >
              <SelectTrigger
                className="h-9 w-48 text-xs"
                aria-label="Backup type"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BACKUP_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Button
              size="sm"
              className="h-9 gap-1.5"
              onClick={() => createBackupMutation.mutate(backupType)}
              disabled={createBackupMutation.isPending || missingFolderId}
            >
              {createBackupMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              {createBackupMutation.isPending ? "Starting…" : "Backup Now"}
            </Button>

            <Button asChild variant="outline" size="sm" className="h-9 gap-1.5">
              <Link to={backupCenterHref}>
                <span>View Fleet Backups</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>
        </div>

        {missingFolderId && (
          <div className="flex items-start gap-2.5 rounded-lg border border-warning/20 bg-warning/10 p-3 text-sm text-warning">
            <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
            <div>
              <p className="font-medium">No Google Drive folder configured</p>
              <p className="text-xs mt-0.5 opacity-90">
                Set a Google Drive Folder ID in the{" "}
                <Link
                  to={`/projects/${projectId}?tab=environments&env=${selectedEnv.id}`}
                  className="underline font-medium"
                >
                  Environments tab
                </Link>{" "}
                before creating a backup.
              </p>
            </div>
          </div>
        )}
      </section>

      {backupsError ? (
        <div className="border rounded-xl bg-card">
          <ErrorState
            title="Failed to load backups"
            onRetry={() => void refetchBackups()}
          />
        </div>
      ) : (
        <BackupsList
          data={backupsData}
          isLoading={backupsLoading}
          selectedEnv={selectedEnv}
          onRestoreClick={(backup) => {
            setRestoreTarget(backup);
            setRestoreTargetEnvId(selectedEnv.id);
          }}
          onDeleteClick={(backup) => setDeleteTarget(backup)}
          canDelete={isAdmin}
          cancelBackupMutation={cancelBackupMutation}
        />
      )}

      <BackupScheduleSection selectedEnvId={selectedEnv.id} />

      <Dialog
        open={!!restoreTarget}
        onOpenChange={(open) => {
          if (!open && !restoreBackupMutation.isPending) {
            setRestoreTarget(null);
            setRestoreTargetEnvId(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Restore Backup</DialogTitle>
            <DialogDescription>
              Restore the {restoreTarget?.type} backup from{" "}
              {restoreTarget
                ? new Date(restoreTarget.created_at).toLocaleString()
                : ""}
              .
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="project-restore-target-env">
                Target Environment
              </Label>
              <Select
                value={restoreTargetEnvId?.toString() ?? ""}
                onValueChange={(value) =>
                  setRestoreTargetEnvId(value ? Number(value) : null)
                }
              >
                <SelectTrigger id="project-restore-target-env" className="w-full">
                  <SelectValue placeholder="Select target environment…" />
                </SelectTrigger>
                <SelectContent>
                  {environments.map((env) => (
                    <SelectItem key={env.id} value={env.id.toString()}>
                      <span className="capitalize">{env.type}</span> (
                      {env.server.name})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {restoreTarget &&
              restoreTargetEnvId &&
              restoreTargetEnvId !== selectedEnv.id && (
                <div className="rounded-lg border border-warning/20 bg-warning/10 p-3.5 text-warning space-y-1">
                  <p className="font-semibold text-sm">
                    Cross-Environment Restore Detected
                  </p>
                  <p className="text-xs opacity-90 leading-relaxed">
                    Restoring into a different environment automatically rewrites
                    URLs, updates DB credentials, and flushes WordPress cache.
                  </p>
                </div>
              )}

            <div className="rounded-lg border border-destructive/20 bg-destructive/10 p-3 text-destructive">
              <p className="font-medium text-sm">
                Warning: Destructive Operation
              </p>
              <p className="text-xs mt-0.5 opacity-90">
                This overwrites the target site's files and database and cannot
                be undone.
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setRestoreTarget(null);
                setRestoreTargetEnvId(null);
              }}
              disabled={restoreBackupMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (restoreTarget && restoreTargetEnvId) {
                  restoreBackupMutation.mutate(
                    {
                      backupId: restoreTarget.id,
                      targetEnvironmentId: restoreTargetEnvId,
                    },
                    {
                      onSuccess: () => {
                        setRestoreTarget(null);
                        setRestoreTargetEnvId(null);
                      },
                    },
                  );
                }
              }}
              disabled={restoreBackupMutation.isPending || !restoreTargetEnvId}
            >
              {restoreBackupMutation.isPending ? "Restoring…" : "Restore Backup"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(open) =>
          !deleteBackupMutation.isPending && !open && setDeleteTarget(null)
        }
        title="Delete Backup"
        description={`Permanently delete this backup from ${deleteTarget ? new Date(deleteTarget.created_at).toLocaleString() : ""}? This cannot be undone.`}
        confirmLabel="Delete"
        confirmVariant="destructive"
        isPending={deleteBackupMutation.isPending}
        onConfirm={() => {
          if (!deleteTarget) return;
          deleteBackupMutation.mutate(deleteTarget.id, {
            onSuccess: () => setDeleteTarget(null),
          });
        }}
      />
    </div>
  );
}

export default BackupsTab;
