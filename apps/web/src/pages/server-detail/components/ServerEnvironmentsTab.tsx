import React from "react";
import { Link } from "react-router-dom";
import { ExternalLink, FolderKanban, Globe } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ProjectMonogram } from "@/components/ProjectMonogram";
import type { ServerEnvironment } from "../types";

const ENV_TYPE_VARIANT: Record<string, "default" | "secondary" | "outline"> = {
  production: "default",
  staging: "secondary",
  development: "outline",
};

export function ServerEnvironmentsTab({
  environments,
}: {
  environments: ServerEnvironment[];
}): React.ReactElement {
  const envsByProject = environments.reduce<
    Record<
      number,
      { project: ServerEnvironment["project"]; envs: ServerEnvironment[] }
    >
  >((acc, env) => {
    const pid = env.project.id;
    if (!acc[pid]) acc[pid] = { project: env.project, envs: [] };
    acc[pid].envs.push(env);
    return acc;
  }, {});

  if (environments.length === 0) {
    return (
      <div className="border rounded-lg p-8 text-center text-muted-foreground">
        <FolderKanban className="h-8 w-8 mx-auto mb-3 opacity-50" />
        <p className="font-medium">No environments</p>
        <p className="text-sm mt-1">
          No environments are deployed on this server yet.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {Object.values(envsByProject).map(({ project, envs }) => (
        <div key={project.id} className="rounded-xl border border-border/75 bg-card overflow-hidden shadow-2xs">
          <div className="bg-muted/40 px-4 py-2.5 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ProjectMonogram name={project.name} size="sm" />
              <Link
                to={`/projects/${project.id}`}
                className="font-medium text-sm hover:text-primary transition-colors"
              >
                {project.name}
              </Link>
              <span className="text-muted-foreground text-xs">
                · {project.client.name}
              </span>
            </div>
            <Badge variant="outline" className="text-xs">
              {envs.length} env{envs.length !== 1 ? "s" : ""}
            </Badge>
          </div>
          <div className="divide-y">
            {envs.map((env) => (
              <div
                key={env.id}
                className="px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-4"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Badge
                    variant={ENV_TYPE_VARIANT[env.type] ?? "secondary"}
                    className="shrink-0 capitalize"
                  >
                    {env.type}
                  </Badge>
                  {env.url && (
                    <a
                      href={env.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm text-muted-foreground hover:text-primary transition-colors flex items-center gap-1 min-w-0 truncate"
                    >
                      <Globe className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{env.url}</span>
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  )}
                </div>
                <code className="text-xs text-muted-foreground font-mono truncate max-w-none sm:max-w-xs">
                  {env.root_path}
                </code>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
