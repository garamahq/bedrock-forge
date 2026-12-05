import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Globe,
  HardDrive,
  ExternalLink,
  Server,
  FolderKanban,
  CheckCircle2,
  AlertTriangle,
  ArrowUpRight,
  Layers,
  Sparkles,
  RefreshCw,
} from "lucide-react";
import {
  DashboardEnvironment,
  QuickBackupDialog,
} from "./QuickBackupDialog";

interface EnvironmentsQuickGridProps {
  environments: DashboardEnvironment[];
  isLoading?: boolean;
  activeEnvironmentIds?: number[];
}

export function EnvironmentsQuickGrid({
  environments,
  isLoading,
  activeEnvironmentIds = [],
}: EnvironmentsQuickGridProps) {
  const [backupEnvId, setBackupEnvId] = useState<number | null>(null);

  if (isLoading) {
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="h-5 w-44 rounded bg-muted animate-pulse" />
          <div className="h-8 w-24 rounded bg-muted animate-pulse" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-36 rounded-xl border border-border/50 bg-card/50 p-4 animate-pulse"
            />
          ))}
        </div>
      </div>
    );
  }

  if (!environments || environments.length === 0) {
    return null;
  }

  return (
    <>
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
              <Globe className="h-4 w-4 text-primary" />
              Active Environments ({environments.length})
            </h2>
            <p className="text-xs text-muted-foreground">
              Direct access to live sites, backup readiness, and server health
            </p>
          </div>
          <Button asChild variant="ghost" size="sm" className="h-8 text-xs self-start sm:self-auto gap-1">
            <Link to="/projects">
              View all projects <ArrowUpRight className="h-3.5 w-3.5 opacity-70" />
            </Link>
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {environments.map((env) => {
            const isProd = env.type === "production";
            const isStaging = env.type === "staging";
            const isBedrock = env.type === "bedrock";

            return (
              <div
                key={env.id}
                className="group relative flex flex-col justify-between rounded-xl border border-border/60 bg-card/70 p-4 transition-all duration-200 hover:border-primary/40 hover:bg-card hover:shadow-md dark:hover:shadow-primary/5"
              >
                <div className="space-y-3">
                  {/* Header: Project name & Environment Badge */}
                  <div className="flex items-start justify-between gap-2">
                    <Link
                      to={`/projects/${env.project.id}`}
                      className="font-semibold text-sm text-foreground hover:text-primary transition-colors flex items-center gap-1.5 truncate group/title"
                    >
                      <FolderKanban className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover/title:text-primary transition-colors" />
                      <span className="truncate">{env.project.name}</span>
                    </Link>

                    <Badge
                      variant="outline"
                      className={`text-[10px] uppercase font-semibold shrink-0 px-1.5 py-0.5 ${
                        isProd
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                          : isStaging
                            ? "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400"
                            : "border-purple-500/30 bg-purple-500/10 text-purple-600 dark:text-purple-400"
                      }`}
                    >
                      {env.type}
                    </Badge>
                  </div>

                  {/* URL */}
                  <div className="flex items-center gap-1.5 text-xs">
                    <a
                      href={env.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 truncate text-muted-foreground hover:text-foreground transition-colors font-mono text-[11px]"
                      title={env.url}
                    >
                      <span className="truncate">
                        {env.url.replace(/^https?:\/\//, "")}
                      </span>
                      <ExternalLink className="h-2.5 w-2.5 opacity-50 shrink-0" />
                    </a>
                  </div>

                  {/* Meta: Server & Storage */}
                  <div className="space-y-1.5 pt-1 text-[11px] text-muted-foreground border-t border-border/30">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1 truncate">
                        <Server className="h-3 w-3 opacity-60 shrink-0" />
                        <span className="truncate">{env.server.name}</span>
                      </span>

                      {env.google_drive_folder_id ? (
                        <span
                          className="inline-flex items-center gap-1 text-[10px] text-emerald-600 dark:text-emerald-400 font-medium"
                          title="Google Drive backup destination verified"
                        >
                          <CheckCircle2 className="h-3 w-3 shrink-0" />
                          <span>Drive Ready</span>
                        </span>
                      ) : (
                        <span
                          className="inline-flex items-center gap-1 text-[10px] text-amber-600 dark:text-amber-400 font-medium"
                          title="No Google Drive folder assigned"
                        >
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          <span>No Drive</span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Footer Quick Actions */}
                <div className="mt-4 pt-2.5 border-t border-border/40 flex items-center gap-2">
                  {activeEnvironmentIds.includes(env.id) ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs flex-1 gap-1 border-primary/30 bg-primary/5 text-primary cursor-not-allowed opacity-90"
                      disabled
                      title="An operation is currently in progress for this environment"
                    >
                      <RefreshCw className="h-3 w-3 animate-spin text-primary" />
                      In Progress
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs flex-1 gap-1 border-border/60 hover:border-primary/50 hover:bg-primary/5 text-foreground"
                      onClick={() => setBackupEnvId(env.id)}
                    >
                      <HardDrive className="h-3 w-3 text-primary" />
                      Backup
                    </Button>
                  )}
                  <Button
                    asChild
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs flex-1 text-muted-foreground hover:text-foreground"
                  >
                    <Link to={`/projects/${env.project.id}`}>
                      Project
                    </Link>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Target Backup Dialog */}
      {backupEnvId !== null && (
        <QuickBackupDialog
          open={true}
          onOpenChange={(open) => !open && setBackupEnvId(null)}
          environments={environments}
          initialEnvId={backupEnvId}
        />
      )}
    </>
  );
}
