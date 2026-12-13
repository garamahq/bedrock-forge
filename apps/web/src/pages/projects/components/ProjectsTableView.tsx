import React from "react";
import { Link } from "react-router-dom";
import {
  Archive,
  ExternalLink,
  HardDrive,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { DataTable, type Column } from "@/components/crud";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { StatusBadge } from "@/components/ui/status-badge";
import { ProjectMonogram } from "@/components/ProjectMonogram";
import type { Project } from "../types";
import { formatRelativeBackupTime, ProjectMonitorDot } from "./ProjectCard";

interface ProjectsTableViewProps {
  projects: Project[];
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  isAdmin: boolean;
  selectedIds: number[];
  onSelectionChange: (ids: number[]) => void;
  onEdit: (project: Project) => void;
  onDelete: (project: Project) => void;
  onArchive: (project: Project) => void;
  onRestore: (project: Project) => void;
  onBackupNow: (envId: number) => void;
}

export function ProjectsTableView({
  projects,
  isLoading,
  isError,
  onRetry,
  isAdmin,
  selectedIds,
  onSelectionChange,
  onEdit,
  onDelete,
  onArchive,
  onRestore,
  onBackupNow,
}: ProjectsTableViewProps): React.ReactElement {
  const columns: Column<Project>[] = [
    {
      id: "project",
      header: "Project",
      render: (p) => (
        <div className="flex items-center gap-2.5 min-w-0">
          <ProjectMonogram name={p.name} size="sm" />
          <div className="min-w-0">
            <Link
              to={`/projects/${p.id}`}
              className="font-semibold text-sm text-foreground hover:text-primary hover:underline block truncate"
            >
              {p.name}
            </Link>
            <span className="text-xs text-muted-foreground block truncate">
              {p.client.name}
            </span>
          </div>
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      render: (p) => (
        <StatusBadge
          status={
            p.status === "active"
              ? "online"
              : p.status === "archived"
                ? "archived"
                : "warning"
          }
          label={p.status}
          className="text-xs"
        />
      ),
    },
    {
      id: "environments",
      header: "Environments",
      render: (p) => (
        <div className="space-y-1">
          {p.environments.map((env) => (
            <div key={env.id} className="flex items-center gap-2 text-xs">
              <ProjectMonitorDot env={env} />
              <Badge
                variant="outline"
                className="text-xs px-1.5 py-0 capitalize shrink-0"
              >
                {env.type}
              </Badge>
              {env.php_version && (
                <Badge
                  variant="secondary"
                  className="text-[11px] font-mono px-1.5 py-0 shrink-0"
                >
                  PHP {env.php_version}
                </Badge>
              )}
              <a
                href={env.url}
                target="_blank"
                rel="noreferrer"
                className="text-primary hover:underline truncate max-w-[200px] inline-flex items-center gap-1"
              >
                <span className="truncate">
                  {env.url.replace(/^https?:\/\//, "")}
                </span>
                <ExternalLink className="h-3 w-3 shrink-0 opacity-65" />
              </a>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-muted-foreground hover:text-primary shrink-0"
                aria-label={`Backup ${env.type} environment now`}
                title={`Backup ${env.type} now`}
                onClick={() => onBackupNow(env.id)}
              >
                <HardDrive className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </div>
      ),
    },
    {
      id: "backups",
      header: "Latest Backup",
      render: (p) => {
        const latest = p.environments
          .map((e) => e.backups[0])
          .filter((b): b is { created_at: string; status: string } => Boolean(b))
          .sort(
            (a, b) =>
              new Date(b.created_at).getTime() -
              new Date(a.created_at).getTime(),
          )[0];

        if (!latest) {
          return (
            <span className="text-xs text-warning font-medium">No backup</span>
          );
        }
        return (
          <span className="text-xs text-muted-foreground tabular-nums">
            {formatRelativeBackupTime(latest.created_at)}
          </span>
        );
      },
    },
  ];

  return (
    <DataTable
      tableId="projects-table"
      columns={columns}
      data={projects}
      isLoading={isLoading}
      isError={isError}
      onRetry={onRetry}
      rowKey={(p) => p.id}
      selectedIds={isAdmin ? selectedIds : undefined}
      onSelectionChange={
        isAdmin ? (ids) => onSelectionChange(ids.map(Number)) : undefined
      }
      emptyMessage="No projects found."
      renderActions={(project) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              aria-label={`Actions for ${project.name}`}
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => onEdit(project)}>
              <Pencil className="h-4 w-4 mr-2" />
              Edit
            </DropdownMenuItem>
            {project.status === "archived" ? (
              <DropdownMenuItem
                className="text-success focus:text-success font-medium"
                onClick={() => onRestore(project)}
              >
                <RotateCcw className="h-4 w-4 mr-2" />
                Restore Archive
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem
                className="text-warning focus:text-warning font-medium"
                onClick={() => onArchive(project)}
              >
                <Archive className="h-4 w-4 mr-2" />
                Archive Project
              </DropdownMenuItem>
            )}
            {isAdmin && (
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onClick={() => onDelete(project)}
              >
                <Trash2 className="h-4 w-4 mr-2" />
                Delete
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    />
  );
}
