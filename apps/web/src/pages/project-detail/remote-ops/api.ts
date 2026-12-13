import { api } from "@/lib/api-client";
import type {
  EnvCompareResponse,
  EnvFileResponse,
  RemoteDownloadResponse,
  RemoteFileReadResponse,
  RemoteFilesListResponse,
  RemoteFileTailResponse,
  ResourceNote,
} from "./types";

export const remoteOpsApi = {
  getEnvFile: (envId: number, revealKey?: string | null): Promise<EnvFileResponse> => {
    const query = revealKey ? `?reveal_key=${encodeURIComponent(revealKey)}` : "";
    return api.get<EnvFileResponse>(`/environments/${envId}/env-file${query}`);
  },

  writeEnvFile: (
    envId: number,
    payload: { content: string; checksum: string; confirmation: string },
  ): Promise<{ success: boolean; path: string; checksum: string; backup_path?: string }> =>
    api.put(`/environments/${envId}/env-file`, payload),

  compareEnvFiles: (
    projectId: number,
    leftEnvId: number,
    rightEnvId: number,
  ): Promise<EnvCompareResponse> =>
    api.get<EnvCompareResponse>(
      `/projects/${projectId}/env-file/compare?left=${leftEnvId}&right=${rightEnvId}`,
    ),

  listFiles: (envId: number, path?: string): Promise<RemoteFilesListResponse> => {
    const query = path ? `?path=${encodeURIComponent(path)}` : "";
    return api.get<RemoteFilesListResponse>(`/environments/${envId}/files${query}`);
  },

  readFile: (envId: number, path: string): Promise<RemoteFileReadResponse> =>
    api.get<RemoteFileReadResponse>(
      `/environments/${envId}/files/read?path=${encodeURIComponent(path)}`,
    ),

  tailFile: (
    envId: number,
    path: string,
    lines: number,
  ): Promise<RemoteFileTailResponse> =>
    api.get<RemoteFileTailResponse>(
      `/environments/${envId}/files/tail?path=${encodeURIComponent(path)}&lines=${lines}`,
    ),

  writeFile: (
    envId: number,
    payload: {
      path: string;
      content: string;
      checksum: string;
      confirmation: string;
    },
  ): Promise<{ success: boolean; path: string; checksum: string; backup_path?: string }> =>
    api.put(`/environments/${envId}/files`, payload),

  downloadFile: (envId: number, path: string): Promise<RemoteDownloadResponse> =>
    api.get<RemoteDownloadResponse>(
      `/environments/${envId}/files/download?path=${encodeURIComponent(path)}`,
    ),

  archiveUploads: (envId: number): Promise<{ success: boolean; archive_path: string }> =>
    api.post(`/environments/${envId}/uploads/archive`, {}),

  touchPath: (
    envId: number,
    payload: { path: string; type: "file" | "directory" },
  ): Promise<{ success: boolean; path: string; type: string }> =>
    api.post(`/environments/${envId}/files/touch`, payload),

  getProjectNotes: (projectId: number): Promise<ResourceNote[]> =>
    api.get<ResourceNote[]>(`/resource-notes/project/${projectId}`),

  createProjectNote: (payload: {
    projectId: number;
    body: string;
    pinned: boolean;
  }): Promise<ResourceNote> =>
    api.post<ResourceNote>("/resource-notes", {
      resource_type: "project",
      resource_id: String(payload.projectId),
      body: payload.body,
      pinned: payload.pinned,
    }),

  updateNote: (
    noteId: number,
    payload: { body?: string; pinned?: boolean },
  ): Promise<ResourceNote> =>
    api.put<ResourceNote>(`/resource-notes/${noteId}`, payload),

  deleteNote: (noteId: number): Promise<void> =>
    api.delete(`/resource-notes/${noteId}`).then(() => undefined),
};
