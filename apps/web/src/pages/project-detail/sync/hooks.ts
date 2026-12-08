import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";
import { showEnhancedErrorToast } from "@/lib/error-explanation";
import { syncApi } from "./api";
import { SyncHistoryPage } from "./types";

export function useSyncHistoryQuery(
  projectId: number,
  envIds: string,
  enabled: boolean,
  page: number,
) {
  return useQuery<SyncHistoryPage>({
    queryKey: ["sync-history", projectId, page],
    queryFn: () => syncApi.getSyncHistory(envIds, page),
    enabled: enabled && !!envIds,
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}

export function useCancelSyncMutation(projectId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => syncApi.cancelSyncExecution(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["sync-history", projectId] });
      toast({ title: "Job stopped" });
    },
    onError: (err: unknown) => {
      showEnhancedErrorToast(err, "Could not stop job");
    },
  });
}

export function useSyncPreflightMutation() {
  return useMutation({
    mutationFn: syncApi.runPreflight,
    onError: (err: unknown) => {
      showEnhancedErrorToast(err, "Preflight check failed");
    },
  });
}

export function useCompareUpdatesMutation() {
  return useMutation({
    mutationFn: syncApi.compareUpdates,
    onError: (err: unknown) => {
      showEnhancedErrorToast(err, "Version comparison failed");
    },
  });
}
