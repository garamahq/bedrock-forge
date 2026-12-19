import { Link } from "react-router-dom";
import {
  ArrowUpCircle,
  CheckCircle2,
  ExternalLink,
  GitBranch,
  Key,
  Loader2,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { ActionIconButton } from "@/components/ui/action-icon-button";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { CustomCatalogRow } from "../types";
import { customPluginRepoHref } from "../utils";

interface GithubCatalogCardProps {
  rows: CustomCatalogRow[];
  githubTokenConfigured?: boolean;
  selectedEnvId: number | null;
  isManaging: boolean;
  isCheckingVersions: boolean;
  isInstalling: boolean;
  isUpdating: boolean;
  isUninstalling: boolean;
  onOpenRegister: () => void;
  onCheckVersions: () => void;
  onInstall: (customPluginId: number) => void;
  onUpdate: (customPluginId: number) => void;
  onUninstall: (customPluginId: number) => void;
  onTogglePlugin: (slug: string, action: "activate" | "deactivate") => void;
}

export function GithubCatalogCard({
  rows,
  githubTokenConfigured,
  selectedEnvId,
  isManaging,
  isCheckingVersions,
  isInstalling,
  isUpdating,
  isUninstalling,
  onOpenRegister,
  onCheckVersions,
  onInstall,
  onUpdate,
  onUninstall,
  onTogglePlugin,
}: GithubCatalogCardProps) {
  return (
    <div id="github-catalog-section" className="border border-border/75 bg-card rounded-xl overflow-hidden shadow-2xs">
      <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-border/60 bg-muted/30">
        <div className="flex items-center gap-2">
          <GitBranch className="h-4 w-4 text-primary" />
          <span className="text-sm font-semibold">GitHub Catalog</span>
          <Badge variant="secondary" className="text-xs tabular-nums">
            {rows.length}
          </Badge>
          {githubTokenConfigured !== undefined && (
            <StatusBadge
              status={githubTokenConfigured ? "ready" : "warning"}
              label={
                githubTokenConfigured ? "Token configured" : "No GitHub token"
              }
            />
          )}
        </div>
        <span className="text-xs text-muted-foreground">
          Installs &amp; updates deploy the latest GitHub Release tag
        </span>
        <div className="flex flex-wrap items-center gap-1.5 ml-auto">
          <Button
            size="sm"
            variant="outline"
            className="px-2.5 text-xs gap-1.5"
            asChild
          >
            <Link to="/settings/integrations?subtab=github">
              <Key className="h-3.5 w-3.5" />
              GitHub Token
            </Link>
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="px-2.5 text-xs gap-1.5"
            onClick={onOpenRegister}
          >
            <Plus className="h-3.5 w-3.5" />
            Register GitHub Plugin
          </Button>
          {rows.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              className="px-2.5 text-xs gap-1.5"
              onClick={onCheckVersions}
              disabled={!selectedEnvId || isManaging || isCheckingVersions}
            >
              {isCheckingVersions ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Check versions
            </Button>
          )}
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="px-4 py-6 text-center text-xs text-muted-foreground space-y-2">
          <p>
            No GitHub plugins registered yet. Use{" "}
            <strong className="text-foreground">Link GitHub</strong> on any
            manual plugin above (e.g.{" "}
            <code className="font-mono text-foreground">mis-booking-system</code>
            ) or click{" "}
            <strong className="text-foreground">Register GitHub Plugin</strong>{" "}
            to deploy its latest Release onto this environment.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/30">
              <tr>
                <th className="text-left px-4 py-2.5 font-medium text-xs">
                  Plugin
                </th>
                <th className="text-left px-4 py-2.5 font-medium text-xs">
                  Repository
                </th>
                <th className="text-left px-4 py-2.5 font-medium text-xs">
                  Status
                </th>
                <th className="text-left px-4 py-2.5 font-medium text-xs">
                  Version
                </th>
                <th className="text-left px-4 py-2.5 font-medium text-xs">
                  Latest Release
                </th>
                <th className="w-64 px-4 py-2.5 font-medium text-xs text-right">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((row) => (
                <tr key={row.catalog.id} className="hover:bg-muted/10">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{row.catalog.name}</span>
                      <Badge
                        variant="outline"
                        className="text-xs capitalize"
                      >
                        {row.catalog.type}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground font-mono">
                      {row.catalog.slug}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    <a
                      href={customPluginRepoHref(row.catalog.repo_url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 max-w-72 truncate hover:text-primary"
                      title={row.catalog.repo_url}
                    >
                      <span className="truncate">{row.catalog.repo_url}</span>
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                    <p className="font-mono text-xs text-muted-foreground/85">
                      path: {row.catalog.repo_path || "."}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge
                      status={
                        row.statusTone === "success"
                          ? "ready"
                          : row.statusTone === "warning"
                            ? "warning"
                            : "inactive"
                      }
                      label={row.statusLabel}
                      className="text-xs"
                    />
                  </td>
                  <td className="px-4 py-3 text-xs font-mono text-muted-foreground">
                    {row.installedVersion ?? "—"}
                  </td>
                  <td className="px-4 py-3">
                    {row.updateAvailable ? (
                      <span className="flex items-center gap-1 text-warning text-xs font-medium font-mono">
                        <ArrowUpCircle className="h-3.5 w-3.5 shrink-0" />
                        {row.latestVersion}
                      </span>
                    ) : row.latestVersion ? (
                      <span className="flex items-center gap-1 text-success text-xs font-mono">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        {row.latestVersion}
                      </span>
                    ) : row.installedVersion ? (
                      <span className="text-xs text-muted-foreground">
                        Click Check versions
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex flex-wrap items-center justify-end gap-0.5">
                      {row.scanned &&
                        row.catalog.type === "plugin" &&
                        (row.scanned.status === "active" ? (
                          <ActionIconButton
                            size="xs"
                            icon={Power}
                            label={`Deactivate ${row.catalog.name}`}
                            tooltip="Deactivate plugin"
                            tone="warning"
                            disabled={isManaging}
                            onClick={() =>
                              onTogglePlugin(row.catalog.slug, "deactivate")
                            }
                          />
                        ) : (
                          <ActionIconButton
                            size="xs"
                            icon={Power}
                            label={`Activate ${row.catalog.name}`}
                            tooltip="Activate plugin"
                            tone="success"
                            disabled={isManaging}
                            onClick={() =>
                              onTogglePlugin(row.catalog.slug, "activate")
                            }
                          />
                        ))}
                      {!row.entry && !row.scanned ? (
                        <ActionIconButton
                          size="xs"
                          icon={Plus}
                          label={`Install ${row.catalog.name} release`}
                          tooltip="Install release"
                          tone="primary"
                          disabled={isManaging || isInstalling}
                          onClick={() => onInstall(row.catalog.id)}
                        />
                      ) : (
                        <ActionIconButton
                          size="xs"
                          icon={RotateCcw}
                          label={
                            row.updateAvailable
                              ? `Update ${row.catalog.name} to ${row.latestVersion}`
                              : !row.entry && row.scanned
                                ? `Deploy latest release of ${row.catalog.name}`
                                : `Re-deploy ${row.catalog.name}`
                          }
                          tooltip={
                            row.updateAvailable
                              ? `Update to ${row.latestVersion}`
                              : !row.entry && row.scanned
                                ? "Deploy latest release"
                                : "Re-deploy release"
                          }
                          tone={row.updateAvailable ? "warning" : "primary"}
                          disabled={isManaging || isUpdating}
                          onClick={() => onUpdate(row.catalog.id)}
                        />
                      )}
                      {(row.entry || row.scanned) && (
                        <ActionIconButton
                          size="xs"
                          icon={Trash2}
                          label={`Remove ${row.catalog.name}`}
                          tooltip="Remove custom plugin from this environment"
                          tone="destructive"
                          disabled={isManaging || isUninstalling}
                          onClick={() => onUninstall(row.catalog.id)}
                        />
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
