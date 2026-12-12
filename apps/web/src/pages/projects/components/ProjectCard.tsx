import React from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Clock,
  ExternalLink,
  HardDrive,
  Layers,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Server as ServerIcon,
  Trash2,
} from "lucide-react";
import { isMonitorWorking } from "@bedrock-forge/shared";
import { ProjectMonogram } from "@/components/ProjectMonogram";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { StatusBadge } from "@/components/ui/status-badge";
import { cn } from "@/lib/utils";
import type { Project, ProjectEnvironment } from "../types";

export function formatRelativeBackupTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const h = Math.floor(diff / 3_600_000);
  if (h < 1) return `${Math.max(0, Math.floor(diff / 60_000))}m ago`;
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function ProjectMonitorDot({
  env,
}: {
  env: ProjectEnvironment;
}): React.ReactElement {
  const monitor = env.monitors?.[0] ?? null;
  if (!monitor) {
    return (
      <span
        className="inline-flex items-center text-muted-foreground/55 shrink-0"
        title="No monitor"
        role="img"
        aria-label="No monitor configured"
      >
        <Clock className="h-3.5 w-3.5" />
      </span>
    );
  }
  const s = monitor.last_status;
  if (s === null && monitor.last_is_up == null) {
    return (
      <span
        className="inline-flex items-center text-muted-foreground/55 shrink-0"
        title="Pending"
        role="img"
        aria-label="Monitor check pending"
      >
        <Clock className="h-3.5 w-3.5" />
      </span>
    );
  }
  if (isMonitorWorking(monitor)) {
    return (
      <span
        className="inline-flex items-center text-muted-foreground shrink-0"
        title={`Working (HTTP ${s})`}
        role="img"
        aria-label={`Working, HTTP ${s}`}
      >
        <CheckCircle2 className="h-3.5 w-3.5" />
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center text-destructive shrink-0"
      title={
        monitor.last_error
          ? `Down (HTTP ${s} — ${monitor.last_error})`
          : `Down (${s})`
      }
      role="img"
      aria-label={
        monitor.last_error
          ? `Down, HTTP ${s}: ${monitor.last_error}`
          : `Down, HTTP ${s}`
      }
    >
      <AlertCircle className="h-3.5 w-3.5" />
    </span>
  );
}

interface ProjectCardProps {
  project: Project;
  onEdit: () => void;
  onDelete: () => void;
  onArchive: () => void;
  onRestore: () => void;
  onBackupNow: (envId: number) => void;
  selected: boolean;
  onSelect: (val: boolean) => void;
  isAdmin: boolean;
}

export function ProjectCard({
  project,
  onEdit,
  onDelete,
  onArchive,
  onRestore,
  onBackupNow,
  selected,
  onSelect,
  isAdmin,
}: ProjectCardProps): React.ReactElement {
  const navigate = useNavigate();
  const servers = [
    ...new Map(
      project.environments.map((e) => [e.server.id, e.server]),
    ).values(),
  ];

  function handleCardClick(e: React.MouseEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        'a, button, input, select, textarea, [role="checkbox"], [role="menuitem"], [role="button"]',
      )
    ) {
      return;
    }
    navigate(`/projects/${project.id}`);
  }

  return (
    <Card
      onClick={handleCardClick}
      className={cn(
        "group relative cursor-pointer flex flex-col justify-between transition-[border-color,box-shadow] duration-150 hover:border-border hover:shadow-md bg-card border-border/75",
        selected && "border-primary bg-primary/5 ring-1 ring-primary shadow-sm",
      )}
    >
      <CardHeader className="p-4 pb-3">
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            {isAdmin && (
              <Checkbox
                checked={selected}
                onCheckedChange={(v) => onSelect(!!v)}
                aria-label={`Select ${project.name}`}
                className="shrink-0"
              />
            )}
            <ProjectMonogram name={project.name} size="md" />
            <div className="min-w-0 flex-1">
              <Link
                to={`/projects/${project.id}`}
                className="font-semibold text-sm text-foreground hover:text-primary hover:underline truncate block leading-snug focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
              >
                {project.name}
              </Link>
              <p className="text-xs text-muted-foreground mt-0.5 truncate">
                {project.client.name}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <StatusBadge
              status={
                project.status === "active"
                  ? "online"
                  : project.status === "archived"
                    ? "archived"
                    : "warning"
              }
              label={project.status}
              className="text-xs"
            />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity"
                  aria-label={`Actions for ${project.name}`}
                >
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                onClick={(e) => e.stopPropagation()}
              >
                <DropdownMenuItem onClick={onEdit}>
                  <Pencil className="h-4 w-4 mr-2" />
                  Edit
                </DropdownMenuItem>

                {project.status === "archived" ? (
                  <DropdownMenuItem
                    className="text-success focus:text-success font-medium"
                    onClick={onRestore}
                  >
                    <RotateCcw className="h-4 w-4 mr-2" />
                    Restore Archive
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    className="text-warning focus:text-warning font-medium"
                    onClick={onArchive}
                  >
                    <Archive className="h-4 w-4 mr-2" />
                    Archive Project
                  </DropdownMenuItem>
                )}

                {isAdmin && (
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onClick={onDelete}
                  >
                    <Trash2 className="h-4 w-4 mr-2" />
                    Delete
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-4 pt-0 space-y-2.5 flex-1 flex flex-col justify-between">
        <div className="space-y-2">
          {project.environments.map((env) => {
            const lastBackup = env.backups[0];
            return (
              <div
                key={env.id}
                className="rounded-lg border border-border/50 bg-muted/25 px-2.5 py-2 space-y-1.5"
              >
                {/* Row 1: Status + Readable Domain URL + Environment Badge */}
                <div className="flex items-center gap-2 min-w-0">
                  <ProjectMonitorDot env={env} />
                  <a
                    href={env.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs font-medium text-primary hover:underline truncate flex items-center gap-1 flex-1 min-w-0"
                    title={env.url}
                  >
                    <span className="truncate">
                      {env.url.replace(/^https?:\/\//, "")}
                    </span>
                    <ExternalLink className="h-3 w-3 shrink-0 opacity-70" />
                  </a>
                  {env.php_version && (
                    <Badge
                      variant="secondary"
                      className="text-[11px] font-mono px-1.5 py-0 shrink-0"
                    >
                      PHP {env.php_version}
                    </Badge>
                  )}
                  <Badge
                    variant="outline"
                    className="text-xs px-1.5 py-0 shrink-0 capitalize"
                  >
                    {env.type}
                  </Badge>
                </div>

                {/* Row 2: Backup status + Direct quick action */}
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground truncate">
                    {lastBackup ? (
                      <span
                        className="tabular-nums"
                        title={`Last backup: ${lastBackup.status}`}
                      >
                        Backup {formatRelativeBackupTime(lastBackup.created_at)}
                      </span>
                    ) : (
                      <span className="text-warning font-medium">
                        No backup yet
                      </span>
                    )}
                  </span>

                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0 text-muted-foreground hover:text-primary"
                    title={`Backup ${env.type} now`}
                    aria-label={`Backup ${env.type} environment now`}
                    onClick={() => onBackupNow(env.id)}
                  >
                    <HardDrive className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="pt-2 border-t border-border/50 flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5 min-w-0 truncate">
            <ServerIcon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              {servers.length > 0
                ? servers.map((s) => s.name).join(", ")
                : "No servers"}
            </span>
          </span>
          <span className="flex items-center gap-1 shrink-0 tabular-nums">
            <Layers className="h-3.5 w-3.5" />
            {project._count.environments}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
