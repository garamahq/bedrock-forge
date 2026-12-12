import { useMemo, useState } from "react";
import type {
  ExtensionManagement,
  UpdatesCompareItem,
  UpdatesCompareKind,
  UpdatesCompareResponse,
  UpdatesSyncMode,
  VersionDiffStatus,
} from "@bedrock-forge/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  CheckCircle2,
  GitBranch,
  Layers,
  Package,
  Paintbrush,
  Search,
  Sparkles,
} from "lucide-react";

type FilterKind = "all" | "updates" | UpdatesCompareKind;

const STATUS_BADGE: Record<
  VersionDiffStatus,
  { label: string; className: string }
> = {
  source_newer: {
    label: "Newer in Source",
    className: "border-success/40 bg-success/10 text-success",
  },
  source_only: {
    label: "New in Source",
    className: "border-info/40 bg-info/10 text-info",
  },
  differs: {
    label: "Differs",
    className: "border-warning/40 bg-warning/10 text-warning",
  },
  target_newer: {
    label: "Newer in Target",
    className: "border-warning/40 bg-warning/10 text-warning",
  },
  target_only: {
    label: "Target Only",
    className: "border-border bg-muted/60 text-muted-foreground",
  },
  match: {
    label: "Matched",
    className: "border-border/70 bg-muted/40 text-muted-foreground",
  },
};

const MANAGEMENT_LABEL: Record<ExtensionManagement, string> = {
  composer: "Composer",
  monorepo: "Monorepo",
  custom: "Custom / GitHub",
};

function itemKey(item: UpdatesCompareItem): string {
  return `${item.kind}:${item.slug}`;
}

function isActionableStatus(status: VersionDiffStatus): boolean {
  return (
    status === "source_newer" ||
    status === "source_only" ||
    status === "differs"
  );
}

export function VersionCompareTable({
  comparison,
  mode,
  selectedKeys,
  onToggleKey,
  onSelectKeys,
}: {
  comparison: UpdatesCompareResponse;
  mode: UpdatesSyncMode;
  selectedKeys: Set<string>;
  onToggleKey: (key: string, checked: boolean) => void;
  onSelectKeys: (keys: string[]) => void;
}) {
  const [filter, setFilter] = useState<FilterKind>("all");
  const [query, setQuery] = useState("");

  const allItems = useMemo<UpdatesCompareItem[]>(
    () => [comparison.core, ...comparison.plugins, ...comparison.themes],
    [comparison],
  );

  const actionableCount = useMemo(
    () =>
      allItems.filter(
        (item) => item.selectable && isActionableStatus(item.status),
      ).length,
    [allItems],
  );

  const visibleItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allItems.filter((item) => {
      if (filter === "updates" && !isActionableStatus(item.status)) {
        return false;
      }
      if (
        (filter === "core" || filter === "plugin" || filter === "theme") &&
        item.kind !== filter
      ) {
        return false;
      }
      if (q) {
        const hay =
          `${item.name} ${item.slug} ${item.packageName ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allItems, filter, query]);

  const selectableItems = useMemo(
    () => allItems.filter((item) => item.selectable),
    [allItems],
  );

  return (
    <div className="space-y-3">
      {/* Summary & Composer Lock badge strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="gap-1">
            <Layers className="h-3 w-3" />
            Core + {comparison.plugins.length} Plugins +{" "}
            {comparison.themes.length} Themes
          </Badge>
          <Badge
            variant="outline"
            className={cn(
              "gap-1",
              actionableCount > 0
                ? "border-success/40 bg-success/10 text-success"
                : "text-muted-foreground",
            )}
          >
            <Sparkles className="h-3 w-3" />
            {actionableCount} Update{actionableCount === 1 ? "" : "s"} Available
          </Badge>
          <Badge
            variant="outline"
            className={cn(
              "gap-1",
              comparison.composerLockInSync
                ? "border-success/40 bg-success/10 text-success"
                : "border-warning/40 bg-warning/10 text-warning",
            )}
          >
            <GitBranch className="h-3 w-3" />
            {comparison.composerLockInSync
              ? "composer.lock In Sync"
              : "composer.lock Differs"}
          </Badge>
        </div>
        <span className="text-muted-foreground">
          Inspected in {comparison.durationMs}ms
        </span>
      </div>

      {/* Filters & Quick Selection */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["all", `All (${allItems.length})`],
              ["updates", `Updates (${actionableCount})`],
              ["core", "Core"],
              ["plugin", `Plugins (${comparison.plugins.length})`],
              ["theme", `Themes (${comparison.themes.length})`],
            ] as const
          ).map(([val, label]) => (
            <Button
              key={val}
              type="button"
              size="sm"
              variant={filter === val ? "default" : "outline"}
              className="px-2.5 text-xs"
              onClick={() => setFilter(val)}
            >
              {label}
            </Button>
          ))}
        </div>

        <div className="relative w-56">
          <Search className="pointer-events-none h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter packages…"
            className="h-8 pl-8 text-xs"
          />
        </div>
      </div>

      {mode === "selective" ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/75 bg-muted/30 px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-muted-foreground mr-1">
              Quick select:
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="px-2.5 text-xs"
              onClick={() =>
                onSelectKeys(
                  selectableItems
                    .filter((i) => isActionableStatus(i.status))
                    .map(itemKey),
                )
              }
            >
              Updates Only
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="px-2.5 text-xs"
              onClick={() =>
                onSelectKeys(
                  selectableItems
                    .filter((i) => i.kind === "plugin")
                    .map(itemKey),
                )
              }
            >
              All Plugins
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="px-2.5 text-xs"
              onClick={() =>
                onSelectKeys(
                  selectableItems
                    .filter((i) => i.kind === "theme")
                    .map(itemKey),
                )
              }
            >
              All Themes
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="px-2.5 text-xs"
              onClick={() => onSelectKeys(selectableItems.map(itemKey))}
            >
              Select All
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="px-2.5 text-xs"
              onClick={() => onSelectKeys([])}
            >
              Clear
            </Button>
          </div>
          <span className="text-xs text-muted-foreground">
            {selectedKeys.size} selected
          </span>
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-lg border border-primary/25 bg-primary/8 px-3 py-2 text-xs text-foreground">
          <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
          <span>
            Full Composer Lock mode copies Source{" "}
            <code className="font-mono">composer.json</code> &amp;{" "}
            <code className="font-mono">composer.lock</code> and installs exact
            Staging packages. You may still check custom/GitHub items below if
            needed.
          </span>
        </div>
      )}

      {/* Comparison Table */}
      <div className="border rounded-xl overflow-hidden bg-card">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/40">
              <tr>
                <th className="w-10 px-3 py-2.5 text-left" />
                <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground">
                  Package / Extension
                </th>
                <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground">
                  Management
                </th>
                <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground">
                  Source Version
                </th>
                <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground">
                  Target Version
                </th>
                <th className="px-3 py-2.5 text-left text-xs font-medium text-muted-foreground">
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {visibleItems.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-8 text-center text-xs text-muted-foreground"
                  >
                    No items match the current filter.
                  </td>
                </tr>
              ) : (
                visibleItems.map((item) => {
                  const key = itemKey(item);
                  const isCustomInLockfileMode =
                    mode === "lockfile" && item.management !== "custom";
                  const disabled = !item.selectable || isCustomInLockfileMode;
                  const checked =
                    isCustomInLockfileMode && item.selectable
                      ? item.management === "composer" ||
                        item.management === "monorepo"
                      : selectedKeys.has(key);
                  const badge = STATUS_BADGE[item.status];
                  const KindIcon =
                    item.kind === "core"
                      ? Layers
                      : item.kind === "theme"
                        ? Paintbrush
                        : Package;

                  return (
                    <tr
                      key={key}
                      className={cn(
                        "border-b last:border-0 transition-colors",
                        checked && !isCustomInLockfileMode
                          ? "bg-primary/5"
                          : "hover:bg-muted/30",
                      )}
                    >
                      <td className="px-3 py-2.5">
                        <Checkbox
                          aria-label={`Select ${item.name}`}
                          checked={checked}
                          disabled={disabled}
                          onCheckedChange={(val) =>
                            onToggleKey(key, val === true)
                          }
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <KindIcon className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                          <div className="min-w-0">
                            <div className="font-medium text-xs text-foreground truncate">
                              {item.name}
                            </div>
                            <div className="text-xs text-muted-foreground font-mono truncate">
                              {item.packageName ?? item.slug}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <Badge variant="outline" className="text-xs">
                          {MANAGEMENT_LABEL[item.management]}
                        </Badge>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap">
                        {item.sourceVersion ?? item.sourceLockedVersion ?? "—"}
                        {item.sourceConstraint && (
                          <span className="ml-1.5 text-xs text-muted-foreground">
                            ({item.sourceConstraint})
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap">
                        {item.targetVersion ?? item.targetLockedVersion ?? "—"}
                        {item.targetConstraint && (
                          <span className="ml-1.5 text-xs text-muted-foreground">
                            ({item.targetConstraint})
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={cn(
                            "inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium",
                            badge.className,
                          )}
                        >
                          {badge.label}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
