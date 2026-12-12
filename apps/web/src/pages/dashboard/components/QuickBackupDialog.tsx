import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api } from "@/lib/api-client";
import { toast } from "@/hooks/use-toast";
import { showEnhancedErrorToast } from "@/lib/error-explanation";
import {
  HardDrive,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
} from "lucide-react";
import { Link } from "react-router-dom";

export interface DashboardEnvironment {
  id: number;
  type: string;
  url: string;
  php_version?: string | null;
  google_drive_folder_id: string | null;
  project: { id: number; name: string };
  server: { name: string };
}

interface QuickBackupDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  environments: DashboardEnvironment[];
  initialEnvId?: number;
}

const BACKUP_TYPES = [
  { value: "full", label: "Full (Files + Database)" },
  { value: "db_only", label: "Database Only (.sql)" },
  { value: "files_only", label: "Files Only (.tar.gz)" },
];

export function QuickBackupDialog({
  open,
  onOpenChange,
  environments,
  initialEnvId,
}: QuickBackupDialogProps) {
  const queryClient = useQueryClient();
  const [selectedEnvId, setSelectedEnvId] = useState<number | null>(
    initialEnvId ?? (environments[0]?.id ?? null),
  );
  const [backupType, setBackupType] = useState<string>("full");

  useEffect(() => {
    if (open) {
      setSelectedEnvId(initialEnvId ?? (environments[0]?.id ?? null));
    }
  }, [open, initialEnvId, environments]);

  // Keep selected env synced if initialEnvId changes
  const activeEnv =
    environments.find((e) => e.id === selectedEnvId) ?? environments[0];

  const createMutation = useMutation({
    mutationFn: () => {
      if (!activeEnv) throw new Error("Please select an environment");
      return api.post<{
        jobExecutionId: number;
        bullJobId?: string;
        backupId: number;
      }>("/backups/create", {
        environmentId: activeEnv.id,
        type: backupType,
      });
    },
    onSuccess: (res) => {
      onOpenChange(false);
      void queryClient.invalidateQueries({ queryKey: ["dashboard-summary"] });
      void queryClient.invalidateQueries({
        queryKey: ["backups", activeEnv?.id],
      });
      toast({
        title: "Backup initiated",
        description: `Backup #${res.backupId} has been enqueued for ${activeEnv?.project.name} (${activeEnv?.type}).`,
      });
    },
    onError: (err: unknown) => {
      showEnhancedErrorToast(err, "Backup failed to start");
    },
  });

  const missingFolder = activeEnv && !activeEnv.google_drive_folder_id;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="h-9 w-9 rounded-lg bg-primary/10 flex items-center justify-center text-primary">
              <HardDrive className="h-5 w-5" />
            </div>
            <div>
              <DialogTitle>Create Backup</DialogTitle>
              <DialogDescription>
                Initiate an immediate backup for any environment.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Environment Selector */}
          <div className="space-y-1.5">
            <Label htmlFor="env-select" className="text-xs font-semibold">
              Target Environment
            </Label>
            <Select
              value={activeEnv?.id ? String(activeEnv.id) : ""}
              onValueChange={(val) => setSelectedEnvId(Number(val))}
            >
              <SelectTrigger id="env-select" className="w-full">
                <SelectValue placeholder="Choose environment…" />
              </SelectTrigger>
              <SelectContent>
                {environments.map((env) => (
                  <SelectItem key={env.id} value={String(env.id)}>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-foreground">
                        {env.project.name}
                      </span>
                      <span className="text-xs text-muted-foreground capitalize">
                        ({env.type})
                      </span>
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Backup Type Selector */}
          <div className="space-y-1.5">
            <Label htmlFor="type-select" className="text-xs font-semibold">
              Backup Scope
            </Label>
            <Select value={backupType} onValueChange={setBackupType}>
              <SelectTrigger id="type-select" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BACKUP_TYPES.map((t) => (
                  <SelectItem key={t.value} value={t.value}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Google Drive Status Verification */}
          {activeEnv && (
            <div className="pt-1">
              {missingFolder ? (
                <div className="rounded-lg border border-warning/30 bg-warning/10 p-3 text-foreground text-xs space-y-1.5">
                  <div className="flex items-center gap-1.5 font-semibold text-warning">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>Google Drive storage not configured</span>
                  </div>
                  <p className="text-muted-foreground leading-relaxed">
                    This environment does not have a Google Drive folder ID
                    configured. Backups require an off-site destination.
                  </p>
                  <Button
                    asChild
                    variant="link"
                    size="sm"
                    className="h-auto p-0 text-xs text-warning font-medium inline-flex items-center gap-1"
                  >
                    <Link
                      to={`/projects/${activeEnv.project.id}?tab=environments`}
                    >
                      Configure Environment in Project
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  </Button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-xs text-success bg-success/10 px-2.5 py-1.5 rounded-lg border border-success/25">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Off-site destination folder verified:{" "}
                    <code className="font-mono text-xs opacity-90">
                      {activeEnv.google_drive_folder_id}
                    </code>
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={createMutation.isPending}
          >
            Cancel
          </Button>
          <Button
            onClick={() => createMutation.mutate()}
            disabled={createMutation.isPending || !activeEnv || !!missingFolder}
          >
            {createMutation.isPending ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                Starting…
              </>
            ) : (
              "Start Backup"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
