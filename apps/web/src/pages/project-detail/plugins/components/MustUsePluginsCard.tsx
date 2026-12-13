import React from "react";
import { Badge } from "@/components/ui/badge";
import type { Plugin } from "../types";

interface MustUsePluginsCardProps {
  plugins: Plugin[];
}

export function MustUsePluginsCard({
  plugins,
}: MustUsePluginsCardProps): React.ReactElement | null {
  if (plugins.length === 0) return null;

  return (
    <div className="border border-border/75 bg-card rounded-xl overflow-hidden shadow-2xs">
      <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-border/60 bg-muted/30">
        <span className="text-sm font-semibold">Must-Use Plugins</span>
        <Badge variant="secondary" className="text-xs">
          {plugins.length}
        </Badge>
        <span className="text-xs text-muted-foreground">
          mu-plugins — auto-loaded, not managed via Composer
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-border/60 bg-muted/45">
            <tr>
              <th className="text-left px-4 py-2.5 font-semibold text-xs text-muted-foreground">
                Plugin
              </th>
              <th className="text-left px-4 py-2.5 font-semibold text-xs text-muted-foreground">
                Version
              </th>
              <th className="text-left px-4 py-2.5 font-semibold text-xs text-muted-foreground">
                Author
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {plugins.map((p, i) => (
              <tr key={`mu-${p.slug}-${i}`} className="hover:bg-muted/10">
                <td className="px-4 py-2.5">
                  <span className="font-medium">{p.name}</span>
                  <p className="text-xs text-muted-foreground font-mono">
                    {p.slug}
                  </p>
                </td>
                <td className="px-4 py-2.5 text-muted-foreground font-mono text-xs">
                  {p.version}
                </td>
                <td className="px-4 py-2.5 text-muted-foreground text-xs">
                  {p.author ?? "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
