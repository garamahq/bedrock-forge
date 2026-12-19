import {
  Package,
  ExternalLink,
  ListChecks,
  RefreshCw,
  RotateCcw,
  Pencil,
  Trash2,
} from "lucide-react";
import { ActionIconButton } from "@/components/ui/action-icon-button";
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
              <th className="text-left px-5 py-3 font-medium text-xs text-muted-foreground">
                Asset Details
              </th>
              <th className="text-left px-5 py-3 font-medium text-xs text-muted-foreground">
                Repository
              </th>
              <th className="text-left px-5 py-3 font-medium text-xs text-muted-foreground">
                Path
              </th>
              <th className="text-left px-5 py-3 font-medium text-xs text-muted-foreground">
                Version Status
              </th>
              <th className="text-center px-5 py-3 font-medium text-xs text-muted-foreground">
                Usage
              </th>
              <th className="w-20 px-5 py-3" />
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
                            className="text-xs px-1.5 capitalize font-medium text-muted-foreground"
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
                    <code className="text-xs bg-muted px-1.5 py-0.5 rounded text-muted-foreground">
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
                          className="text-xs"
                        />
                        <p className="text-xs text-muted-foreground">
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
                          className="text-xs"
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
                      <span className="text-xs font-medium">Sites</span>
                    </div>
                  </td>

                  {/* Actions */}
                  <td className="px-5 py-4">
                    <div className="flex items-center justify-end gap-0.5">
                      <ActionIconButton
                        icon={ListChecks}
                        label={`View inventory for ${p.name}`}
                        tooltip="View per-environment inventory"
                        tone="primary"
                        onClick={() => onViewInventory(p)}
                      />
                      <ActionIconButton
                        icon={RefreshCw}
                        label={`Check updates for ${p.name}`}
                        tooltip="Check GitHub for latest version"
                        loading={isCheckingThis}
                        disabled={checkVersionsMutation.isPending}
                        onClick={() => checkVersionsMutation.mutate(p.id)}
                      />
                      <ActionIconButton
                        icon={RotateCcw}
                        label={`Push update for ${p.name}`}
                        tooltip="Push update to all installed sites"
                        tone="primary"
                        disabled={
                          updateInstalledMutation.isPending ||
                          (p.inventory_summary?.installed ??
                            p._count.environment_plugins) === 0
                        }
                        onClick={() => updateInstalledMutation.mutate(p.id)}
                      />
                      <ActionIconButton
                        icon={Pencil}
                        label={`Edit ${p.name}`}
                        tooltip="Edit plugin"
                        onClick={() => onEdit(p)}
                      />
                      <ActionIconButton
                        icon={Trash2}
                        label={`Delete ${p.name}`}
                        tooltip={
                          p._count.environment_plugins > 0
                            ? "Uninstall from all environments first"
                            : "Delete plugin"
                        }
                        tone="destructive"
                        disabled={p._count.environment_plugins > 0}
                        onClick={() => onDelete(p)}
                      />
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
