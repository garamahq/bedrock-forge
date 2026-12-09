import { api } from "@/lib/api-client";
import {
  MONITOR_PAGE_LIMIT,
  type MonitorEnvironmentOption,
  type MonitorForm,
  type PaginatedMonitors,
} from "./types";

export const monitorsApi = {
  getMonitors: (page: number, search: string): Promise<PaginatedMonitors> => {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(MONITOR_PAGE_LIMIT),
    });
    if (search) params.set("search", search);
    return api.get<PaginatedMonitors>(`/monitors?${params.toString()}`);
  },

  getEnvironments: (): Promise<MonitorEnvironmentOption[]> =>
    api.get<MonitorEnvironmentOption[]>("/environments"),

  createMonitor: (data: MonitorForm): Promise<unknown> =>
    api.post("/monitors", data),

  toggleMonitor: (id: number, enabled: boolean): Promise<unknown> =>
    enabled
      ? api.put(`/monitors/${id}/deactivate`, {})
      : api.put(`/monitors/${id}/activate`, {}),

  deleteMonitor: (id: number): Promise<unknown> =>
    api.delete(`/monitors/${id}`),

  editMonitor: (
    id: number,
    data: Partial<MonitorForm>,
  ): Promise<unknown> => api.put(`/monitors/${id}`, data),

  triggerMonitor: (id: number): Promise<unknown> =>
    api.post(`/monitors/${id}/trigger`, {}),

  activateMonitor: (id: number): Promise<unknown> =>
    api.put(`/monitors/${id}/activate`, {}),

  deactivateMonitor: (id: number): Promise<unknown> =>
    api.put(`/monitors/${id}/deactivate`, {}),
};
