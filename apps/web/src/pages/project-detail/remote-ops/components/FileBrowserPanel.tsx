import React, { useState } from "react";
import {
  Archive,
  Download,
  FileCode2,
  FilePlus,
  Folder,
  FolderPlus,
  RefreshCw,
  Save,
  Undo2,
} from "lucide-react";
import { ErrorState, EmptyState } from "@/components/crud";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatBytes } from "../../backups/utils";
import {
  useArchiveUploadsMutation,
  useDownloadRemoteFileMutation,
  useRemoteFileReadQuery,
  useRemoteFilesQuery,
  useTouchRemotePathMutation,
  useWriteRemoteFileMutation,
} from "../hooks";

interface FileBrowserPanelProps {
  envId: number;
  envType: string;
  filePath: string | undefined;
  openFilePath: string | null;
  fileDraft: string | null;
  onNavigatePath: (path: string | undefined) => void;
  onSelectFile: (path: string | null) => void;
  onFileDraftChange: (draft: string | null) => void;
}

export function FileBrowserPanel({
  envId,
  envType,
  filePath,
  openFilePath,
  fileDraft,
  onNavigatePath,
  onSelectFile,
  onFileDraftChange,
}: FileBrowserPanelProps): React.ReactElement {
  const [confirmation, setConfirmation] = useState("");
  const [touchMode, setTouchMode] = useState<"file" | "directory" | null>(null);
  const [newItemName, setNewItemName] = useState("");

  const filesQuery = useRemoteFilesQuery(envId, filePath, true);
  const readQuery = useRemoteFileReadQuery(envId, openFilePath);

  const writeMutation = useWriteRemoteFileMutation(envId, openFilePath, () => {
    onFileDraftChange(null);
    setConfirmation("");
  });
  const touchMutation = useTouchRemotePathMutation(envId);
  const archiveMutation = useArchiveUploadsMutation(envId);
  const downloadMutation = useDownloadRemoteFileMutation(envId);

  const activeContent = fileDraft ?? readQuery.data?.content ?? "";
  const isFileDirty =
    fileDraft !== null &&
    readQuery.data !== undefined &&
    fileDraft !== readQuery.data.content;

  const currentDir = filesQuery.data?.path ?? "";
  const matchedRoot = filesQuery.data?.roots.find(
    (root) => currentDir === root.path || currentDir.startsWith(`${root.path}/`),
  );
  const canGoUp =
    Boolean(currentDir) &&
    Boolean(matchedRoot) &&
    currentDir !== matchedRoot?.path &&
    currentDir.includes("/");

  const handleGoUp = () => {
    const parent = currentDir.slice(0, currentDir.lastIndexOf("/"));
    if (parent) {
      onNavigatePath(parent);
    }
  };

  const handleSaveFile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!openFilePath || !readQuery.data) return;
    writeMutation.mutate({
      path: openFilePath,
      content: activeContent,
      checksum: readQuery.data.checksum,
      confirmation,
    });
  };

  const handleCreatePath = (e: React.FormEvent) => {
    e.preventDefault();
    if (!touchMode || !newItemName.trim()) return;
    const base = (filesQuery.data?.path ?? "").replace(/\/$/, "");
    const cleanName = newItemName.trim().replace(/^\/+/, "");
    const targetPath = base ? `${base}/${cleanName}` : cleanName;
    touchMutation.mutate(
      { path: targetPath, type: touchMode },
      {
        onSuccess: () => {
          setTouchMode(null);
          setNewItemName("");
        },
      },
    );
  };

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      <Card className="lg:col-span-5">
        <CardHeader className="space-y-3 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">Remote Files</CardTitle>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-8 w-8"
                aria-label="Refresh files"
                onClick={() => void filesQuery.refetch()}
                disabled={filesQuery.isFetching}
              >
                <RefreshCw
                  className={`h-4 w-4 ${filesQuery.isFetching ? "animate-spin" : ""}`}
                />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-8 w-8"
                aria-label="Create new file"
                onClick={() => {
                  setTouchMode("file");
                  setNewItemName("");
                }}
              >
                <FilePlus className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-8 w-8"
                aria-label="Create new directory"
                onClick={() => {
                  setTouchMode("directory");
                  setNewItemName("");
                }}
              >
                <FolderPlus className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-8 w-8"
                aria-label="Archive uploads directory"
                onClick={() => archiveMutation.mutate()}
                disabled={archiveMutation.isPending}
              >
                <Archive className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {filesQuery.data?.roots && filesQuery.data.roots.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {filesQuery.data.roots.map((root) => {
                const isActive = currentDir === root.path;
                return (
                  <Button
                    key={root.key}
                    type="button"
                    size="sm"
                    variant={isActive ? "secondary" : "ghost"}
                    className="h-7 px-2.5 text-xs"
                    onClick={() => onNavigatePath(root.path)}
                  >
                    {root.label}
                  </Button>
                );
              })}
            </div>
          )}

          {currentDir && (
            <p
              className="truncate rounded-md bg-muted/60 px-2.5 py-1 font-mono text-xs text-muted-foreground"
              title={currentDir}
            >
              {currentDir}
            </p>
          )}
        </CardHeader>

        <CardContent>
          {filesQuery.isError ? (
            <ErrorState
              title="Unable to list directory"
              description={
                filesQuery.error instanceof Error
                  ? filesQuery.error.message
                  : "SSH directory listing failed."
              }
              onRetry={() => void filesQuery.refetch()}
              className="py-8"
            />
          ) : filesQuery.isLoading ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              Loading files...
            </p>
          ) : !filesQuery.data?.items.length && !canGoUp ? (
            <EmptyState
              title="Empty directory"
              description="No files or subdirectories found at this path."
              className="py-8"
            />
          ) : (
            <div className="max-h-[460px] space-y-1 overflow-y-auto pr-1">
              {canGoUp && (
                <button
                  type="button"
                  onClick={handleGoUp}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Undo2 className="h-4 w-4 shrink-0" />
                  <span>.. (Parent directory)</span>
                </button>
              )}

              {filesQuery.data?.items.map((item) => {
                const isSelected = openFilePath === item.path;
                return (
                  <div
                    key={item.path}
                    className={`group flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 transition-colors ${
                      isSelected ? "bg-primary/10 text-primary" : "hover:bg-muted/50"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (item.type === "directory") {
                          onNavigatePath(item.path);
                        } else {
                          onSelectFile(item.path);
                          setConfirmation("");
                        }
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
                    >
                      {item.type === "directory" ? (
                        <Folder className="h-4 w-4 shrink-0 text-amber-500" />
                      ) : (
                        <FileCode2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                      )}
                      <span className="truncate font-mono text-xs">{item.name}</span>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {item.type === "file" && (
                        <>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {formatBytes(item.size)}
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Download ${item.name}`}
                            className="h-8 w-8 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 focus-visible:opacity-100"
                            onClick={() => downloadMutation.mutate(item.path)}
                            disabled={downloadMutation.isPending}
                          >
                            <Download className="h-3.5 w-3.5" />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="lg:col-span-7">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="truncate font-mono text-sm">
              {openFilePath ?? "File Viewer & Editor"}
            </CardTitle>
            {isFileDirty && (
              <Badge variant="outline" className="border-warning/40 bg-warning/10 text-warning">
                Unsaved changes
              </Badge>
            )}
          </div>
        </CardHeader>

        <CardContent>
          {!openFilePath ? (
            <EmptyState
              icon={FileCode2}
              title="No file selected"
              description="Select any text file on the left to inspect or edit it safely."
              className="py-12"
            />
          ) : readQuery.isError ? (
            <ErrorState
              title="Cannot open file"
              description={
                readQuery.error instanceof Error
                  ? readQuery.error.message
                  : "File could not be read or exceeds 256 KB text limit."
              }
              onRetry={() => void readQuery.refetch()}
              className="py-10"
            />
          ) : readQuery.isLoading ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              Reading remote file...
            </p>
          ) : (
            <form onSubmit={handleSaveFile} className="space-y-4">
              <Textarea
                aria-label="Remote file content"
                value={activeContent}
                onChange={(e) => {
                  const next = e.target.value;
                  onFileDraftChange(
                    next === readQuery.data?.content ? null : next,
                  );
                }}
                rows={16}
                className="font-mono text-xs leading-relaxed"
              />

              <div className="flex flex-col gap-3 rounded-lg border border-border/60 bg-muted/30 p-3 sm:flex-row sm:items-end">
                <div className="flex-1 space-y-1.5">
                  <Label htmlFor="file-save-confirm" className="text-xs">
                    Type <span className="font-mono font-semibold">{envType}</span> to save changes
                  </Label>
                  <Input
                    id="file-save-confirm"
                    value={confirmation}
                    onChange={(e) => setConfirmation(e.target.value)}
                    placeholder={`Type "${envType}" to confirm`}
                  />
                </div>
                <div className="flex items-center gap-2">
                  {isFileDirty && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => onFileDraftChange(null)}
                    >
                      Discard
                    </Button>
                  )}
                  <Button
                    type="submit"
                    disabled={
                      writeMutation.isPending ||
                      !isFileDirty ||
                      confirmation.trim() !== envType.trim()
                    }
                    className="gap-1.5"
                  >
                    <Save className="h-4 w-4" />
                    {writeMutation.isPending ? "Saving..." : "Save File"}
                  </Button>
                </div>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={touchMode !== null}
        onOpenChange={(open) => {
          if (!open) setTouchMode(null);
        }}
      >
        <DialogContent>
          <form onSubmit={handleCreatePath}>
            <DialogHeader>
              <DialogTitle>
                {touchMode === "directory"
                  ? "Create Remote Directory"
                  : "Create Remote File"}
              </DialogTitle>
              <DialogDescription>
                Relative to <span className="font-mono">{currentDir || "site root"}</span>
              </DialogDescription>
            </DialogHeader>
            <div className="py-4">
              <Label htmlFor="new-remote-path-name">Name or relative path</Label>
              <Input
                id="new-remote-path-name"
                value={newItemName}
                onChange={(e) => setNewItemName(e.target.value)}
                placeholder={touchMode === "directory" ? "logs/custom" : "maintenance.flag"}
                className="mt-1.5 font-mono text-sm"
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setTouchMode(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!newItemName.trim() || touchMutation.isPending}
              >
                {touchMutation.isPending ? "Creating..." : "Create"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
