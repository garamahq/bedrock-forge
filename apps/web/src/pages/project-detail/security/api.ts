import { api } from "@/lib/api-client";
import type { FindingEntry } from "../../security/components";
import { SCAN_TYPES_BY_KIND } from "../../security/constants";
import type {
  EnvironmentSummary,
  HardeningJobLogResponse,
  SecureGuardPreset,
  SecuritySchedule,
} from "./types";

export const projectSecurityApi = {
  getOverview: (): Promise<{ environments: EnvironmentSummary[] }> =>
    api.get<{ environments: EnvironmentSummary[] }>("/security/overview"),

  getFindings: (
    envId: number,
  ): Promise<{
    data: FindingEntry[];
    total: number;
    page: number;
    totalPages: number;
  }> => api.get(`/security/findings?environment_id=${envId}&limit=50`),

  getSchedule: async (envId: number): Promise<SecuritySchedule | null> => {
    try {
      return await api.get<SecuritySchedule>(
        `/security/schedules/environments/${envId}`,
      );
    } catch {
      return null;
    }
  },

  triggerScan: (envId: number): Promise<unknown> =>
    api.post(`/security/environments/${envId}/scan`, {
      types: SCAN_TYPES_BY_KIND.environment,
    }),

  triggerHarden: (
    envId: number,
    actions: string[],
  ): Promise<{ jobExecutionId: number }> =>
    api.post<{ jobExecutionId: number }>(
      `/security/environments/${envId}/harden`,
      { actions },
    ),

  getHardeningJobLog: (execId: number): Promise<HardeningJobLogResponse> =>
    api.get<HardeningJobLogResponse>(`/job-executions/${execId}/log`),

  upsertSchedule: (envId: number, payload: SecuritySchedule): Promise<unknown> =>
    api.put(`/security/schedules/environments/${envId}`, payload),

  deleteSchedule: (envId: number): Promise<unknown> =>
    api.delete(`/security/schedules/environments/${envId}`),

  installSecureGuard: (
    projectId: number,
    envId: number,
    preset: SecureGuardPreset,
  ): Promise<{ jobId: string }> =>
    api.post<{ jobId: string }>(
      `/projects/${projectId}/environments/${envId}/secure-guard/install`,
      { preset, deployWatchdog: true },
    ),

  deployWatchdog: (
    projectId: number,
    envId: number,
  ): Promise<{ jobId: string }> =>
    api.post<{ jobId: string }>(
      `/projects/${projectId}/environments/${envId}/secure-guard/watchdog`,
      {},
    ),
};
