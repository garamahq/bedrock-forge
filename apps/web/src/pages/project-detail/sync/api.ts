import { api } from "@/lib/api-client";
import type {
  PreflightOperation,
  PreflightReport,
  UpdatesCompareResponse,
  UpdatesSyncMode,
} from "@bedrock-forge/shared";
import { SyncHistoryPage, Scope } from "./types";

export const syncApi = {
  runPreflight: async (payload: {
    operation: PreflightOperation;
    sourceEnvironmentId?: number;
    targetEnvironmentId: number;
    scope?: Scope;
    updatesMode?: UpdatesSyncMode;
    includeCore?: boolean;
    skipSafetyBackup?: boolean;
  }): Promise<PreflightReport> => {
    return api.post<PreflightReport>("/sync/preflight", payload);
  },

  compareUpdates: async (payload: {
    sourceEnvironmentId: number;
    targetEnvironmentId: number;
  }): Promise<UpdatesCompareResponse> => {
    return api.post<UpdatesCompareResponse>("/sync/updates/compare", payload);
  },

  pushUpdates: async (payload: {
    sourceEnvironmentId: number;
    targetEnvironmentId: number;
    mode: UpdatesSyncMode;
    includeCore: boolean;
    pluginSlugs: string[];
    themeSlugs: string[];
    skipSafetyBackup: boolean;
  }): Promise<{ jobId: string; jobExecutionId: number }> => {
    return api.post<{ jobId: string; jobExecutionId: number }>(
      "/sync/updates/push",
      payload,
    );
  },

  cloneEnvironment: async (payload: {
    sourceEnvironmentId: number;
    targetEnvironmentId: number;
    skipSafetyBackup: boolean;
  }): Promise<{ jobId: string; jobExecutionId: number }> => {
    return api.post<{ jobId: string; jobExecutionId: number }>(
      "/sync/clone",
      payload,
    );
  },

  cancelSyncExecution: async (
    execId: number,
  ): Promise<{ cancelled: boolean }> => {
    return api.post<{ cancelled: boolean }>(
      `/sync/execution/${execId}/cancel`,
      {},
    );
  },

  pushEnvironment: async (payload: {
    sourceEnvironmentId: number;
    targetEnvironmentId: number;
    scope: Scope;
    skipSafetyBackup: boolean;
  }): Promise<{ jobId: string; jobExecutionId: number }> => {
    return api.post<{ jobId: string; jobExecutionId: number }>(
      "/sync/push",
      payload,
    );
  },

  getSyncHistory: async (
    envIds: string,
    page: number,
  ): Promise<SyncHistoryPage> => {
    return api.get<SyncHistoryPage>(
      `/job-executions?queue_name=sync&environment_ids=${envIds}&page=${page}&limit=10`,
    );
  },
};
