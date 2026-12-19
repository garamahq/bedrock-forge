import { Plugin, PluginScan, PluginScanOutput } from "./types";

export function parseScanPlugins(scan: PluginScan | undefined): {
  isBedrock: boolean;
  plugins: Plugin[];
  muPlugins: Plugin[];
} {
  if (!scan) return { isBedrock: false, plugins: [], muPlugins: [] };
  if (Array.isArray(scan.plugins)) {
    return {
      isBedrock: false,
      plugins: scan.plugins as Plugin[],
      muPlugins: [],
    };
  }
  const output = scan.plugins as PluginScanOutput;
  const all = Array.isArray(output.plugins) ? output.plugins : [];
  return {
    isBedrock: output.is_bedrock ?? false,
    plugins: all.filter((p) => !p.is_mu_plugin),
    muPlugins: all.filter((p) => !!p.is_mu_plugin),
  };
}

export type PluginConfirmAction =
  | "update"
  | "remove"
  | "updateAll"
  | "activate"
  | "deactivate"
  | "migrate"
  | "bulk-activate"
  | "bulk-deactivate"
  | "bulk-update"
  | "bulk-remove";

export function resolvePluginConfirmMeta(
  action: PluginConfirmAction | null,
  slug: string | null,
  selectedCount: number,
): { title: string; description: string } {
  switch (action) {
    case "updateAll":
      return {
        title: "Update All Composer Plugins",
        description:
          "This will run `composer update` to update all plugins to their latest versions according to your composer.json constraints.",
      };
    case "bulk-activate":
      return {
        title: `Bulk Activate Plugins (${selectedCount})`,
        description: `This will activate ${selectedCount} selected plugins in your WordPress installation.`,
      };
    case "bulk-deactivate":
      return {
        title: `Bulk Deactivate Plugins (${selectedCount})`,
        description: `This will deactivate ${selectedCount} selected plugins in your WordPress installation.`,
      };
    case "bulk-update":
      return {
        title: `Bulk Update Plugins (${selectedCount})`,
        description:
          "This will update the selected plugins that have available updates according to your composer.json constraints.",
      };
    case "bulk-remove":
      return {
        title: `Bulk Delete Plugins (${selectedCount})`,
        description: `This will permanently delete the selected ${selectedCount} plugins from your environment.`,
      };
    case "update":
      return {
        title: `Update Plugin: ${slug}`,
        description: `This will update ${slug} to the latest available version for its source.`,
      };
    case "remove":
      return {
        title: `Remove Plugin: ${slug}`,
        description: `This will permanently delete ${slug} files and remove it from your environment.`,
      };
    case "activate":
      return {
        title: `Activate Plugin: ${slug}`,
        description: `This will activate the plugin ${slug} in your WordPress installation.`,
      };
    case "deactivate":
      return {
        title: `Deactivate Plugin: ${slug}`,
        description: `This will deactivate the plugin ${slug} in your WordPress installation.`,
      };
    case "migrate":
    default:
      return {
        title: `Migrate to Composer: ${slug}`,
        description: `This will convert ${slug} into a composer-managed dependency. A backup of the directory will be kept during the process.`,
      };
  }
}

export function customPluginRepoHref(repoUrl: string) {
  const sshMatch = repoUrl.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
  if (sshMatch) {
    return `https://${sshMatch[1]}/${sshMatch[2]}`;
  }
  return repoUrl.replace(/\.git$/, "");
}
