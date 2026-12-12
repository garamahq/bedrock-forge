import React from "react";
import { Loader2, ShieldAlert, ShieldCheck } from "lucide-react";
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
}

export function FindingsPanel({
  openFindings,
  isLoading,
  onFix,
  onAck,
}: FindingsPanelProps): React.ReactElement {
  return (
    <Card className="border-border/50 shadow-sm">
      <CardHeader className="pb-3 border-b border-border/30">
        <CardTitle className="text-sm font-semibold flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-primary" />
          Open Security Findings
        </CardTitle>
        <CardDescription className="text-xs">
          Vulnerabilities detected during the last automated server/environment
          audit.
        </CardDescription>
      </CardHeader>
      <CardContent className="pt-4 space-y-3">
        {isLoading ? (
          <div className="py-12 text-center text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin mx-auto mb-2 text-primary" />
            <p className="text-xs">Loading environment findings...</p>
          </div>
        ) : openFindings.length === 0 ? (
          <div className="py-12 text-center text-muted-foreground space-y-1">
            <ShieldCheck className="h-10 w-10 text-success mx-auto opacity-40 mb-1" />
            <p className="text-xs font-semibold text-foreground">
              Clean Health Check
            </p>
            <p className="text-xs text-muted-foreground">
              No vulnerabilities or configuration weaknesses detected.
            </p>
          </div>
        ) : (
          <div className="space-y-2 max-h-[400px] overflow-y-auto pr-1">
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
