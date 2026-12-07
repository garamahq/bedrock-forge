import { useId, useState, FormEvent } from "react";
import { Loader2 } from "lucide-react";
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
  isPending,
}: {
  initial: CustomPluginFormData;
  onClose: () => void;
  onSave: (data: CustomPluginFormData) => void;
  isPending: boolean;
}) {
  const [form, setForm] = useState<CustomPluginFormData>(initial);
  const fieldIdPrefix = useId();
  const isEdit = !!initial.name;
  const nameId = `${fieldIdPrefix}-custom-plugin-name`;
  const slugId = `${fieldIdPrefix}-custom-plugin-slug`;
  const typeId = `${fieldIdPrefix}-custom-plugin-type`;
  const repoUrlId = `${fieldIdPrefix}-custom-plugin-repo-url`;
  const repoPathId = `${fieldIdPrefix}-custom-plugin-repo-path`;
  const descriptionId = `${fieldIdPrefix}-custom-plugin-description`;

  function set(field: keyof CustomPluginFormData, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  function handleNameChange(value: string) {
    set("name", value);
    if (!isEdit) {
      set(
        "slug",
        value
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, ""),
      );
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim() || !form.slug.trim() || !form.repo_url.trim()) return;
    onSave(form);
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {isEdit ? "Edit Custom Plugin" : "Register GitHub Plugin"}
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
            <Input
              id={repoUrlId}
              value={form.repo_url}
              onChange={(e) => set("repo_url", e.target.value.trim())}
              placeholder="https://github.com/your-org/mis-booking.git"
              disabled={isPending}
              className="font-mono text-xs bg-muted/20"
            />
            <p className="text-[11px] text-muted-foreground">
              Supports HTTPS (<code className="font-mono">https://github.com/owner/repo.git</code>)
              or SSH. For private repos, add your GitHub PAT in{" "}
              <span className="font-medium text-foreground">
                Settings &rarr; Integrations &rarr; GitHub
              </span>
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
          <DialogFooter className="pt-4">
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              disabled={isPending}
            >
              Cancel
            </Button>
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
