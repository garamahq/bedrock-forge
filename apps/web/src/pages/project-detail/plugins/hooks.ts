import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";
import {
  parseErrorExplanation,
  showEnhancedErrorToast,
} from "@/lib/error-explanation";
import { pluginsApi } from "./api";
import {
  PluginScan,
  CustomPlugin,
  EnvironmentCustomPlugin,
  PluginUpdateSchedule,
  JobExecutionLogStatus,
} from "./types";

export function usePluginScans(envId: number | null) {
  return useQuery({
    queryKey: ["plugin-scans", envId],
    enabled: !!envId,
    queryFn: () => pluginsApi.getScans(envId!),
    refetchInterval: 15_000,
  });
}

export function useJobExecutionLog(
  lastJobExecutionId: number | null,
  isEnabled: boolean,
) {
  return useQuery<JobExecutionLogStatus>({
    queryKey: ["execution-log", lastJobExecutionId],
    queryFn: () => pluginsApi.getJobExecutionLog(lastJobExecutionId!),
    enabled: lastJobExecutionId != null && isEnabled,
    staleTime: 0,
    refetchInterval: isEnabled ? 2_000 : false,
  });
}

export function useCustomCatalog() {
  return useQuery<CustomPlugin[]>({
    queryKey: ["custom-plugins"],
    queryFn: () => pluginsApi.getCustomCatalog(),
  });
}

export function useEnvCustomPlugins(envId: number | null) {
  return useQuery<EnvironmentCustomPlugin[]>({
    queryKey: ["env-custom-plugins", envId],
    enabled: !!envId,
    queryFn: () => pluginsApi.getEnvCustomPlugins(envId!),
  });
}

export function usePluginUpdateSchedule(envId: number) {
  return useQuery<PluginUpdateSchedule | null>({
    queryKey: ["plugin-update-schedule", envId],
    queryFn: () => pluginsApi.getPluginUpdateSchedule(envId),
  });
}

export function useScanMutation(
  envId: number,
  options?: {
    onSuccess?: (data: { jobExecutionId: number; bullJobId: string }) => void;
  },
) {
  return useMutation({
    mutationFn: () => pluginsApi.scanEnvironment(envId),
    onSuccess: (data) => {
      toast({
        title: "Plugin scan queued",
        description:
          "Results will appear automatically when the scan completes.",
      });
      options?.onSuccess?.(data);
    },
    onError: (err) => showEnhancedErrorToast(err, "Plugin scan failed"),
  });
}

export function useUpdateAllMutation(
  envId: number,
  options?: {
    onSuccess?: (data: { jobExecutionId: number; bullJobId: string }) => void;
  },
) {
  return useMutation({
    mutationFn: (skipSafetyBackup: boolean) =>
      pluginsApi.updateAllPlugins(envId, { skipSafetyBackup }),
    onSuccess: (data) => {
      toast({
        title: "Update all queued",
        description: "All composer-managed plugins will be updated.",
      });
      options?.onSuccess?.(data);
    },
    onError: (err) => showEnhancedErrorToast(err, "Failed to queue update-all"),
  });
}

export function useRemovePluginMutation(
  envId: number,
  options?: {
    onSuccess?: (
      data: { jobExecutionId: number; bullJobId: string },
      slug: string,
    ) => void;
  },
) {
  return useMutation({
    mutationFn: ({
      slug,
      skipSafetyBackup,
    }: {
      slug: string;
      skipSafetyBackup: boolean;
    }) => pluginsApi.removePlugin(envId, slug, { skipSafetyBackup }),
    onSuccess: (data, { slug }) => {
      toast({
        title: "Remove queued",
        description: `${slug} will be removed via composer.`,
      });
      options?.onSuccess?.(data, slug);
    },
    onError: (err) => showEnhancedErrorToast(err, "Failed to queue removal"),
  });
}

export function useUpdatePluginMutation(
  envId: number,
  options?: {
    onSuccess?: (
      data: { jobExecutionId: number; bullJobId: string },
      slug: string,
    ) => void;
  },
) {
  return useMutation({
    mutationFn: ({
      slug,
      skipSafetyBackup,
    }: {
      slug: string;
      skipSafetyBackup: boolean;
    }) => pluginsApi.updatePlugin(envId, slug, { skipSafetyBackup }),
    onSuccess: (data, { slug }) => {
      toast({
        title: "Update queued",
        description: `${slug} will be updated via composer.`,
      });
      options?.onSuccess?.(data, slug);
    },
    onError: (err) => showEnhancedErrorToast(err, "Failed to queue update"),
  });
}

export function useChangeConstraintMutation(
  envId: number,
  options?: {
    onSuccess?: (
      data: { jobExecutionId: number; bullJobId: string },
      slug: string,
    ) => void;
  },
) {
  return useMutation({
    mutationFn: ({ slug, constraint }: { slug: string; constraint: string }) =>
      pluginsApi.changePluginConstraint(envId, slug, { constraint }),
    onSuccess: (data, { slug }) => {
      toast({
        title: "Constraint update queued",
        description: `${slug} constraint will be updated.`,
      });
      options?.onSuccess?.(data, slug);
    },
    onError: (err) =>
      showEnhancedErrorToast(err, "Failed to update constraint"),
  });
}

export function useToggleStatusMutation(
  envId: number,
  options?: {
    onSuccess?: (
      data: { jobExecutionId: number; bullJobId: string },
      params: { slug: string; status: "active" | "inactive" },
    ) => void;
  },
) {
  return useMutation({
    mutationFn: ({
      slug,
      status,
      skipSafetyBackup,
    }: {
      slug: string;
      status: "active" | "inactive";
      skipSafetyBackup: boolean;
    }) =>
      pluginsApi.togglePluginStatus(envId, slug, {
        active: status === "active",
        skipSafetyBackup,
      }),
    onSuccess: (data, { slug, status }) => {
      toast({
        title: `${status === "active" ? "Activation" : "Deactivation"} queued`,
        description: `${slug} status change has been requested.`,
      });
      options?.onSuccess?.(data, { slug, status });
    },
    onError: (err) =>
      showEnhancedErrorToast(err, "Failed to queue status change"),
  });
}

export function useMigrateToComposerMutation(
  envId: number,
  options?: {
    onSuccess?: (
      data: { jobExecutionId: number; bullJobId: string },
      slug: string,
    ) => void;
  },
) {
  return useMutation({
    mutationFn: ({
      slug,
      skipSafetyBackup,
    }: {
      slug: string;
      skipSafetyBackup: boolean;
    }) => pluginsApi.migrateToComposer(envId, slug, { skipSafetyBackup }),
    onSuccess: (data, { slug }) => {
      toast({
        title: "Migration queued",
        description: `${slug} is being migrated to composer-managed wpackagist package.`,
      });
      options?.onSuccess?.(data, slug);
    },
    onError: (err) => showEnhancedErrorToast(err, "Failed to queue migration"),
  });
}

export function useUninstallCustomMutation(
  envId: number,
  options?: {
    onSuccess?: (data: { jobExecutionId: number; bullJobId: string }) => void;
  },
) {
  return useMutation({
    mutationFn: (customPluginId: number) =>
      pluginsApi.uninstallCustomPlugin(envId, customPluginId),
    onSuccess: (data) => {
      toast({
        title: "Uninstall queued",
        description: "Plugin will be removed via GitHub source.",
      });
      options?.onSuccess?.(data);
    },
    onError: (err) => showEnhancedErrorToast(err, "Uninstall failed"),
  });
}

export function useUpdateCustomMutation(
  envId: number,
  options?: {
    onSuccess?: (data: { jobExecutionId: number; bullJobId: string }) => void;
  },
) {
  return useMutation({
    mutationFn: (customPluginId: number) =>
      pluginsApi.updateCustomPlugin(envId, customPluginId),
    onSuccess: (data) => {
      toast({
        title: "Update queued",
        description: "Plugin will be updated via GitHub source.",
      });
      options?.onSuccess?.(data);
    },
    onError: (err) => showEnhancedErrorToast(err, "Update failed"),
  });
}

export function useInstallCustomMutation(
  envId: number,
  options?: {
    onSuccess?: (data: { jobExecutionId: number; bullJobId: string }) => void;
  },
) {
  return useMutation({
    mutationFn: (customPluginId: number) =>
      pluginsApi.installCustomPlugin(envId, customPluginId),
    onSuccess: (data) => {
      toast({
        title: "Install queued",
        description: "Plugin will be installed from the GitHub catalog.",
      });
      options?.onSuccess?.(data);
    },
    onError: (err) => showEnhancedErrorToast(err, "Install failed"),
  });
}

export function useCheckVersionsMutation(
  envId: number,
  options?: {
    onSuccess?: () => void;
  },
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => pluginsApi.checkCustomPluginVersions(envId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["env-custom-plugins", envId] });
      toast({ title: "Version check complete" });
      options?.onSuccess?.();
    },
    onError: (err) => showEnhancedErrorToast(err, "Version check failed"),
  });
}

export function useComposerReadMutation(
  envId: number,
  options?: {
    onSuccess?: (data: { jobExecutionId: number; bullJobId: string }) => void;
  },
) {
  return useMutation({
    mutationFn: () => pluginsApi.readComposerJson(envId),
    onSuccess: (data) => {
      options?.onSuccess?.(data);
    },
    onError: (err) => showEnhancedErrorToast(err, "Failed to read composer.json"),
  });
}

export function useSavePluginUpdateSchedule(
  envId: number,
  options?: {
    onSuccess?: (data: PluginUpdateSchedule) => void;
  },
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      enabled: boolean;
      frequency: "daily" | "weekly" | "monthly";
      hour: number;
      minute: number;
      day_of_week?: number;
      day_of_month?: number;
    }) => pluginsApi.savePluginUpdateSchedule(envId, body),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ["plugin-update-schedule", envId] });
      toast({ title: "Auto-update schedule saved" });
      options?.onSuccess?.(data);
    },
    onError: (err) => showEnhancedErrorToast(err, "Save failed"),
  });
}

export function useDeletePluginUpdateSchedule(
  envId: number,
  options?: {
    onSuccess?: () => void;
  },
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => pluginsApi.deletePluginUpdateSchedule(envId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["plugin-update-schedule", envId] });
      toast({ title: "Schedule removed" });
      options?.onSuccess?.();
    },
    onError: (err) => showEnhancedErrorToast(err, "Delete failed"),
  });
}

export function useCreateCustomPluginMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: pluginsApi.createCustomPlugin,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["custom-plugins"] });
      toast({
        title: "GitHub plugin registered",
        description: "You can now install its latest release onto any environment.",
      });
    },
    onError: (err) =>
      showEnhancedErrorToast(err, "Failed to register GitHub plugin"),
  });
}

export interface BulkPluginFailure {
  slug: string;
  reason: string;
}

export interface BulkPluginOutcome {
  actionLabel: string;
  total: number;
  succeeded: string[];
  failed: BulkPluginFailure[];
}

export function usePluginBulkActions(
  envId: number | null,
  options?: {
    onPartialFailure?: (failedSlugs: string[]) => void;
    onCompleteSuccess?: () => void;
  },
) {
  const qc = useQueryClient();
  const [bulkProcessing, setBulkProcessing] = useState(false);
  const [bulkActionProgress, setBulkActionProgress] = useState("");
  const [bulkOutcome, setBulkOutcome] = useState<BulkPluginOutcome | null>(
    null,
  );

  const runBatch = async (
    slugs: string[],
    actionLabel: string,
    execute: (slug: string) => Promise<unknown>,
    invalidateCustomPlugins = false,
  ): Promise<BulkPluginOutcome | null> => {
    if (!envId || slugs.length === 0) return null;
    setBulkProcessing(true);
    setBulkOutcome(null);
    setBulkActionProgress(
      `Processing ${slugs.length} plugin(s) (${actionLabel})...`,
    );

    try {
      const results = await Promise.allSettled(
        slugs.map((slug) => execute(slug)),
      );
      const succeeded: string[] = [];
      const failed: BulkPluginFailure[] = [];

      results.forEach((result, index) => {
        const slug = slugs[index]!;
        if (result.status === "fulfilled") {
          succeeded.push(slug);
        } else {
          const explained = parseErrorExplanation(
            result.reason,
            `${actionLabel} failed`,
          );
          failed.push({ slug, reason: explained.message });
        }
      });

      const outcome: BulkPluginOutcome = {
        actionLabel,
        total: slugs.length,
        succeeded,
        failed,
      };
      setBulkOutcome(outcome);

      if (failed.length > 0) {
        options?.onPartialFailure?.(failed.map((f) => f.slug));
        const failureSummary = failed
          .map((f) => `${f.slug}: ${f.reason}`)
          .join("; ");
        toast({
          title: `Bulk ${actionLabel} completed with errors (${succeeded.length}/${slugs.length} succeeded)`,
          description: failureSummary,
          variant: "destructive",
        });
      } else {
        options?.onCompleteSuccess?.();
        toast({
          title: `Bulk ${actionLabel} completed`,
          description: `Successfully queued ${actionLabel} for ${succeeded.length} plugin(s).`,
        });
      }

      return outcome;
    } finally {
      setBulkProcessing(false);
      setBulkActionProgress("");
      if (invalidateCustomPlugins) {
        void qc.invalidateQueries({
          queryKey: ["env-custom-plugins", envId],
        });
      }
      void qc.invalidateQueries({ queryKey: ["plugin-scans", envId] });
    }
  };

  return {
    bulkProcessing,
    bulkActionProgress,
    bulkOutcome,
    clearBulkOutcome: () => setBulkOutcome(null),
    runBulkToggleStatus: (
      slugs: string[],
      active: boolean,
      skipSafetyBackup: boolean,
    ) =>
      runBatch(
        slugs,
        active ? "activation" : "deactivation",
        (slug) =>
          pluginsApi.togglePluginStatus(envId!, slug, {
            active,
            skipSafetyBackup,
          }),
        true,
      ),
    runBulkUpdate: (slugs: string[], skipSafetyBackup: boolean) =>
      runBatch(slugs, "update", (slug) =>
        pluginsApi.updatePlugin(envId!, slug, { skipSafetyBackup }),
      ),
    runBulkDelete: (slugs: string[], skipSafetyBackup: boolean) =>
      runBatch(slugs, "removal", (slug) =>
        pluginsApi.removePlugin(envId!, slug, { skipSafetyBackup }),
      ),
  };
}
