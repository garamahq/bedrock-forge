import { api } from "@/lib/api-client";
import type {
  MetricPoint,
  PanelCredentials,
  ServerDetail,
  SshHealth,
  SystemStats,
} from "./types";

export const serverDetailApi = {
  getServer: (id: string): Promise<ServerDetail> =>
    api.get<ServerDetail>(`/servers/${id}?include=environments`),

  getSshHealth: (serverId: number): Promise<SshHealth> =>
    api.get<SshHealth>(`/servers/${serverId}/ssh-health`),

  getStats: (serverId: number): Promise<SystemStats> =>
    api.get<SystemStats>(`/servers/${serverId}/stats`),

  getMetrics: (
    serverId: number,
    range: "1h" | "24h" | "7d",
  ): Promise<MetricPoint[]> =>
    api.get<MetricPoint[]>(`/servers/${serverId}/metrics?range=${range}`),

  testConnection: (
    id: string,
  ): Promise<{
    success: boolean;
    message: string;
    cyberpanelVersion?: string;
  }> => api.post(`/servers/${id}/test-connection`, {}),

  testPing: (
    serverId: number,
  ): Promise<{ latencyMs: number; success: boolean; message: string }> =>
    api.post(`/servers/${serverId}/test-ping`, {}),

  getPanelCredentials: (id: string): Promise<PanelCredentials> =>
    api.get<PanelCredentials>(`/servers/${id}/cyberpanel/credentials`),
};
