import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { WS_EVENTS } from "@bedrock-forge/shared";
import { toast } from "@/hooks/use-toast";
import { useWebSocketEvent } from "@/lib/websocket";
import { monitorsApi } from "./api";
import type { MonitorForm } from "./types";

export function useMonitorsQueries(page: number, search: string) {
  const qc = useQueryClient();

  const monitorsQuery = useQuery({
    queryKey: ["monitors", page, search],
    queryFn: () => monitorsApi.getMonitors(page, search),
    refetchInterval: 30_000,
  });

  const environmentsQuery = useQuery({
    queryKey: ["environments-all"],
    queryFn: monitorsApi.getEnvironments,
  });

  useWebSocketEvent(WS_EVENTS.MONITOR_RESULT, () => {
    void qc.invalidateQueries({ queryKey: ["monitors"] });
  });

  return { monitorsQuery, environmentsQuery };
}

export function useMonitorsMutations(options: {
  onDeleted: () => void;
  onBulkDeleted: (failedIds: number[]) => void;
  onBulkActivated: () => void;
  onBulkDeactivated: () => void;
  onEdited: () => void;
}) {
  const qc = useQueryClient();

  const toggleMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) =>
      monitorsApi.toggleMonitor(id, enabled),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["monitors"] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => monitorsApi.deleteMonitor(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["monitors"] });
      options.onDeleted();
      toast({ title: "Monitor deleted" });
    },
    onError: () => toast({ title: "Delete failed", variant: "destructive" }),
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: async (ids: number[]) => {
      const results = await Promise.allSettled(
        ids.map((id) => monitorsApi.deleteMonitor(id)),
      );
      return {
        succeeded:
          results.length -
          results.filter((result) => result.status === "rejected").length,
        failedIds: ids.filter(
          (_, index) => results[index]?.status === "rejected",
        ),
      };
    },
    onSuccess: ({ succeeded, failedIds }) => {
      void qc.invalidateQueries({ queryKey: ["monitors"] });
      options.onBulkDeleted(failedIds);
      toast({
        title: failedIds.length
          ? "Some monitors could not be deleted"
          : "Monitors deleted",
        description: `${succeeded} deleted, ${failedIds.length} failed. Failed items remain selected for review.`,
        variant: failedIds.length ? "destructive" : undefined,
      });
    },
  });

  const bulkActivateMutation = useMutation({
    mutationFn: async (ids: number[]) => {
      for (const id of ids) {
        await monitorsApi.activateMonitor(id);
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["monitors"] });
      options.onBulkActivated();
      toast({ title: "Monitors activated" });
    },
    onError: () =>
      toast({ title: "Activation failed", variant: "destructive" }),
  });

  const bulkDeactivateMutation = useMutation({
    mutationFn: async (ids: number[]) => {
      for (const id of ids) {
        await monitorsApi.deactivateMonitor(id);
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["monitors"] });
      options.onBulkDeactivated();
      toast({ title: "Monitors deactivated" });
    },
    onError: () =>
      toast({ title: "Deactivation failed", variant: "destructive" }),
  });

  const editMutation = useMutation({
    mutationFn: ({ id, ...rest }: { id: number } & Partial<MonitorForm>) =>
      monitorsApi.editMonitor(id, rest),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["monitors"] });
      options.onEdited();
      toast({ title: "Monitor updated" });
    },
    onError: () => toast({ title: "Update failed", variant: "destructive" }),
  });

  const triggerMutation = useMutation({
    mutationFn: (id: number) => monitorsApi.triggerMonitor(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["monitors"] });
      toast({ title: "Health check triggered successfully" });
    },
    onError: (err) => {
      toast({
        title: "Failed to trigger check",
        description: err instanceof Error ? err.message : "Error",
        variant: "destructive",
      });
    },
  });

  return {
    toggleMutation,
    deleteMutation,
    bulkDeleteMutation,
    bulkActivateMutation,
    bulkDeactivateMutation,
    editMutation,
    triggerMutation,
  };
}
