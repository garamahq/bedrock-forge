import { useState } from "react";
import { CustomPluginsSettings } from "../custom-plugins/CustomPluginsSettings";
import { InstalledPluginsInventory } from "./components/InstalledPluginsInventory";

export function PluginsTab() {
  const [subView, setSubView] = useState<"catalog" | "installed">("catalog");

  return (
    <div className="space-y-4">
      <div
        role="group"
        aria-label="Plugin catalog sections"
        className="inline-flex items-center gap-1 rounded-lg border border-border/60 bg-muted/40 p-1"
      >
        {(
          [
            { id: "catalog", label: "Custom Catalog" },
            { id: "installed", label: "Installed Plugins" },
          ] as const
        ).map((item) => {
          const active = subView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => setSubView(item.id)}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                active
                  ? "bg-background text-primary shadow-2xs border border-border/60"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {subView === "catalog" ? (
        <div className="border rounded-lg p-4 bg-card">
          <CustomPluginsSettings />
        </div>
      ) : (
        <InstalledPluginsInventory />
      )}
    </div>
  );
}
