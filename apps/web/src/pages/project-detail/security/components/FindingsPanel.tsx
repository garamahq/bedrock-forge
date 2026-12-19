import React from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Loader2, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { FindingItem, type FindingEntry } from "../../../security/components";

function toRecordMetadata(
  value: unknown,
): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

interface FindingsPanelProps {
  openFindings: FindingEntry[];
  isLoading: boolean;
  onFix: (actionId: string) => void;
  onAck: (row: FindingEntry) => void;
  activePillarLabel?: string | null;
  onClearPillar?: () => void;
  projectId?: number;
  selectedEnvId?: number | null;
}

export function FindingsPanel({
  openFindings,
  isLoading,
  onFix,
  onAck,
  activePillarLabel,
  onClearPillar,
  projectId,
  selectedEnvId,
}: FindingsPanelProps): React.ReactElement {
  const hasPluginOrThemeCve = openFindings.some((f) =>
    [
      "VULNERABLE_PLUGINS",
      "ABANDONED_PLUGINS",
      "INACTIVE_PLUGINS",
      "VULNERABLE_THEMES",
      "INACTIVE_THEMES",
    ].includes(f.category),
  );

  return (
    <Card className="border-border/65 shadow-2xs">
      <CardHeader className="pb-3 border-b border-border/30 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <CardTitle className="text-sm font-semibold flex items-center gap-2 flex-wrap">
            <ShieldAlert className="h-4 w-4 text-primary" />
            Open Security Findings ({openFindings.length})
            {activePillarLabel && (
              <Badge variant="secondary" className="text-xs gap-1 font-normal">
                Filtered: {activePillarLabel}
                {onClearPillar && (
                  <button
                    type="button"
                    onClick={onClearPillar}
                    aria-label="Clear pillar filter"
                    className="ml-0.5 hover:text-foreground"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </Badge>
            )}
          </CardTitle>
          <CardDescription className="text-xs mt-0.5">
            Active vulnerabilities, exposures, and hardening tips detected on
            this environment.
          </CardDescription>
        </div>

        {hasPluginOrThemeCve && projectId && selectedEnvId && (
          <Button size="sm" variant="outline" className="h-8 text-xs shrink-0" asChild>
            <Link to={`/projects/${projectId}?tab=plugins&env=${selectedEnvId}`}>
              Open Safe Plugin Updater
              <ArrowUpRight className="h-3.5 w-3.5 ml-1" />
            </Link>
          </Button>
        )}
      </CardHeader>
      <CardContent className="pt-4 space-y-3">
        {isLoading ? (
          <div className="py-12 text-center text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin mx-auto mb-2 text-primary" />
            <p className="text-xs">Loading environment findings...</p>
          </div>
        ) : openFindings.length === 0 ? (
          <div className="py-12 text-center text-muted-foreground space-y-1">
            <ShieldCheck className="h-10 w-10 text-success mx-auto opacity-45 mb-1" />
            <p className="text-xs font-semibold text-foreground">
              {activePillarLabel
                ? `No open issues in ${activePillarLabel}`
                : "Clean Health Check"}
            </p>
            <p className="text-xs text-muted-foreground">
              {activePillarLabel
                ? "This security pillar passed all recent read-only checks."
                : "No vulnerabilities or configuration weaknesses detected."}
            </p>
          </div>
        ) : (
          <div className="space-y-2 max-h-[440px] overflow-y-auto pr-1">
            {openFindings.map((row) => {
              const rowId =
                "finding_id" in row ? row.finding_id : String(row.id);
              const remediation =
                "remediation" in row && row.remediation
                  ? row.remediation
                  : "recommendation" in row
                    ? (row.recommendation ?? undefined)
                    : undefined;
              const metadata =
                "metadata" in row && row.metadata
                  ? row.metadata
                  : "evidence" in row
                    ? toRecordMetadata(row.evidence)
                    : undefined;
              return (
                <FindingItem
                  key={`${row.scan_id ?? "s"}-${rowId}`}
                  finding={{
                    id: rowId,
                    severity: row.severity,
                    category: row.category,
                    title: row.title,
                    description: row.description,
                    remediation,
                    resource: row.resource ?? undefined,
                    metadata,
                  }}
                  row={row}
                  targetType="environment"
                  onFix={onFix}
                  onAck={onAck}
                />
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
