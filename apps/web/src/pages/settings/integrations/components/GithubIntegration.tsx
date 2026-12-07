import { useState } from "react";
import {
  Github,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Trash2,
  Key,
  ExternalLink,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AlertDialog } from "@/components/ui/alert-dialog";
import {
  useGithubStatus,
  useSaveGithub,
  useTestGithub,
  useDeleteGithub,
} from "../hooks";

export function GithubIntegration() {
  const { data: status, isLoading } = useGithubStatus();
  const saveMutation = useSaveGithub();
  const testMutation = useTestGithub();
  const deleteMutation = useDeleteGithub();

  const [token, setToken] = useState("");
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    message: string;
  } | null>(null);

  async function handleSave() {
    if (!token.trim()) return;
    await saveMutation.mutateAsync(token.trim());
    setToken("");
    setTestResult(null);
    try {
      const res = await testMutation.mutateAsync();
      setTestResult({ success: res.success, message: res.message });
    } catch {
      // Handled by useTestGithub onError toast
    }
  }

  async function handleTest() {
    setTestResult(null);
    const res = await testMutation.mutateAsync();
    setTestResult({ success: res.success, message: res.message });
  }

  async function handleDelete() {
    await deleteMutation.mutateAsync();
    setTestResult(null);
    setConfirmDeleteOpen(false);
  }

  return (
    <Card className="overflow-hidden">
      <CardHeader className="bg-muted/40 pb-4">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-primary/10 text-primary rounded-lg border border-primary/20">
            <Github className="h-5 w-5" />
          </div>
          <div>
            <CardTitle className="text-base font-semibold">
              GitHub Private Repositories &amp; Releases
            </CardTitle>
            <CardDescription>
              Configure a GitHub Personal Access Token (PAT) so Forge can read
              releases and deploy private custom plugins or themes.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="pt-6 space-y-6">
        <div className="border rounded-xl p-5 bg-muted/20 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="h-12 w-12 rounded-xl bg-background flex items-center justify-center border shadow-2xs shrink-0">
                <Key className="h-5 w-5 text-primary" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-sm font-semibold">Access Token Status</p>
                  {isLoading ? (
                    <Badge variant="outline">Checking…</Badge>
                  ) : status?.hasToken ? (
                    <StatusBadge
                      status="ready"
                      label="Token Configured"
                      showDot
                    />
                  ) : (
                    <StatusBadge
                      status="warning"
                      label="Not Configured"
                      showDot
                    />
                  )}
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  {status?.hasToken
                    ? `Stored token: ${status.tokenPreview ?? "****"} (AES-256-GCM encrypted)`
                    : "Public repositories work without a token, but private repositories require a PAT with repo read access."}
                </p>
              </div>
            </div>

            {status?.hasToken && (
              <div className="flex items-center gap-2 self-start sm:self-auto">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleTest}
                  disabled={testMutation.isPending}
                >
                  {testMutation.isPending && (
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  )}
                  Test Connection
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="text-destructive hover:text-destructive hover:bg-destructive/10 border-destructive/20 gap-1.5"
                  onClick={() => setConfirmDeleteOpen(true)}
                  disabled={deleteMutation.isPending}
                >
                  {deleteMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  Remove
                </Button>
              </div>
            )}
          </div>

          {testResult && (
            <div
              className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                testResult.success
                  ? "border-success/35 bg-success/10 text-success"
                  : "border-destructive/35 bg-destructive/10 text-destructive"
              }`}
            >
              {testResult.success ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              )}
              <span>{testResult.message}</span>
            </div>
          )}

          <div className="space-y-2 pt-2 border-t border-border/50">
            <Label htmlFor="github-pat-input" className="text-xs font-medium">
              {status?.hasToken
                ? "Replace GitHub Personal Access Token"
                : "GitHub Personal Access Token"}
            </Label>
            <div className="flex flex-col sm:flex-row gap-2">
              <Input
                id="github-pat-input"
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="github_pat_... or ghp_..."
                className="font-mono text-xs flex-1"
              />
              <Button
                type="button"
                onClick={handleSave}
                disabled={!token.trim() || saveMutation.isPending}
                className="shrink-0"
              >
                {saveMutation.isPending && (
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                )}
                Save Token
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground flex items-center gap-1 flex-wrap">
              <span>
                Create a fine-grained token with read-only{" "}
                <code className="font-mono">Contents</code> permission for your
                repositories.
              </span>
              <a
                href="https://github.com/settings/personal-access-tokens/new"
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:underline inline-flex items-center gap-0.5"
              >
                Open GitHub Tokens
                <ExternalLink className="h-3 w-3" />
              </a>
            </p>
          </div>
        </div>
      </CardContent>

      <AlertDialog
        open={confirmDeleteOpen}
        onOpenChange={setConfirmDeleteOpen}
        title="Remove GitHub Token?"
        description="Private GitHub repositories will no longer be accessible for custom plugin installs or release checks until a new token is configured."
        confirmLabel="Remove Token"
        confirmVariant="destructive"
        onConfirm={() => void handleDelete()}
        isPending={deleteMutation.isPending}
      />
    </Card>
  );
}
