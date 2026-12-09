import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";
import { remoteOpsApi } from "./api";

function getErrorDescription(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

export function useEnvFileQuery(
  envId: number | null,
  revealKey: string | null,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["env-file", envId, revealKey ?? "masked"],
    queryFn: () => remoteOpsApi.getEnvFile(envId!, revealKey),
    enabled: enabled && envId !== null,
  });
}

export function useEnvCompareQuery(
  projectId: number,
  leftEnvId: number | null,
  rightEnvId: number | null,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["env-compare", projectId, leftEnvId, rightEnvId],
    queryFn: () => remoteOpsApi.compareEnvFiles(projectId, leftEnvId!, rightEnvId!),
    enabled:
      enabled &&
      leftEnvId !== null &&
      rightEnvId !== null &&
      leftEnvId !== rightEnvId,
  });
}

export function useWriteEnvFileMutation(
  envId: number | null,
  onSuccess?: () => void,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      content: string;
      checksum: string;
      confirmation: string;
    }) => {
      if (envId === null) throw new Error("Select an environment first");
      return remoteOpsApi.writeEnvFile(envId, payload);
    },
    onSuccess: (res) => {
      toast({
        title: ".env updated",
        description: res.backup_path
          ? `Backup saved to ${res.backup_path}`
          : "Environment file saved.",
      });
      void qc.invalidateQueries({ queryKey: ["env-file", envId] });
      onSuccess?.();
    },
    onError: (err: unknown) => {
      toast({
        title: "Failed to save .env",
        description: getErrorDescription(err, "Could not update .env file."),
        variant: "destructive",
      });
    },
  });
}

export function useRemoteFilesQuery(
  envId: number | null,
  path?: string,
  enabled = true,
) {
  return useQuery({
    queryKey: ["remote-files", envId, path ?? ""],
    queryFn: () => remoteOpsApi.listFiles(envId!, path),
    enabled: enabled && envId !== null,
  });
}

export function useRemoteFileReadQuery(
  envId: number | null,
  openFilePath: string | null,
) {
  return useQuery({
    queryKey: ["remote-file-read", envId, openFilePath],
    queryFn: () => remoteOpsApi.readFile(envId!, openFilePath!),
    enabled: envId !== null && openFilePath !== null,
  });
}

export function useRemoteFileTailQuery(
  envId: number | null,
  openFilePath: string | null,
  lines: number,
  liveTail: boolean,
) {
  return useQuery({
    queryKey: ["remote-file-tail", envId, openFilePath, lines],
    queryFn: () => remoteOpsApi.tailFile(envId!, openFilePath!, lines),
    enabled: envId !== null && openFilePath !== null,
    refetchInterval: liveTail ? 3000 : false,
  });
}

export function useWriteRemoteFileMutation(
  envId: number | null,
  openFilePath: string | null,
  onSuccess?: () => void,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      path: string;
      content: string;
      checksum: string;
      confirmation: string;
    }) => {
      if (envId === null) throw new Error("Select an environment first");
      return remoteOpsApi.writeFile(envId, payload);
    },
    onSuccess: (res) => {
      toast({
        title: "File saved",
        description: res.backup_path
          ? `Backup created at ${res.backup_path}`
          : "Remote file updated.",
      });
      void qc.invalidateQueries({
        queryKey: ["remote-file-read", envId, openFilePath],
      });
      onSuccess?.();
    },
    onError: (err: unknown) => {
      toast({
        title: "Failed to save file",
        description: getErrorDescription(err, "Could not save remote file."),
        variant: "destructive",
      });
    },
  });
}

export function useTouchRemotePathMutation(envId: number | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { path: string; type: "file" | "directory" }) => {
      if (envId === null) throw new Error("Select an environment first");
      return remoteOpsApi.touchPath(envId, payload);
    },
    onSuccess: (res) => {
      toast({
        title: res.type === "directory" ? "Directory created" : "File created",
        description: res.path,
      });
      void qc.invalidateQueries({ queryKey: ["remote-files", envId] });
    },
    onError: (err: unknown) => {
      toast({
        title: "Create failed",
        description: getErrorDescription(err, "Could not create remote path."),
        variant: "destructive",
      });
    },
  });
}

export function useArchiveUploadsMutation(envId: number | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => {
      if (envId === null) throw new Error("Select an environment first");
      return remoteOpsApi.archiveUploads(envId);
    },
    onSuccess: (res) => {
      toast({
        title: "Uploads archived",
        description: res.archive_path,
      });
      void qc.invalidateQueries({ queryKey: ["remote-files", envId] });
    },
    onError: (err: unknown) => {
      toast({
        title: "Archive failed",
        description: getErrorDescription(err, "Unable to archive uploads directory."),
        variant: "destructive",
      });
    },
  });
}

export function useDownloadRemoteFileMutation(envId: number | null) {
  return useMutation({
    mutationFn: (path: string) => {
      if (envId === null) throw new Error("Select an environment first");
      return remoteOpsApi.downloadFile(envId, path);
    },
    onSuccess: (res) => {
      const binary = atob(res.content);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = res.filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      toast({ title: "Downloaded", description: res.filename });
    },
    onError: (err: unknown) => {
      toast({
        title: "Download failed",
        description: getErrorDescription(err, "Could not download file."),
        variant: "destructive",
      });
    },
  });
}

export function useProjectNotesQuery(projectId: number, enabled: boolean) {
  return useQuery({
    queryKey: ["resource-notes", "project", projectId],
    queryFn: () => remoteOpsApi.getProjectNotes(projectId),
    enabled,
  });
}

export function useCreateProjectNoteMutation(
  projectId: number,
  onSuccess?: () => void,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { body: string; pinned: boolean }) =>
      remoteOpsApi.createProjectNote({ projectId, ...payload }),
    onSuccess: () => {
      toast({ title: "Note saved" });
      void qc.invalidateQueries({
        queryKey: ["resource-notes", "project", projectId],
      });
      onSuccess?.();
    },
    onError: (err: unknown) => {
      toast({
        title: "Failed to save note",
        description: getErrorDescription(err, "Could not create note."),
        variant: "destructive",
      });
    },
  });
}

export function useUpdateProjectNoteMutation(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { noteId: number; body?: string; pinned?: boolean }) =>
      remoteOpsApi.updateNote(payload.noteId, {
        body: payload.body,
        pinned: payload.pinned,
      }),
    onSuccess: () => {
      toast({ title: "Note updated" });
      void qc.invalidateQueries({
        queryKey: ["resource-notes", "project", projectId],
      });
    },
    onError: (err: unknown) => {
      toast({
        title: "Failed to update note",
        description: getErrorDescription(err, "Could not update note."),
        variant: "destructive",
      });
    },
  });
}

export function useDeleteProjectNoteMutation(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (noteId: number) => remoteOpsApi.deleteNote(noteId),
    onSuccess: () => {
      toast({ title: "Note deleted" });
      void qc.invalidateQueries({
        queryKey: ["resource-notes", "project", projectId],
      });
    },
    onError: (err: unknown) => {
      toast({
        title: "Failed to delete note",
        description: getErrorDescription(err, "Could not delete note."),
        variant: "destructive",
      });
    },
  });
}
