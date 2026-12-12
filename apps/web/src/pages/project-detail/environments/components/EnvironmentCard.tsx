import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Pencil,
  Trash2,
  Server,
  Globe,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Loader2,
  AlertTriangle,
  ScanLine,
  X,
  Plus,
  Copy,
  Check,
  RefreshCw,
} from "lucide-react";
import { JOB_TYPES, WS_EVENTS } from "@bedrock-forge/shared";
import { api } from "@/lib/api-client";
import { useWebSocketEvent, useSubscribeEnvironment } from "@/lib/websocket";
import { toast } from "@/hooks/use-toast";
import { showEnhancedErrorToast } from "@/lib/error-explanation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Environment } from "../types";
import {
  useAllTagsQuery,
  useAddTagMutation,
  useRemoveTagMutation,
  useBackupMutation,
  usePluginScanMutation,
} from "../hooks";
import { DbCredentialsSection } from "./DbCredentialsSection";
import { WpUsersSection } from "./WpUsersSection";

export function EnvironmentCard({
  env,
  projectId,
  onEdit,
  onDelete,
}: {
  env: Environment;
  projectId: number;
  onEdit: (e: Environment) => void;
  onDelete: (e: Environment) => void;
}) {
  const qc = useQueryClient();
  const [showAddTag, setShowAddTag] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const [detectingPhp, setDetectingPhp] = useState(false);

  function copyRootPath() {
    if (!env.root_path) return;
    void navigator.clipboard.writeText(env.root_path);
    setCopiedPath(true);
    window.setTimeout(() => setCopiedPath(false), 1800);
  }

  async function detectPhpVersion() {
    setDetectingPhp(true);
    try {
      const info = await api.get<{ php_version?: string }>(
        `/projects/${projectId}/environments/${env.id}/php-info`,
      );
      if (info.php_version) {
        toast({ title: `Detected PHP ${info.php_version}` });
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["environments", projectId] }),
        qc.invalidateQueries({ queryKey: ["project", projectId] }),
        qc.invalidateQueries({ queryKey: ["projects"] }),
        qc.invalidateQueries({ queryKey: ["environments-all"] }),
      ]);
    } catch (err) {
      showEnhancedErrorToast(err, "PHP version check failed");
    } finally {
      setDetectingPhp(false);
    }
  }

  // Subscribe to WS room so real-time progress events reach this card
  useSubscribeEnvironment(env.id);

  const job = env.latestProvisioningJob;
  const isProvisioning =
    !!job && (job.status === "queued" || job.status === "active");
  const isProvisionFailed = !!job && job.status === "failed";
  const operationLabel =
    job?.job_type === JOB_TYPES.ENVIRONMENT_DECOMMISSION ||
    job?.job_type === JOB_TYPES.PROJECT_ARCHIVE
      ? "Decommissioning"
      : "Provisioning";

  // Real-time job events for this environment
  useWebSocketEvent(WS_EVENTS.JOB_PROGRESS, (raw: unknown) => {
    const d = raw as { environmentId?: number; queueName?: string };
    if (d.environmentId === env.id && d.queueName === "projects") {
      qc.invalidateQueries({ queryKey: ["environments", projectId] });
    }
  });
  useWebSocketEvent(WS_EVENTS.JOB_COMPLETED, (raw: unknown) => {
    const d = raw as { environmentId?: number; queueName?: string };
    if (d.environmentId === env.id && d.queueName === "projects") {
      qc.invalidateQueries({ queryKey: ["environments", projectId] });
      qc.invalidateQueries({ queryKey: ["project", projectId] });
      toast({ title: "Environment job completed" });
    }
  });
  useWebSocketEvent(WS_EVENTS.JOB_FAILED, (raw: unknown) => {
    const d = raw as {
      environmentId?: number;
      queueName?: string;
      error?: string;
    };
    if (d.environmentId === env.id && d.queueName === "projects") {
      qc.invalidateQueries({ queryKey: ["environments", projectId] });
      showEnhancedErrorToast(
        new Error(d.error ?? "Environment job failed"),
        "Environment job failed",
      );
    }
  });

  // Tags query and mutations
  const { data: allTags = [] } = useAllTagsQuery();
  const addTagMutation = useAddTagMutation(projectId, env.id);
  const removeTagMutation = useRemoveTagMutation(projectId, env.id);

  const currentTagIds = new Set(
    (env.environment_tags ?? []).map((et) => et.tag.id),
  );
  const availableToAdd = allTags.filter((t) => !currentTagIds.has(t.id));

  // Backup and scan mutations
  const backupMutation = useBackupMutation();
  const pluginScanMutation = usePluginScanMutation();

  function triggerBackup() {
    backupMutation.mutate(env.id);
  }

  function triggerScan() {
    pluginScanMutation.mutate(env.id);
  }

  return (
    <Card className="flex flex-col border-border/75 hover:border-border transition-[border-color,box-shadow] duration-200 shadow-2xs hover:shadow-md bg-card">
      {isProvisioning && (
        <div className="px-4 py-2 bg-info/10 border-b border-info/25 flex items-center gap-2 text-sm text-info rounded-t-lg">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          <span className="flex-1">
            {job.status === "queued"
              ? `${operationLabel} queued…`
              : `${operationLabel} in progress${job.progress ? ` — ${job.progress}%` : "…"}`}
          </span>
        </div>
      )}
      {isProvisionFailed && (
        <div className="px-4 py-2 bg-destructive/10 border-b border-destructive/25 flex items-start gap-2 text-sm text-destructive rounded-t-lg">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span className="flex-1 line-clamp-2">
            Environment job failed
            {job.last_error ? `: ${job.last_error}` : ""}.
          </span>
          <a href="/activity" className="shrink-0 underline whitespace-nowrap">
            View logs
          </a>
        </div>
      )}
      <CardHeader className="pb-3 border-b border-border/45">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <StatusBadge status={env.type} className="text-xs font-mono" />
              <StatusBadge status={env.server.status} className="text-xs" />
              {env.php_version && (
                <Badge
                  variant="secondary"
                  className="text-[11px] font-mono px-1.5 py-0"
                >
                  PHP {env.php_version}
                </Badge>
              )}
            </div>
            <a
              href={env.url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm font-semibold text-foreground hover:text-primary hover:underline truncate inline-flex items-center gap-1.5 max-w-full"
            >
              <span className="truncate">
                {env.url.replace(/^https?:\/\//, "").replace(/\/+$/, "")}
              </span>
              <ExternalLink className="h-3 w-3 shrink-0 opacity-65" />
            </a>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-muted-foreground hover:text-foreground"
              onClick={() => onEdit(env)}
              title="Edit environment"
              aria-label={`Edit ${env.type} environment`}
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-muted-foreground hover:text-destructive"
              onClick={() => onDelete(env)}
              title="Delete environment"
              aria-label={`Delete ${env.type} environment`}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-2.5 flex-1">
        <div className="flex items-start gap-2 text-sm">
          <Server className="h-3.5 w-3.5 mt-0.5 shrink-0 text-muted-foreground" />
          <div>
            <p className="font-medium leading-none">{env.server.name}</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              {env.server.ip_address}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-sm">
          <Globe className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <a
            href={env.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary hover:underline truncate flex items-center gap-1"
          >
            {env.url}
            <ExternalLink className="h-3 w-3 shrink-0" />
          </a>
        </div>

        <div className="flex items-center gap-2 text-sm min-w-0">
          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <code className="text-xs bg-muted px-1.5 py-0.5 rounded truncate flex-1 min-w-0">
            {env.root_path}
          </code>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
            onClick={copyRootPath}
            aria-label="Copy root path"
            title="Copy root path"
          >
            {copiedPath ? (
              <Check className="h-3 w-3 text-success" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
          </Button>
        </div>

        {env.backup_path && (
          <div className="flex items-center gap-2 text-sm">
            <HardDrive className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <code className="text-xs bg-muted px-1.5 py-0.5 rounded truncate max-w-full">
              {env.backup_path}
            </code>
          </div>
        )}

        <DbCredentialsSection projectId={projectId} envId={env.id} />

        <WpUsersSection projectId={projectId} envId={env.id} />

        {/* Tags */}
        {((env.environment_tags && env.environment_tags.length > 0) ||
          allTags.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {(env.environment_tags ?? []).map((et) => (
              <span
                key={et.tag.id}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border"
                style={
                  et.tag.color
                    ? { borderColor: et.tag.color, color: et.tag.color }
                    : undefined
                }
              >
                {et.tag.name}
                <button
                  type="button"
                  onClick={() => removeTagMutation.mutate(et.tag.id)}
                  className="hover:opacity-70 transition-opacity leading-none"
                  aria-label={`Remove tag ${et.tag.name}`}
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            ))}
            {availableToAdd.length > 0 &&
              (showAddTag ? (
                <Select
                  onValueChange={(v) => {
                    addTagMutation.mutate(Number(v));
                    setShowAddTag(false);
                  }}
                >
                  <SelectTrigger className="h-8 text-xs w-36">
                    <SelectValue placeholder="Add tag…" />
                  </SelectTrigger>
                  <SelectContent>
                    {availableToAdd.map((t) => (
                      <SelectItem key={t.id} value={String(t.id)}>
                        {t.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowAddTag(true)}
                  className="inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground border border-dashed rounded-full px-2 py-0.5 transition-colors"
                >
                  <Plus className="h-2.5 w-2.5" />
                  Tag
                </button>
              ))}
          </div>
        )}

        <div className="flex items-center gap-2 pt-3 mt-auto border-t border-border/40">
          <Button
            variant="outline"
            size="sm"
            className="flex-1 text-xs h-8 hover:bg-muted/80 shadow-xs"
            disabled={backupMutation.isPending}
            onClick={triggerBackup}
            title="Create a full backup of this environment"
          >
            {backupMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
            ) : (
              <HardDrive className="h-3.5 w-3.5 mr-1.5 text-muted-foreground" />
            )}
            Backup
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="flex-1 text-xs h-8 hover:bg-muted/80 shadow-xs"
            disabled={pluginScanMutation.isPending}
            onClick={triggerScan}
            title="Scan WordPress plugins"
          >
            {pluginScanMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
            ) : (
              <ScanLine className="h-3.5 w-3.5 mr-1.5 text-muted-foreground" />
            )}
            Scan
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-8 w-8 shrink-0 hover:bg-muted/80"
            disabled={detectingPhp}
            onClick={() => void detectPhpVersion()}
            title="Detect remote PHP version"
            aria-label={`Detect PHP version for ${env.type}`}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-muted-foreground ${detectingPhp ? "animate-spin" : ""}`}
            />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
