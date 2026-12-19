import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";
import { serverDetailApi } from "./api";

export function useServerDetailQuery(id: string | undefined) {
  return useQuery({
    queryKey: ["server", id],
    queryFn: () => serverDetailApi.getServer(id!),
    enabled: Boolean(id),
  });
}

export function useServerOverviewQueries(
  serverId: number,
  metricRange: "1h" | "24h" | "7d",
) {
  const sshHealthQuery = useQuery({
    queryKey: ["ssh-health", serverId],
    queryFn: () => serverDetailApi.getSshHealth(serverId),
    staleTime: 30_000,
    retry: false,
  });

  const statsQuery = useQuery({
    queryKey: ["server-stats", serverId],
    queryFn: () => serverDetailApi.getStats(serverId),
    staleTime: 30_000,
    retry: false,
  });

  const metricsQuery = useQuery({
    queryKey: ["server-metrics", serverId, metricRange],
    queryFn: () => serverDetailApi.getMetrics(serverId, metricRange),
    staleTime: 60_000,
  });

  return { sshHealthQuery, statsQuery, metricsQuery };
}

export function useTestServerConnectionMutation(id: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => serverDetailApi.testConnection(id!),
    onSuccess: (result) => {
      void qc.invalidateQueries({ queryKey: ["server", id] });
      void qc.invalidateQueries({ queryKey: ["servers"] });
      void qc.invalidateQueries({ queryKey: ["ssh-health", Number(id)] });
      if (!result.success) {
        toast({
          title: "Server is unreachable",
          description: result.message || "SSH connection test failed.",
          variant: "destructive",
        });
        return;
      }
      const versionLine = result.cyberpanelVersion
        ? ` · CyberPanel ${result.cyberpanelVersion}`
        : "";
      toast({ title: `Server is reachable${versionLine}` });
    },
    onError: (err) =>
      toast({
        title: "Connection test failed",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      }),
  });
}

export function useTestServerPingMutation(
  serverId: number,
  serverName: string,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => serverDetailApi.testPing(serverId),
    onSuccess: (res) => {
      if (res.success) {
        toast({
          title: `Ping Response: ${res.latencyMs}ms`,
          description: `Server ${serverName} responded promptly.`,
        });
      } else {
        toast({
          title: "Ping Failed",
          description: res.message,
          variant: "destructive",
        });
      }
      void qc.invalidateQueries({ queryKey: ["server-stats", serverId] });
    },
    onError: (err) => {
      toast({
        title: "Ping Error",
        description: err instanceof Error ? err.message : "Unreachable",
        variant: "destructive",
      });
    },
  });
}
