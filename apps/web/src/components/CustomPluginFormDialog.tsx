import { useId, useState, FormEvent } from "react";
import { Link } from "react-router-dom";
import { Loader2, CheckCircle2, AlertCircle, RefreshCw } from "lucide-react";
import { api } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export interface CustomPluginFormData {
  name: string;
  slug: string;
  description: string;
  repo_url: string;
  repo_path: string;
  type: string;
}

export const EMPTY_CUSTOM_PLUGIN_FORM: CustomPluginFormData = {
  name: "",
  slug: "",
  description: "",
  repo_url: "",
  repo_path: ".",
  type: "plugin",
};

export function CustomPluginFormDialog({
  initial,
  onClose,
  onSave,
  onSaveAndInstall,
  isPending,
  isLinkMode = false,
}: {
  initial: CustomPluginFormData;
  onClose: () => void;
  onSave: (data: CustomPluginFormData) => void | Promise<void>;
  onSaveAndInstall?: (data: CustomPluginFormData) => void | Promise<void>;
  isPending: boolean;
  isLinkMode?: boolean;
}) {
  const [form, setForm] = useState<CustomPluginFormData>(initial);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewResult, setPreviewResult] = useState<{
    normalized_repo_url: string;
    latest_version: string | null;
    has_token: boolean;
    error: string | null;
  } | null>(null);
  const fieldIdPrefix = useId();
  const isEdit = !!initial.name && !isLinkMode;
  const nameId = `${fieldIdPrefix}-custom-plugin-name`;
  const slugId = `${fieldIdPrefix}-custom-plugin-slug`;
  const typeId = `${fieldIdPrefix}-custom-plugin-type`;
  const repoUrlId = `${fieldIdPrefix}-custom-plugin-repo-url`;
  const repoPathId = `${fieldIdPrefix}-custom-plugin-repo-path`;
  const descriptionId = `${fieldIdPrefix}-custom-plugin-description`;

  function set(field: keyof CustomPluginFormData, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (field === "repo_url" || field === "repo_path") {
      setPreviewResult(null);
    }
  }

  function handleNameChange(value: string) {
    set("name", value);
    if (!isEdit && !isLinkMode) {
      set(
        "slug",
        value
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, ""),
      );
    }
  }

  async function handlePreviewRelease() {
    if (!form.repo_url.trim()) return;
    setPreviewLoading(true);
    try {
      const res = await api.post<{
        normalized_repo_url: string;
        latest_version: string | null;
        has_token: boolean;
        error: string | null;
      }>("/custom-plugins/preview-release", {
        repo_url: form.repo_url.trim(),
        repo_path: form.repo_path.trim() || ".",
        type: form.type,
        slug: form.slug.trim() || undefined,
      });
      setPreviewResult(res);
    } catch (err) {
      setPreviewResult({
        normalized_repo_url: form.repo_url.trim(),
        latest_version: null,
        has_token: false,
        error: err instanceof Error ? err.message : "Failed to inspect repo",
      });
    } finally {
      setPreviewLoading(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim() || !form.slug.trim() || !form.repo_url.trim()) return;
    void onSave(form);
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {isEdit
              ? "Edit Custom Plugin"
              : isLinkMode
                ? `Link "${form.name || form.slug}" to GitHub`
                : "Register GitHub Plugin"}
          </DialogTitle>
          <DialogDescription>
            Register a GitHub repository. Forge automatically installs and
            updates the latest published GitHub Release tag.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4 py-2">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5 col-span-2">
              <label htmlFor={nameId} className="text-sm font-semibold">
                Display Name
              </label>
              <Input
                id={nameId}
                value={form.name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="MIS Booking"
                disabled={isPending}
                className="bg-muted/20"
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={slugId} className="text-sm font-semibold">
                Slug (Plugin Folder)
              </label>
              <Input
                id={slugId}
                value={form.slug}
                onChange={(e) => set("slug", e.target.value.toLowerCase())}
                placeholder="mis-booking"
                disabled={isPending}
                className="font-mono text-xs bg-muted/20"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={typeId} className="text-sm font-semibold">
                Type
              </label>
              <Select value={form.type} onValueChange={(v) => set("type", v)}>
                <SelectTrigger id={typeId} className="bg-muted/20">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="plugin">Plugin</SelectItem>
                  <SelectItem value="theme">Theme</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <label htmlFor={repoUrlId} className="text-sm font-semibold">
              GitHub Repository URL
            </label>
            <div className="flex gap-2">
              <Input
                id={repoUrlId}
                value={form.repo_url}
                onChange={(e) => set("repo_url", e.target.value.trim())}
                placeholder="owner/mis-booking or https://github.com/owner/mis-booking.git"
                disabled={isPending}
                className="font-mono text-xs bg-muted/20 flex-1"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handlePreviewRelease()}
                disabled={!form.repo_url.trim() || previewLoading || isPending}
                className="shrink-0 gap-1"
              >
                {previewLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                Check Release
              </Button>
            </div>
            {previewResult && (
              <div
                className={`rounded-md border px-3 py-2 text-xs flex items-start gap-2 ${
                  previewResult.latest_version
                    ? "border-success/35 bg-success/10 text-success"
                    : "border-warning/40 bg-warning/10 text-foreground"
                }`}
              >
                {previewResult.latest_version ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-warning" />
                )}
                <div className="space-y-1 min-w-0">
                  {previewResult.latest_version ? (
                    <p>
                      Latest release found:{" "}
                      <code className="font-mono font-semibold">
                        {previewResult.latest_version}
                      </code>
                    </p>
                  ) : (
                    <p>{previewResult.error ?? "No release tag found."}</p>
                  )}
                  {!previewResult.has_token && !previewResult.latest_version && (
                    <Link
                      to="/settings/integrations?subtab=github"
                      className="text-primary underline inline-block"
                    >
                      Configure GitHub Token in Settings → Integrations
                    </Link>
                  )}
                </div>
              </div>
            )}
            <p className="text-[11px] text-muted-foreground">
              Supports <code className="font-mono">owner/repo</code>, HTTPS, or
              SSH. For private repos, add your GitHub PAT in{" "}
              <Link
                to="/settings/integrations?subtab=github"
                className="font-medium text-primary hover:underline"
              >
                Settings &rarr; Integrations &rarr; GitHub
              </Link>
              .
            </p>
          </div>
          <div className="space-y-1.5">
            <label htmlFor={repoPathId} className="text-sm font-semibold">
              Repository Path{" "}
              <span className="text-muted-foreground font-normal">
                (optional)
              </span>
            </label>
            <Input
              id={repoPathId}
              value={form.repo_path}
              onChange={(e) => set("repo_path", e.target.value)}
              placeholder="."
              disabled={isPending}
              className="font-mono text-xs bg-muted/20"
            />
            <p className="text-[11px] text-muted-foreground">
              Subdirectory path if the plugin sits inside a monorepo folder.
            </p>
          </div>
          <div className="space-y-1.5">
            <label htmlFor={descriptionId} className="text-sm font-semibold">
              Description
            </label>
            <Input
              id={descriptionId}
              value={form.description}
              onChange={(e) => set("description", e.target.value)}
              placeholder="Short summary for the catalog…"
              disabled={isPending}
              className="bg-muted/20"
            />
          </div>
          <DialogFooter className="pt-4 gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              disabled={isPending}
            >
              Cancel
            </Button>
            {onSaveAndInstall && (
              <Button
                type="button"
                variant="outline"
                disabled={
                  !form.name.trim() ||
                  !form.slug.trim() ||
                  !form.repo_url.trim() ||
                  isPending
                }
                onClick={() => void onSaveAndInstall(form)}
              >
                {isPending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
                Save &amp; Deploy Latest Release
              </Button>
            )}
            <Button
              type="submit"
              disabled={
                !form.name.trim() ||
                !form.slug.trim() ||
                !form.repo_url.trim() ||
                isPending
              }
            >
              {isPending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              {isEdit ? "Update Plugin" : "Register Plugin"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
