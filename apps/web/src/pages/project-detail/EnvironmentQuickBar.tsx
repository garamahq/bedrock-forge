import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Globe,
  ExternalLink,
  Shield,
  Zap,
  Lock,
  GitBranch,
  Tag,
  Copy,
  Check,
  Loader2,
  HardDrive,
  Power,
} from "lucide-react";
import { api } from "@/lib/api-client";
import { toast } from "@/hooks/use-toast";
import { showEnhancedErrorToast } from "@/lib/error-explanation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export interface Environment {
  id: number;
  type: string;
  url?: string;
  is_bedrock?: boolean | null;
  root_path?: string;
  backup_path?: string;
  git_remote_url?: string | null;
  git_branch?: string | null;
  git_deploy_source?: "branch" | "latest_release" | string | null;
  git_current_commit?: string | null;
  server: {
    id?: number;
    name: string;
    ip_address?: string;
  };
}

interface EnvironmentQuickBarProps {
  environments: Environment[];
  selectedEnvId: number | null;
  onSelectEnv: (envId: number) => void;
  githubRepo?: string | null;
}

export function getWpAdminUrl(
  url: string,
  isBedrock?: boolean | null,
): string {
  const base = url.replace(/\/+$/, "");
  return isBedrock === false ? `${base}/wp-admin/` : `${base}/wp/wp-admin/`;
}

export function EnvironmentQuickBar({
  environments,
  selectedEnvId,
  onSelectEnv,
  githubRepo,
}: EnvironmentQuickBarProps) {
  const queryClient = useQueryClient();
  const [copiedPath, setCopiedPath] = useState(false);

  const currentEnv = environments.find((e) => e.id === selectedEnvId) || environments[0];

  // Fetch live maintenance mode status
  const { data: maintStatus, isFetching: isMaintFetching } = useQuery<{
    success: boolean;
    enabled: boolean;
    output?: string;
  }>({
    queryKey: ["wp-maintenance-status", currentEnv?.id],
    queryFn: () => api.get(`/environments/${currentEnv?.id}/wp-actions/maintenance-status`),
    enabled: !!currentEnv?.id,
    staleTime: 30_000,
  });

  // Fast Flush Cache mutation
  const flushCacheMutation = useMutation({
    mutationFn: async () => {
      if (!currentEnv?.id) return null;
      return api.post<{
        exitCode: number;
        stdout?: string;
        stderr?: string;
      }>(`/environments/${currentEnv.id}/wp-actions/cli`, {
        command: "cache flush",
      });
    },
    onSuccess: (res) => {
      if (!res) return;
      if (res.exitCode !== 0) {
        toast({
          title: "Cache Flush Failed",
          description:
            res.stderr?.trim() ||
            res.stdout?.trim() ||
            `WP-CLI exited with code ${res.exitCode}`,
          variant: "destructive",
        });
        return;
      }
      toast({
        title: "Cache Flushed",
        description: `Object and rewrite cache cleared on ${currentEnv?.type || "environment"}.`,
      });
    },
    onError: (err) => {
      showEnhancedErrorToast(err, "Cache Flush Failed");
    },
  });

  // Toggle Maintenance Mode mutation
  const toggleMaintMutation = useMutation({
    mutationFn: async (enable: boolean) => {
      if (!currentEnv?.id) return;
      return api.post(`/environments/${currentEnv.id}/wp-actions/maintenance-mode`, {
        enabled: enable,
      });
    },
    onSuccess: (_, enable) => {
      toast({
        title: enable ? "Maintenance Mode Activated" : "Maintenance Mode Deactivated",
        description: `Job queued for ${currentEnv?.type}.`,
      });
      void queryClient.invalidateQueries({
        queryKey: ["wp-maintenance-status", currentEnv?.id],
      });
    },
    onError: (err) => {
      showEnhancedErrorToast(err, "Maintenance Toggle Failed");
    },
  });

  if (!environments.length || !currentEnv) {
    return null;
  }

  const wpAdminUrl = currentEnv.url
    ? getWpAdminUrl(currentEnv.url, currentEnv.is_bedrock)
    : null;
  const wpAdminTooltip =
    currentEnv.is_bedrock === false
      ? "Open WordPress Admin (/wp-admin/)"
      : currentEnv.is_bedrock === true
        ? "Open Bedrock WordPress Admin (/wp/wp-admin/)"
        : "Open WordPress Admin (/wp/wp-admin/ default — run a plugin scan to detect Standard WordPress)";

  const handleCopyPath = () => {
    if (currentEnv.root_path) {
      void navigator.clipboard.writeText(currentEnv.root_path);
      setCopiedPath(true);
      setTimeout(() => setCopiedPath(false), 2000);
    }
  };

  const isMaintActive = maintStatus?.enabled ?? false;

  return (
    <TooltipProvider delayDuration={200}>
      <div className="w-full rounded-xl border border-border/75 bg-card p-3.5 sm:p-4 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 flex-wrap">
          {/* Left: Environment Switcher + Info */}
          <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
            <span className="text-xs font-medium text-muted-foreground shrink-0 hidden md:inline">
              Active environment
            </span>
            <Select
              value={String(currentEnv.id)}
              onValueChange={(val) => onSelectEnv(Number(val))}
            >
              <SelectTrigger className="h-8 w-full sm:w-48 md:w-52 text-xs font-medium bg-background border-border/75 hover:border-border transition-colors">
                <SelectValue placeholder="Select environment" />
              </SelectTrigger>
              <SelectContent>
                {environments.map((e) => (
                  <SelectItem key={e.id} value={String(e.id)} className="text-xs">
                    <span className="capitalize font-semibold">{e.type}</span>
                    <span className="text-muted-foreground ml-1.5 text-xs">
                      ({e.server?.name || "Server"})
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Environment type badge */}
            <StatusBadge
              status={currentEnv.type}
              className="text-xs shadow-2xs"
            />

            {/* Git Branch / Release badge if configured */}
            {(currentEnv.git_deploy_source === "latest_release" ||
              currentEnv.git_branch) && (
              <Badge
                variant="outline"
                className="text-xs font-mono gap-1 text-muted-foreground border-border/70 bg-muted/35"
              >
                {currentEnv.git_deploy_source === "latest_release" ? (
                  <Tag className="h-3 w-3 text-primary/80" />
                ) : (
                  <GitBranch className="h-3 w-3 text-primary/80" />
                )}
                <span className="truncate max-w-[110px] sm:max-w-[140px]">
                  {currentEnv.git_deploy_source === "latest_release"
                    ? "Latest Release"
                    : currentEnv.git_branch}
                </span>
                {currentEnv.git_current_commit && (
                  <span className="opacity-70 text-xs tabular-nums">
                    @{currentEnv.git_current_commit.substring(0, 7)}
                  </span>
                )}
              </Badge>
            )}

            {/* Maintenance Mode Live Status */}
            {isMaintActive && (
              <StatusBadge
                status="warning"
                label="Maintenance Mode On"
                className="text-xs shadow-2xs"
              />
            )}
          </div>

          {/* Right: Instant Developer Quick Actions */}
          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap w-full sm:w-auto justify-start sm:justify-end">
            {/* Direct Visit Site */}
            {currentEnv.url && (
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5 px-2.5 sm:px-3 hover:bg-accent/70 border-border/75 hover:border-border shadow-2xs"
                asChild
              >
                <a href={currentEnv.url} target="_blank" rel="noopener noreferrer">
                  <Globe className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Site</span>
                  <ExternalLink className="h-3 w-3 opacity-60 hidden sm:inline" />
                </a>
              </Button>
            )}

            {/* WP Admin Direct Link */}
            {wpAdminUrl && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1.5 px-2.5 sm:px-3 hover:bg-accent/70 border-border/75 hover:border-border shadow-2xs"
                    asChild
                  >
                    <a
                      href={wpAdminUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Lock className="h-3.5 w-3.5 text-warning" />
                      <span>Admin</span>
                      <ExternalLink className="h-3 w-3 opacity-60 hidden sm:inline" />
                    </a>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{wpAdminTooltip}</TooltipContent>
              </Tooltip>
            )}

            {/* 1-Click Flush Cache */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5 px-2.5 sm:px-3 hover:border-primary/50 hover:bg-primary/5 shadow-2xs"
                  onClick={() => flushCacheMutation.mutate()}
                  disabled={flushCacheMutation.isPending}
                >
                  {flushCacheMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                  ) : (
                    <Zap className="h-3.5 w-3.5 text-warning" />
                  )}
                  <span>Flush<span className="hidden sm:inline"> Cache</span></span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                Run wp cache flush instantly on this environment
              </TooltipContent>
            </Tooltip>

            {/* Toggle Maintenance Mode */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant={isMaintActive ? "default" : "outline"}
                  size="sm"
                  className={`gap-1.5 px-2.5 sm:px-3 shadow-2xs ${
                    isMaintActive
                      ? "bg-warning hover:bg-warning/90 text-warning-foreground border-transparent"
                      : "border-border/75 hover:border-border hover:bg-accent/70"
                  }`}
                  onClick={() => toggleMaintMutation.mutate(!isMaintActive)}
                  disabled={toggleMaintMutation.isPending || isMaintFetching}
                >
                  {toggleMaintMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Power className="h-3.5 w-3.5" />
                  )}
                  <span>{isMaintActive ? "Disable" : "Maint"}</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {isMaintActive
                  ? "Turn off WordPress maintenance mode"
                  : "Put environment into WordPress maintenance mode"}
              </TooltipContent>
            </Tooltip>
          </div>
        </div>

        {/* Bottom bar: Root path & server specs */}
        <div className="flex items-center justify-between text-xs text-muted-foreground border-t border-border/40 pt-2 flex-wrap gap-2">
          <div className="flex items-center gap-2 min-w-0 max-w-full">
            <HardDrive className="h-3.5 w-3.5 shrink-0 opacity-70" />
            <span className="shrink-0 font-medium">Path:</span>
            <code
              className="font-mono text-xs bg-muted/60 px-1.5 py-0.5 rounded truncate max-w-[190px] sm:max-w-md cursor-pointer hover:bg-muted"
              title="Click to copy path"
              onClick={handleCopyPath}
            >
              {currentEnv.root_path || "Not configured"}
            </code>
            <button
              type="button"
              onClick={handleCopyPath}
              className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors cursor-pointer"
              title="Copy root path"
              aria-label="Copy root path"
            >
              {copiedPath ? (
                <Check className="h-3.5 w-3.5 text-success" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <span>Server: <strong className="font-medium text-foreground">{currentEnv.server?.name || "Server"}</strong></span>
            {currentEnv.server?.ip_address && (
              <span className="font-mono opacity-70">({currentEnv.server.ip_address})</span>
            )}
            {githubRepo && (
              <a
                href={
                  githubRepo.startsWith("http")
                    ? githubRepo
                    : `https://github.com/${githubRepo}`
                }
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-primary flex items-center gap-1 transition-colors"
              >
                <span>GitHub Repo</span>
                <ExternalLink className="h-2.5 w-2.5 opacity-60" />
              </a>
            )}
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}
