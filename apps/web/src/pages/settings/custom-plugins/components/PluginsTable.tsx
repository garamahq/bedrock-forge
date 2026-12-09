import {
  Package,
  ExternalLink,
  ListChecks,
  RefreshCw,
  RotateCcw,
  Pencil,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge as UiBadge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { customPluginRepoHref } from "@/pages/project-detail/plugins/utils";
import { CustomPlugin } from "../types";
import { useCheckPluginVersions, useUpdateInstalledPlugins } from "../hooks";

export function PluginsTable({
  plugins,
  onViewInventory,
  onEdit,
  onDelete,
}: {
  plugins: CustomPlugin[];
  onViewInventory: (plugin: CustomPlugin) => void;
  onEdit: (plugin: CustomPlugin) => void;
  onDelete: (plugin: CustomPlugin) => void;
}) {
  const checkVersionsMutation = useCheckPluginVersions();
  const updateInstalledMutation = useUpdateInstalledPlugins();

  return (
    <div className="border rounded-xl overflow-hidden bg-card shadow-sm">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-muted/50 border-b">
              <th className="text-left px-5 py-4 font-bold uppercase tracking-wider text-[10px] text-muted-foreground">
                Asset Details
              </th>
              <th className="text-left px-5 py-4 font-bold uppercase tracking-wider text-[10px] text-muted-foreground">
                Repository
              </th>
              <th className="text-left px-5 py-4 font-bold uppercase tracking-wider text-[10px] text-muted-foreground">
                Path
              </th>
              <th className="text-left px-5 py-4 font-bold uppercase tracking-wider text-[10px] text-muted-foreground">
                Version Status
              </th>
              <th className="text-center px-5 py-4 font-bold uppercase tracking-wider text-[10px] text-muted-foreground">
                Usage
              </th>
              <th className="w-20 px-5 py-4" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {plugins.map((p) => {
              const isCheckingThis =
                checkVersionsMutation.isPending &&
                checkVersionsMutation.variables === p.id;
              const outdated = (p.inventory_summary?.outdated ?? 0) > 0;

              return (
                <tr key={p.id} className="hover:bg-muted/30 transition-colors">
                  {/* Name / slug */}
                  <td className="px-5 py-4">
                    <div className="flex items-center gap-2.5">
                      <div className="p-1.5 bg-muted rounded-lg">
                        <Package className="h-4 w-4 text-primary/70" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold">{p.name}</span>
                          <UiBadge
                            variant="outline"
                            className="text-[10px] px-1.5 uppercase font-bold text-muted-foreground"
                          >
                            {p.type}
                          </UiBadge>
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5 font-mono opacity-80">
                          {p.slug}
                        </p>
                      </div>
                    </div>
                  </td>

                  {/* Repo URL */}
                  <td className="px-5 py-4">
                    <a
                      href={customPluginRepoHref(p.repo_url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 group text-muted-foreground hover:text-primary transition-colors"
                      title={p.repo_url}
                    >
                      <span className="font-mono text-xs max-w-[200px] truncate">
                        {p.repo_url.replace(/^git@github\.com:/, "")}
                      </span>
                      <ExternalLink className="h-3 w-3 shrink-0 opacity-70 group-hover:opacity-100 transition-opacity" />
                    </a>
                  </td>

                  {/* Repo path */}
                  <td className="px-5 py-4">
                    <code className="text-[11px] bg-muted px-1.5 py-0.5 rounded text-muted-foreground">
                      {p.repo_path}
                    </code>
                  </td>

                  {/* Version status — live state from inventory_summary */}
                  <td className="px-5 py-4">
                    {isCheckingThis ? (
                      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <RefreshCw className="h-3 w-3 animate-spin" />
                        Checking GitHub…
                      </span>
                    ) : outdated ? (
                      <div className="space-y-0.5">
                        <StatusBadge
                          status="warning"
                          label={
                            p.latest_version
                              ? `Update: ${p.latest_version}`
                              : "Update available"
                          }
                          className="text-[10px]"
                        />
                        <p className="text-[10px] text-muted-foreground">
                          {p.inventory_summary!.outdated} site
                          {p.inventory_summary!.outdated !== 1 ? "s" : ""}{" "}
                          behind latest
                        </p>
                      </div>
                    ) : (p.inventory_summary?.installed ?? 0) > 0 ||
                      p.latest_version ? (
                      <div className="space-y-0.5">
                        <StatusBadge
                          status="ready"
                          label={p.latest_version ?? "Up to date"}
                          className="text-[10px]"
                        />
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground italic">
                        Run check to verify
                      </span>
                    )}
                  </td>

                  {/* Usage */}
                  <td className="px-5 py-4 text-center">
                    <div className="inline-flex items-center gap-1.5 px-2 py-1 bg-primary/10 text-primary rounded-full border border-primary/20">
                      <span className="text-xs font-bold tabular-nums">
                        {p.inventory_summary?.installed ??
                          p._count.environment_plugins}
                      </span>
                      <span className="text-[10px] font-medium">Sites</span>
                    </div>
                  </td>

                  {/* Actions */}
                  <td className="px-5 py-4">
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 hover:bg-muted"
                        onClick={() => onViewInventory(p)}
                        title="View per-environment inventory"
                        aria-label={`View inventory for ${p.name}`}
                      >
                        <ListChecks className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 hover:bg-muted"
                        onClick={() => checkVersionsMutation.mutate(p.id)}
                        disabled={checkVersionsMutation.isPending}
                        title="Check GitHub for latest version"
                        aria-label={`Check updates for ${p.name}`}
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${isCheckingThis ? "animate-spin" : ""}`}
                        />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 hover:bg-muted"
                        onClick={() => updateInstalledMutation.mutate(p.id)}
                        disabled={
                          updateInstalledMutation.isPending ||
                          (p.inventory_summary?.installed ??
                            p._count.environment_plugins) === 0
                        }
                        title="Push update to all installed sites"
                        aria-label={`Push update for ${p.name}`}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 hover:bg-muted"
                        onClick={() => onEdit(p)}
                        title="Edit plugin"
                        aria-label={`Edit ${p.name}`}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 text-destructive hover:bg-destructive/5 hover:text-destructive"
                        onClick={() => onDelete(p)}
                        disabled={p._count.environment_plugins > 0}
                        title={
                          p._count.environment_plugins > 0
                            ? "Uninstall from all environments first"
                            : "Delete"
                        }
                        aria-label={`Delete ${p.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
