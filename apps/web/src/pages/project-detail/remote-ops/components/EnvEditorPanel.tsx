import React, { useState } from "react";
import { AlertTriangle, Eye, GitCompare, Save } from "lucide-react";
import { ErrorState } from "@/components/crud";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  useEnvCompareQuery,
  useEnvFileQuery,
  useWriteEnvFileMutation,
} from "../hooks";
import type { RemoteOpsEnvironment } from "../types";

interface EnvEditorPanelProps {
  projectId: number;
  envId: number;
  envType: string;
  environments: RemoteOpsEnvironment[];
  envDraft: string | null;
  onEnvDraftChange: (draft: string | null) => void;
}

export function EnvEditorPanel({
  projectId,
  envId,
  envType,
  environments,
  envDraft,
  onEnvDraftChange,
}: EnvEditorPanelProps): React.ReactElement {
  const [revealKey, setRevealKey] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const otherEnvs = environments.filter((env) => env.id !== envId);
  const [compareRightId, setCompareRightId] = useState<number | null>(
    otherEnvs[0]?.id ?? null,
  );

  const effectiveCompareRightId =
    compareRightId !== null && otherEnvs.some((e) => e.id === compareRightId)
      ? compareRightId
      : (otherEnvs[0]?.id ?? null);

  const envQuery = useEnvFileQuery(envId, revealKey, true);
  const compareQuery = useEnvCompareQuery(
    projectId,
    envId,
    effectiveCompareRightId,
    otherEnvs.length > 0 && effectiveCompareRightId !== null,
  );

  const writeMutation = useWriteEnvFileMutation(envId, () => {
    onEnvDraftChange(null);
    setConfirmation("");
  });

  const activeContent = envDraft ?? envQuery.data?.content ?? "";
  const isDirty =
    envDraft !== null &&
    envQuery.data !== undefined &&
    envDraft !== envQuery.data.content;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!envQuery.data) return;
    writeMutation.mutate({
      content: activeContent,
      checksum: envQuery.data.checksum,
      confirmation,
    });
  };

  const secretVars = (envQuery.data?.variables ?? []).filter((v) => v.is_secret);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">.env Editor</CardTitle>
              {envQuery.data?.path && (
                <p className="mt-1 font-mono text-xs text-muted-foreground">
                  {envQuery.data.path}
                </p>
              )}
            </div>
            {isDirty && (
              <Badge variant="outline" className="border-warning/40 bg-warning/10 text-warning">
                Unsaved .env edits
              </Badge>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {envQuery.isError ? (
            <ErrorState
              title="Unable to read .env"
              description={
                envQuery.error instanceof Error
                  ? envQuery.error.message
                  : "Failed to fetch .env over SSH."
              }
              onRetry={() => void envQuery.refetch()}
              className="py-8"
            />
          ) : envQuery.isLoading ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              Loading .env file...
            </p>
          ) : (
            <>
              {envQuery.data && envQuery.data.missing_required.length > 0 && (
                <div className="flex items-start gap-2.5 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-warning">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-medium">Missing required template variables</p>
                    <p className="mt-1 font-mono text-xs">
                      {envQuery.data.missing_required.join(", ")}
                    </p>
                  </div>
                </div>
              )}

              {secretVars.length > 0 && (
                <div className="space-y-2 rounded-lg border border-border/60 bg-muted/20 p-3">
                  <p className="text-xs font-medium text-muted-foreground">
                    Masked secrets (reveal logs an audit entry)
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {secretVars.map((variable) => (
                      <div
                        key={variable.key}
                        className="flex items-center gap-1.5 rounded-md border border-border/60 bg-card px-2 py-1 text-xs"
                      >
                        <span className="font-mono font-medium">{variable.key}</span>
                        <span className="font-mono text-muted-foreground">
                          ={variable.masked_value}
                        </span>
                        {revealKey !== variable.key && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6"
                            aria-label={`Reveal ${variable.key}`}
                            onClick={() => setRevealKey(variable.key)}
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <form onSubmit={handleSave} className="space-y-4">
                <Textarea
                  aria-label=".env file content"
                  value={activeContent}
                  onChange={(e) => {
                    const next = e.target.value;
                    onEnvDraftChange(
                      next === envQuery.data?.content ? null : next,
                    );
                  }}
                  rows={14}
                  className="font-mono text-xs leading-relaxed"
                />

                <div className="flex flex-col gap-3 rounded-lg border border-border/60 bg-muted/30 p-3 sm:flex-row sm:items-end">
                  <div className="flex-1 space-y-1.5">
                    <Label htmlFor="env-save-confirm" className="text-xs">
                      Type <span className="font-mono font-semibold">{envType}</span> to save .env
                    </Label>
                    <Input
                      id="env-save-confirm"
                      value={confirmation}
                      onChange={(e) => setConfirmation(e.target.value)}
                      placeholder={`Type "${envType}" to confirm`}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    {isDirty && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => onEnvDraftChange(null)}
                      >
                        Discard
                      </Button>
                    )}
                    <Button
                      type="submit"
                      disabled={
                        writeMutation.isPending ||
                        !isDirty ||
                        confirmation.trim() !== envType.trim()
                      }
                      className="gap-1.5"
                    >
                      <Save className="h-4 w-4" />
                      {writeMutation.isPending ? "Saving..." : "Save .env"}
                    </Button>
                  </div>
                </div>
              </form>
            </>
          )}
        </CardContent>
      </Card>

      {otherEnvs.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <GitCompare className="h-4 w-4 text-muted-foreground" />
                <CardTitle className="text-base">Compare Environments</CardTitle>
              </div>
              <div className="w-48">
                <Select
                  value={effectiveCompareRightId ? String(effectiveCompareRightId) : ""}
                  onValueChange={(value) => setCompareRightId(Number(value))}
                >
                  <SelectTrigger aria-label="Compare against environment">
                    <SelectValue placeholder="Target environment" />
                  </SelectTrigger>
                  <SelectContent>
                    {otherEnvs.map((env) => (
                      <SelectItem key={env.id} value={String(env.id)}>
                        {env.type}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardHeader>

          <CardContent>
            {compareQuery.isLoading ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Comparing environment variables...
              </p>
            ) : compareQuery.isError ? (
              <ErrorState
                title="Comparison failed"
                description={
                  compareQuery.error instanceof Error
                    ? compareQuery.error.message
                    : "Unable to compare .env files."
                }
                onRetry={() => void compareQuery.refetch()}
                className="py-6"
              />
            ) : compareQuery.data ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border/60 text-muted-foreground">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Key</th>
                      <th className="py-2 pr-3 font-medium">{compareQuery.data.left.type}</th>
                      <th className="py-2 pr-3 font-medium">{compareQuery.data.right.type}</th>
                      <th className="py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {compareQuery.data.rows.map((row) => (
                      <tr key={row.key}>
                        <td className="py-2 pr-3 font-mono font-medium">{row.key}</td>
                        <td className="py-2 pr-3 font-mono text-muted-foreground">
                          {row.left ?? "—"}
                        </td>
                        <td className="py-2 pr-3 font-mono text-muted-foreground">
                          {row.right ?? "—"}
                        </td>
                        <td className="py-2">
                          <Badge
                            variant={
                              row.status === "same"
                                ? "secondary"
                                : row.status === "different"
                                  ? "warning"
                                  : "destructive"
                            }
                          >
                            {row.status}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
