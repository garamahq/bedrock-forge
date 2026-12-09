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
    <div className="border rounded-lg overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-2.5 border-b bg-muted/20">
        <span className="text-sm font-medium">Must-Use Plugins</span>
        <Badge variant="secondary" className="text-xs">
          {plugins.length}
        </Badge>
        <span className="text-xs text-muted-foreground">
          (mu-plugins — auto-loaded, not manageable via composer)
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/30">
            <tr>
              <th className="text-left px-4 py-2.5 font-medium text-xs">
                Plugin
              </th>
              <th className="text-left px-4 py-2.5 font-medium text-xs">
                Version
              </th>
              <th className="text-left px-4 py-2.5 font-medium text-xs">
                Author
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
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
