import React from "react";
import { Link } from "react-router-dom";
import {
  Archive,
  ArchiveRestore,
  ExternalLink,
  HardDrive,
  Pencil,
  Trash2,
} from "lucide-react";
import { DataTable, type Column } from "@/components/crud";
import { ActionIconButton } from "@/components/ui/action-icon-button";
import { Badge } from "@/components/ui/badge";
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
                  className="text-xs font-mono px-1.5 py-0 shrink-0"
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
              <ActionIconButton
                icon={HardDrive}
                label={`Backup ${env.type} environment now`}
                tooltip={`Backup ${env.type} now`}
                tone="primary"
                onClick={() => onBackupNow(env.id)}
              />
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
        <div
          className="flex items-center justify-end gap-1"
          onClick={(e) => e.stopPropagation()}
        >
          <ActionIconButton
            icon={Pencil}
            label={`Edit ${project.name}`}
            tooltip="Edit project"
            onClick={() => onEdit(project)}
          />
          {project.status === "archived" ? (
            <ActionIconButton
              icon={ArchiveRestore}
              label={`Restore ${project.name}`}
              tooltip="Restore archive"
              tone="success"
              onClick={() => onRestore(project)}
            />
          ) : (
            <ActionIconButton
              icon={Archive}
              label={`Archive ${project.name}`}
              tooltip="Archive project"
              tone="warning"
              onClick={() => onArchive(project)}
            />
          )}
          {isAdmin && (
            <ActionIconButton
              icon={Trash2}
              label={`Delete ${project.name}`}
              tooltip="Delete project"
              tone="destructive"
              onClick={() => onDelete(project)}
            />
          )}
        </div>
      )}
    />
  );
}
