import React from "react";

interface TooltipPayloadEntry {
  name?: string;
  value?: number | string | null;
  color?: string;
  dataKey?: string | number;
  unit?: string;
}

interface ChartTooltipProps {
  active?: boolean;
  payload?: TooltipPayloadEntry[];
  label?: string | number;
  labelFormatter?: (label: string | number) => string;
  valueFormatter?: (value: number | string, name?: string) => string;
}

/** Shared Recharts tooltip surface matching active light/dark popover tokens. */
export function ChartTooltip({
  active,
  payload,
  label,
  labelFormatter,
  valueFormatter,
}: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;

  const formattedLabel =
    label !== undefined && label !== null
      ? labelFormatter
        ? labelFormatter(label)
        : String(label)
      : null;

  return (
    <div className="min-w-[8rem] rounded-lg border border-border/80 bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg shadow-black/15 dark:shadow-black/45">
      {formattedLabel && (
        <p className="mb-1.5 font-medium text-foreground">{formattedLabel}</p>
      )}
      <div className="space-y-1">
        {payload.map((entry, idx) => {
          const name = entry.name ?? String(entry.dataKey ?? "Value");
          const rawValue = entry.value;
          const displayValue =
            rawValue === null || rawValue === undefined
              ? "—"
              : valueFormatter
                ? valueFormatter(rawValue, entry.name)
                : `${rawValue}${entry.unit ?? ""}`;

          return (
            <div
              key={`${name}-${idx}`}
              className="flex items-center justify-between gap-4"
            >
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: entry.color ?? "hsl(var(--primary))" }}
                />
                <span className="capitalize">{name}</span>
              </span>
              <span className="font-mono font-semibold tabular-nums text-foreground">
                {displayValue}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
