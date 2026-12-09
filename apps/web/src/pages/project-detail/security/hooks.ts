import { useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";
import { showEnhancedErrorToast } from "@/lib/error-explanation";
import { projectSecurityApi } from "./api";
import type { SecureGuardPreset, SecuritySchedule } from "./types";

export function useProjectSecurityQueries(
  selectedEnvId: number | null,
  hardenExecId: number | null,
) {
  const qc = useQueryClient();
  const notifiedExecRef = useRef<number | null>(null);

  const overviewQuery = useQuery({
    queryKey: ["security-overview"],
    queryFn: projectSecurityApi.getOverview,
  });

  const findingsQuery = useQuery({
    queryKey: ["security-findings", selectedEnvId],
    queryFn: () => projectSecurityApi.getFindings(selectedEnvId!),
    enabled: selectedEnvId !== null,
  });

  const scheduleQuery = useQuery({
    queryKey: ["security-schedule-env", selectedEnvId],
    queryFn: () => projectSecurityApi.getSchedule(selectedEnvId!),
    enabled: selectedEnvId !== null,
  });

  const hardenLogQuery = useQuery({
    queryKey: ["hardening-job-log", hardenExecId],
    queryFn: async () => {
      const log = await projectSecurityApi.getHardeningJobLog(hardenExecId!);
      if (
        (log.status === "completed" || log.status === "failed") &&
        notifiedExecRef.current !== hardenExecId
      ) {
        notifiedExecRef.current = hardenExecId;
        void qc.invalidateQueries({ queryKey: ["security-overview"] });
        void qc.invalidateQueries({
          queryKey: ["security-findings", selectedEnvId],
        });
        toast({
          title:
            log.status === "completed"
              ? "Hardening Applied"
              : "Hardening Job Failed",
          description:
            log.status === "completed"
              ? "Selected environment security settings updated successfully."
              : "Some hardening actions failed to apply. Check execution log.",
          variant: log.status === "completed" ? "default" : "destructive",
        });
      }
      return log;
    },
    enabled: hardenExecId !== null,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "completed" || status === "failed" ? false : 2000;
    },
  });

  return { overviewQuery, findingsQuery, scheduleQuery, hardenLogQuery };
}

export function useProjectSecurityMutations(
  projectId: number,
  selectedEnvId: number | null,
  onHardeningStarted: (execId: number) => void,
  onScheduleDeleted?: () => void,
) {
  const qc = useQueryClient();

  const scanMutation = useMutation({
    mutationFn: () => {
      if (!selectedEnvId) throw new Error("No environment selected");
      return projectSecurityApi.triggerScan(selectedEnvId);
    },
    onSuccess: () => {
      toast({
        title: "Scan initiated",
        description:
          "Security scan has been queued for execution on the server.",
      });
      void qc.invalidateQueries({ queryKey: ["security-overview"] });
      void qc.invalidateQueries({
        queryKey: ["security-findings", selectedEnvId],
      });
    },
    onError: (err) => {
      showEnhancedErrorToast(err, "Security scan failed");
    },
  });

  const hardenMutation = useMutation({
    mutationFn: (actions: string[]) => {
      if (!selectedEnvId) throw new Error("No environment selected");
      return projectSecurityApi.triggerHarden(selectedEnvId, actions);
    },
    onSuccess: (res) => {
      onHardeningStarted(res.jobExecutionId);
      toast({
        title: "Hardening queued",
        description: "Starting environment hardening execution...",
      });
    },
    onError: (err) => {
      showEnhancedErrorToast(err, "Hardening failed");
    },
  });

  const updateScheduleMutation = useMutation({
    mutationFn: (payload: SecuritySchedule) => {
      if (!selectedEnvId) throw new Error("No environment selected");
      return projectSecurityApi.upsertSchedule(selectedEnvId, payload);
    },
    onSuccess: () => {
      toast({ title: "Scan schedule saved" });
      void qc.invalidateQueries({
        queryKey: ["security-schedule-env", selectedEnvId],
      });
    },
    onError: (err) => {
      showEnhancedErrorToast(err, "Failed to save schedule");
    },
  });

  const deleteScheduleMutation = useMutation({
    mutationFn: () => {
      if (!selectedEnvId) throw new Error("No environment selected");
      return projectSecurityApi.deleteSchedule(selectedEnvId);
    },
    onSuccess: () => {
      toast({ title: "Scan schedule removed" });
      onScheduleDeleted?.();
      void qc.invalidateQueries({
        queryKey: ["security-schedule-env", selectedEnvId],
      });
    },
    onError: (err) => {
      showEnhancedErrorToast(err, "Failed to remove schedule");
    },
  });

  const installSecureGuardMutation = useMutation<
    { jobId: string },
    Error,
    SecureGuardPreset
  >({
    mutationFn: (preset) => {
      if (!selectedEnvId) throw new Error("No environment selected");
      return projectSecurityApi.installSecureGuard(
        projectId,
        selectedEnvId,
        preset,
      );
    },
    onSuccess: (data) => {
      toast({
        title: "Secure Guard Installation Queued",
        description: `Installation job #${data.jobId} is in progress.`,
      });
      void qc.invalidateQueries({
        queryKey: ["environment-findings", selectedEnvId],
      });
      void qc.invalidateQueries({ queryKey: ["security-scans"] });
    },
    onError: (err) => {
      showEnhancedErrorToast(err, "Installation Failed");
    },
  });

  const deployWatchdogMutation = useMutation<{ jobId: string }, Error>({
    mutationFn: () => {
      if (!selectedEnvId) throw new Error("No environment selected");
      return projectSecurityApi.deployWatchdog(projectId, selectedEnvId);
    },
    onSuccess: (data) => {
      toast({
        title: "Watchdog MU-Plugin Queued",
        description: `Deployment job #${data.jobId} is in progress.`,
      });
      void qc.invalidateQueries({
        queryKey: ["environment-findings", selectedEnvId],
      });
    },
    onError: (err) => {
      showEnhancedErrorToast(err, "Watchdog Deployment Failed");
    },
  });

  return {
    scanMutation,
    hardenMutation,
    updateScheduleMutation,
    deleteScheduleMutation,
    installSecureGuardMutation,
    deployWatchdogMutation,
  };
}
