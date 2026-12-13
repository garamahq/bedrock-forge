import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";
import { api } from "@/lib/api-client";
import { showEnhancedErrorToast } from "@/lib/error-explanation";

export function useProjectsActions(options: {
  archiveProjectId?: number;
  restoreProjectId?: number;
  onDeleted: () => void;
  onArchived: () => void;
  onRestored: () => void;
  onBulkDeleted: () => void;
  onBulkDeleteError: () => void;
}) {
  const qc = useQueryClient();

  const deleteMutation = useMutation({
    mutationFn: (id: number) =>
      api.delete<{ message?: string }>(`/projects/${id}`),
    onSuccess: (result) => {
      void qc.invalidateQueries({ queryKey: ["projects"] });
      options.onDeleted();
      toast({
        title: result?.message
          ? "Project decommissioning queued"
          : "Project deleted",
        description: result?.message,
      });
    },
    onError: () => toast({ title: "Delete failed", variant: "destructive" }),
  });

  const archiveMutation = useMutation({
    mutationFn: (payload: {
      createBackup: boolean;
      deleteFromCyberpanel: boolean;
    }) => api.post(`/projects/${options.archiveProjectId}/archive`, payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["projects"] });
      options.onArchived();
      toast({ title: "Project archival queued successfully" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Archival failed",
        description: err instanceof Error ? err.message : "An error occurred",
        variant: "destructive",
      }),
  });

  const restoreMutation = useMutation({
    mutationFn: (selections: Record<string, number>) =>
      api.post(`/projects/${options.restoreProjectId}/restore-archive`, {
        environmentBackups: selections,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["projects"] });
      options.onRestored();
      toast({ title: "Project restoration queued successfully" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Restoration failed",
        description: err instanceof Error ? err.message : "An error occurred",
        variant: "destructive",
      }),
  });

  const backupNowMutation = useMutation({
    mutationFn: (environmentId: number) =>
      api.post("/backups/create", {
        environment_id: environmentId,
        type: "full",
      }),
    onSuccess: () => toast({ title: "Backup queued" }),
    onError: (err: unknown) =>
      showEnhancedErrorToast(err, "Failed to queue backup"),
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: async (ids: number[]) => {
      for (const id of ids) {
        await api.delete(`/projects/${id}`);
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["projects"] });
      options.onBulkDeleted();
      toast({
        title: "Project removal requests completed",
        description:
          "Projects with remote resources remain archived until cleanup finishes.",
      });
    },
    onError: () => {
      options.onBulkDeleteError();
      toast({ title: "Bulk delete failed", variant: "destructive" });
    },
  });

  return {
    deleteMutation,
    archiveMutation,
    restoreMutation,
    backupNowMutation,
    bulkDeleteMutation,
  };
}
