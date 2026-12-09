import React, { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  GitCompare,
  Search,
  ArrowRight,
  ShieldCheck,
  AlertTriangle,
  Play,
  Loader2,
  Copy,
  Check,
  Table,
} from "lucide-react";
import { api } from "@/lib/api-client";
import { toast } from "@/hooks/use-toast";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";

interface SearchReplaceResponse {
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  dryRun: boolean;
}

export function DbSearchReplaceCard({
  selectedEnvId,
}: {
  selectedEnvId: number | null;
}) {
  const [search, setSearch] = useState("");
  const [replace, setReplace] = useState("");
  const [tables, setTables] = useState("");
  const [dryRun, setDryRun] = useState(true);
  const [confirmLiveOpen, setConfirmLiveOpen] = useState(false);
  const [result, setResult] = useState<SearchReplaceResponse | null>(null);
  const [copied, setCopied] = useState(false);

  const srMutation = useMutation({
    mutationFn: () => {
      if (!selectedEnvId) throw new Error("No environment selected");
      return api.post<SearchReplaceResponse>(
        `/environments/${selectedEnvId}/wp-actions/search-replace`,
        {
          search: search.trim(),
          replace: replace.trim(),
          dry_run: dryRun,
          tables: tables.trim() || undefined,
        },
      );
    },
    onSuccess: (data) => {
      setResult(data);
      if (data.exitCode === 0) {
        toast({
          title: data.dryRun ? "Dry Run Completed" : "Search & Replace Succeeded",
          description: `Executed in ${(data.durationMs / 1000).toFixed(1)}s`,
        });
      } else {
        toast({
          title: "Search & Replace Failed",
          description: data.stderr || "Non-zero exit code returned",
          variant: "destructive",
        });
      }
    },
    onError: (err) => {
      toast({
        title: "Execution Error",
        description: err?.message || "Failed to run search & replace",
        variant: "destructive",
      });
    },
    onSettled: () => {
      setConfirmLiveOpen(false);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!search.trim() || !selectedEnvId || srMutation.isPending) return;

    if (!dryRun) {
      setConfirmLiveOpen(true);
      return;
    }

    srMutation.mutate();
  };

  const handleCopy = () => {
    if (!result) return;
    void navigator.clipboard.writeText(result.stdout || result.stderr);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Card className="border border-border/60 shadow-sm overflow-hidden">
      <CardHeader className="pb-3 border-b border-border/30 bg-muted/20">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <GitCompare className="h-4 w-4 text-primary" />
              Database Search & Replace
            </CardTitle>
            <CardDescription className="text-xs">
              Safely find and replace URLs, protocols, or strings across serialized WordPress tables
            </CardDescription>
          </div>
          {dryRun && (
            <Badge variant="success" className="gap-1 text-xs self-start sm:self-auto">
              <ShieldCheck className="h-3.5 w-3.5" />
              Dry Run Active (Safe Preview)
            </Badge>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-4">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Search Input */}
            <div className="space-y-1.5">
              <Label className="text-xs font-medium flex items-center gap-1.5">
                <Search className="h-3 w-3 text-muted-foreground" /> Search String:
              </Label>
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="e.g. http://old-domain.local"
                className="text-xs h-9 font-mono"
                required
                disabled={!selectedEnvId || srMutation.isPending}
              />
            </div>

            {/* Replace Input */}
            <div className="space-y-1.5">
              <Label className="text-xs font-medium flex items-center gap-1.5">
                <ArrowRight className="h-3 w-3 text-muted-foreground" /> Replace With:
              </Label>
              <Input
                value={replace}
                onChange={(e) => setReplace(e.target.value)}
                placeholder="e.g. https://new-domain.com"
                className="text-xs h-9 font-mono"
                disabled={!selectedEnvId || srMutation.isPending}
              />
            </div>
          </div>

          {/* Tables filter */}
          <div className="space-y-1.5">
            <Label className="text-xs font-medium flex items-center gap-1.5">
              <Table className="h-3 w-3 text-muted-foreground" /> Specific Tables (optional):
            </Label>
            <Input
              value={tables}
              onChange={(e) => setTables(e.target.value)}
              placeholder="Leave empty for all tables, or specify space-separated tables (e.g. wp_options wp_posts)"
              className="text-xs h-8 font-mono bg-muted/20"
              disabled={!selectedEnvId || srMutation.isPending}
            />
          </div>

          {/* Checkboxes & Actions */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1 border-t border-border/30">
            <div className="flex items-center gap-5 flex-wrap">
              <label className="flex items-center gap-2 cursor-pointer text-xs select-none">
                <Checkbox
                  checked={dryRun}
                  onCheckedChange={(c) => setDryRun(!!c)}
                  disabled={srMutation.isPending}
                />
                <span className="font-medium">Dry Run (Preview only)</span>
              </label>
            </div>

            <Button
              type="submit"
              size="sm"
              variant={dryRun ? "default" : "destructive"}
              className="h-8 text-xs gap-1.5"
              disabled={!selectedEnvId || !search.trim() || srMutation.isPending}
            >
              {srMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : dryRun ? (
                <Play className="h-3.5 w-3.5" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5" />
              )}
              <span>{dryRun ? "Run Dry Run" : "Execute Live Replace"}</span>
            </Button>
          </div>
        </form>

        {/* Results Area */}
        {result && (
          <div className="mt-4 rounded-lg border border-border/60 bg-muted/35 text-foreground overflow-hidden">
            <div className="flex items-center justify-between px-3 py-2 border-b border-border/60 bg-muted/60 text-xs">
              <span className="font-mono text-[11px] text-muted-foreground">
                {result.dryRun ? "Dry Run Report" : "Live Replacement Report"}
              </span>
              <div className="flex items-center gap-2">
                <Badge
                  variant={result.exitCode === 0 ? "success" : "destructive"}
                  className="text-[10px] px-1.5 py-0 font-mono"
                >
                  exit {result.exitCode}
                </Badge>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="text-muted-foreground hover:text-foreground transition-colors p-1"
                  title="Copy report"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-success" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            <div className="p-4 font-mono text-xs max-h-72 overflow-y-auto whitespace-pre-wrap leading-relaxed select-text text-foreground">
              {result.stdout || result.stderr || "No replacements found."}
            </div>
          </div>
        )}
      </CardContent>

      <AlertDialog
        open={confirmLiveOpen}
        onOpenChange={(open) => !srMutation.isPending && setConfirmLiveOpen(open)}
        title="Live Database Search & Replace"
        description="This writes directly to the live WordPress database without dry-run preview. Review the exact values below before continuing."
        confirmLabel="Run Live Replace"
        confirmVariant="destructive"
        isPending={srMutation.isPending}
        onConfirm={() => srMutation.mutate()}
      >
        <div className="rounded-lg border border-border/60 bg-muted/40 p-3 space-y-1.5 text-xs font-mono">
          <div>
            <span className="text-muted-foreground">Search: </span>
            <span className="text-foreground break-all">{search}</span>
          </div>
          <div>
            <span className="text-muted-foreground">Replace: </span>
            <span className="text-foreground break-all">
              {replace || "(empty string)"}
            </span>
          </div>
          <div>
            <span className="text-muted-foreground">Tables: </span>
            <span className="text-foreground break-all">
              {tables.trim() || "All WordPress tables"}
            </span>
          </div>
        </div>
      </AlertDialog>
    </Card>
  );
}
