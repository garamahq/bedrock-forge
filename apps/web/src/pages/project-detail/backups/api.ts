import { api } from "@/lib/api-client";
import { Backup, BackupKind, BackupSchedule, BackupScheduleForm } from "./types";

export const backupsApi = {
  getBackups: async (
    envId: number,
  ): Promise<{ items: Backup[]; total: number }> => {
    return api.get<{ items: Backup[]; total: number }>(
      `/backups/environment/${envId}?page=1&limit=20`,
    );
  },

  createBackup: async (payload: {
    environmentId: number;
    type: BackupKind;
  }): Promise<{ jobExecutionId: number; bullJobId: string }> => {
    return api.post<{ jobExecutionId: number; bullJobId: string }>(
      "/backups/create",
      payload,
    );
  },

  restoreBackup: async (payload: {
    backupId: number;
    targetEnvironmentId?: number;
  }): Promise<{ jobExecutionId: number; bullJobId: string }> => {
    return api.post<{ jobExecutionId: number; bullJobId: string }>(
      "/backups/restore",
      payload,
    );
  },

  cancelBackupExecution: async (
    execId: number,
  ): Promise<{ cancelled: boolean; terminated?: boolean; status?: string }> => {
    return api.post<{
      cancelled: boolean;
      terminated?: boolean;
      status?: string;
    }>(`/backups/execution/${execId}/cancel`, {});
  },

  deleteBackup: async (id: number): Promise<unknown> => {
    return api.delete(`/backups/${id}`);
  },

  getBackupSchedule: async (envId: number): Promise<BackupSchedule | null> => {
    return api.get<BackupSchedule | null>(
      `/environments/${envId}/backup-schedule`,
    );
  },

  upsertBackupSchedule: async (
    envId: number,
    payload: BackupScheduleForm,
  ): Promise<unknown> => {
    return api.put(`/environments/${envId}/backup-schedule`, payload);
  },

  deleteBackupSchedule: async (envId: number): Promise<unknown> => {
    return api.delete(`/environments/${envId}/backup-schedule`);
  },
};
