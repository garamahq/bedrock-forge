import React, { useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { ErrorState } from "@/components/crud";
import { attentionHref } from "@/lib/attention-href";
import type { AttentionItem } from "../types";

interface PriorityTriageCardProps {
  attentionItems: AttentionItem[];
  attentionError: boolean;
  onRetryAttention: () => void;
}

function summarizeAttentionCategories(items: AttentionItem[]): string[] {
  const counts = {
    critical: 0,
    backupOverdue: 0,
    staleScan: 0,
    other: 0,
  };

  for (const item of items) {
    if (item.severity === "critical") counts.critical += 1;
    else if (item.type === "backup_overdue") counts.backupOverdue += 1;
    else if (item.type === "plugin_scan_stale") counts.staleScan += 1;
    else counts.other += 1;
  }

  const chips: string[] = [];
  if (counts.critical > 0) {
    chips.push(`${counts.critical} critical`);
  }
  if (counts.backupOverdue > 0) {
    chips.push(
      `${counts.backupOverdue} overdue ${counts.backupOverdue === 1 ? "backup" : "backups"}`,
    );
  }
  if (counts.staleScan > 0) {
    chips.push(
      `${counts.staleScan} stale ${counts.staleScan === 1 ? "scan" : "scans"}`,
    );
  }
  if (counts.other > 0) {
    chips.push(`${counts.other} setup ${counts.other === 1 ? "item" : "items"}`);
  }
  return chips;
}

export function PriorityTriageCard({
  attentionItems,
  attentionError,
  onRetryAttention,
}: PriorityTriageCardProps): React.ReactElement | null {
  const [expanded, setExpanded] = useState(false);

  if (attentionError) {
    return (
      <ErrorState
        title="Priority attention queue unavailable"
        onRetry={onRetryAttention}
      />
    );
  }

  if (attentionItems.length === 0) {
    return null;
  }

  const hasCritical = attentionItems.some(
    (item) => item.severity === "critical",
  );
  const showItems = hasCritical || expanded;
  const categoryChips = summarizeAttentionCategories(attentionItems);

  return (
    <Card
      className={
        hasCritical
          ? "border-destructive/30 bg-destructive/[0.03]"
          : "border-warning/25 bg-card"
      }
    >
      <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 py-3 px-4 border-b border-border/50">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <CardTitle className="text-sm font-semibold flex items-center gap-2 shrink-0">
            <AlertTriangle
              className={
                hasCritical
                  ? "h-4 w-4 text-destructive"
                  : "h-4 w-4 text-warning"
              }
            />
            Priority Attention
            <StatusBadge
              status={hasCritical ? "failed" : "warning"}
              label={`${attentionItems.length} pending`}
              className="text-xs"
            />
          </CardTitle>

          <div className="flex flex-wrap items-center gap-1.5">
            {categoryChips.map((chip) => (
              <Badge
                key={chip}
                variant="outline"
                className="text-xs font-normal text-muted-foreground border-border/70 bg-muted/40"
              >
                {chip}
              </Badge>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!hasCritical && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 text-xs gap-1"
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded ? (
                <>
                  Hide items
                  <ChevronUp className="h-3.5 w-3.5" />
                </>
              ) : (
                <>
                  Show items
                  <ChevronDown className="h-3.5 w-3.5" />
                </>
              )}
            </Button>
          )}
          <Button asChild variant="outline" size="sm" className="h-8 text-xs">
            <Link to="/problems">Work queue</Link>
          </Button>
        </div>
      </CardHeader>

      {showItems && (
        <CardContent className="pt-3 px-4 pb-4 grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {attentionItems.slice(0, 4).map((item) => (
            <div
              key={item.id}
              className="flex items-start justify-between gap-3 p-3 rounded-lg border border-border/75 bg-card hover:border-border transition-colors text-xs"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <StatusBadge status={item.severity} className="text-xs" />
                  <p className="font-medium text-foreground truncate">
                    {item.title}
                  </p>
                </div>
                <p className="text-xs text-muted-foreground line-clamp-1">
                  {item.description}
                </p>
              </div>
              <Button
                asChild
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0 shrink-0"
                aria-label={`Inspect ${item.title}`}
              >
                <Link to={attentionHref(item, "/problems")}>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              </Button>
            </div>
          ))}
        </CardContent>
      )}
    </Card>
  );
}
