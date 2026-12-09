import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";
import { showEnhancedErrorToast } from "@/lib/error-explanation";
import { backupsApi } from "./api";
import { BackupKind, BackupScheduleForm } from "./types";

export function useBackupsQuery(envId: number | null) {
  return useQuery({
    queryKey: ["backups", envId],
    enabled: !!envId,
    queryFn: () => backupsApi.getBackups(envId!),
    refetchInterval: 15_000,
  });
}

export function useBackupScheduleQuery(envId: number | null) {
  return useQuery({
    queryKey: ["backup-schedule", envId],
    enabled: !!envId,
    queryFn: () => backupsApi.getBackupSchedule(envId!),
    staleTime: 30_000,
  });
}

export function useCreateBackupMutation(envId: number | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (type: BackupKind) =>
      backupsApi.createBackup({ environmentId: envId!, type }),
    onSuccess: () => {
      if (envId) {
        void qc.invalidateQueries({ queryKey: ["backups", envId] });
      }
      void qc.invalidateQueries({ queryKey: ["projects"] });
      toast({ title: "Backup started" });
    },
    onError: (err: unknown) => {
      showEnhancedErrorToast(err, "Backup failed to start");
    },
  });
}

export function useRestoreBackupMutation(envId: number | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { backupId: number; targetEnvironmentId?: number }) =>
      backupsApi.restoreBackup(payload),
    onSuccess: () => {
      if (envId) {
        void qc.invalidateQueries({ queryKey: ["backups", envId] });
      }
      void qc.invalidateQueries({ queryKey: ["projects"] });
      toast({ title: "Restore job queued" });
    },
    onError: (err: unknown) => {
      showEnhancedErrorToast(err, "Restore failed to start");
    },
  });
}

export function useCancelBackupMutation(envId: number | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (execId: number) => backupsApi.cancelBackupExecution(execId),
    onSuccess: (res) => {
      if (envId) {
        qc.invalidateQueries({ queryKey: ["backups", envId] });
      }
      toast({
        title: res?.terminated
          ? "Backup job cancelled"
          : "Cancellation requested — waiting for worker to stop",
      });
    },
    onError: () => {
      toast({ title: "Could not cancel job", variant: "destructive" });
    },
  });
}

export function useDeleteBackupMutation(envId: number | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => backupsApi.deleteBackup(id),
    onSuccess: () => {
      if (envId) {
        qc.invalidateQueries({ queryKey: ["backups", envId] });
      }
      toast({ title: "Backup deleted" });
    },
    onError: () => {
      toast({ title: "Delete failed", variant: "destructive" });
    },
  });
}

export function useUpsertScheduleMutation(envId: number | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: BackupScheduleForm) =>
      backupsApi.upsertBackupSchedule(envId!, payload),
    onSuccess: () => {
      if (envId) {
        qc.invalidateQueries({ queryKey: ["backup-schedule", envId] });
      }
      toast({ title: "Schedule saved" });
    },
    onError: () => {
      toast({ title: "Failed to save schedule", variant: "destructive" });
    },
  });
}

export function useDeleteScheduleMutation(envId: number | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => backupsApi.deleteBackupSchedule(envId!),
    onSuccess: () => {
      if (envId) {
        qc.invalidateQueries({ queryKey: ["backup-schedule", envId] });
      }
      toast({ title: "Schedule removed" });
    },
    onError: () => {
      toast({ title: "Failed to remove schedule", variant: "destructive" });
    },
  });
}
