import React, { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { FileCode2, FolderOpen, KeyRound, ScrollText, StickyNote } from "lucide-react";
import { EmptyState } from "@/components/crud";
import { AlertDialog } from "@/components/ui/alert-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { EnvEditorPanel } from "./components/EnvEditorPanel";
import { EnvNotesPanel } from "./components/EnvNotesPanel";
import { FileBrowserPanel } from "./components/FileBrowserPanel";
import { LogsViewerPanel } from "./components/LogsViewerPanel";
import type { RemoteOpsEnvironment, RemoteOpsSubTab } from "./types";

interface RemoteOpsTabProps {
  projectId: number;
  projectName: string;
  environments: RemoteOpsEnvironment[];
}

type PendingDiscardAction =
  | { kind: "subtab"; subTab: RemoteOpsSubTab }
  | { kind: "env"; envId: number };

const VALID_SUBTABS = new Set<RemoteOpsSubTab>(["files", "env", "logs", "notes"]);

export function RemoteOpsTab({
  projectId,
  projectName,
  environments,
}: RemoteOpsTabProps): React.ReactElement {
  const [searchParams, setSearchParams] = useSearchParams();
  const [localSubTab, setLocalSubTab] = useState<RemoteOpsSubTab>(() => {
    const param = searchParams.get("subtab");
    return param && VALID_SUBTABS.has(param as RemoteOpsSubTab)
      ? (param as RemoteOpsSubTab)
      : "files";
  });
  const [filePath, setFilePath] = useState<string | undefined>(undefined);
  const [openFilePath, setOpenFilePath] = useState<string | null>(null);
  const [fileDraft, setFileDraft] = useState<string | null>(null);
  const [envDraft, setEnvDraft] = useState<string | null>(null);
  const [pendingAction, setPendingAction] =
    useState<PendingDiscardAction | null>(null);

  const envParam = Number(searchParams.get("env"));
  const selectedEnv =
    environments.find((e) => e.id === envParam) ?? environments[0] ?? null;

  const isEnvDirty = envDraft !== null;
  const isFileDirty = fileDraft !== null;
  const hasUnsavedChanges = isEnvDirty || isFileDirty;

  const applySubTabChange = (nextTab: RemoteOpsSubTab) => {
    setLocalSubTab(nextTab);
    setEnvDraft(null);
    setFileDraft(null);
  };

  const applyEnvChange = (nextEnvId: number) => {
    setEnvDraft(null);
    setFileDraft(null);
    setFilePath(undefined);
    setOpenFilePath(null);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("env", String(nextEnvId));
      return next;
    });
  };

  const handleSubTabRequest = (value: string) => {
    const nextTab = value as RemoteOpsSubTab;
    if (nextTab === localSubTab) return;
    if (hasUnsavedChanges) {
      setPendingAction({ kind: "subtab", subTab: nextTab });
      return;
    }
    applySubTabChange(nextTab);
  };

  const handleEnvRequest = (value: string) => {
    const nextEnvId = Number(value);
    if (!selectedEnv || nextEnvId === selectedEnv.id) return;
    if (hasUnsavedChanges) {
      setPendingAction({ kind: "env", envId: nextEnvId });
      return;
    }
    applyEnvChange(nextEnvId);
  };

  const handleConfirmDiscard = () => {
    if (!pendingAction) return;
    if (pendingAction.kind === "subtab") {
      applySubTabChange(pendingAction.subTab);
    } else {
      applyEnvChange(pendingAction.envId);
    }
    setPendingAction(null);
  };

  if (!selectedEnv) {
    return (
      <EmptyState
        icon={FolderOpen}
        title="No environments configured"
        description="Add a production or staging environment before browsing remote files or editing .env configuration."
      />
    );
  }

  const discardDialogTitle = isEnvDirty
    ? "Unsaved .env changes"
    : "Unsaved file changes";

  const discardDialogDescription = isEnvDirty
    ? "You have unsaved edits in .env. Switching now will discard your draft."
    : "You have unsaved edits in the remote file editor. Switching now will discard your draft.";

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="group"
          aria-label="Files and config sections"
          className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-border/60 bg-muted/40 p-1"
        >
          {(
            [
              { id: "files", label: "Files", icon: FileCode2 },
              { id: "env", label: ".env Editor", icon: KeyRound },
              { id: "logs", label: "Logs", icon: ScrollText },
              { id: "notes", label: "Notes", icon: StickyNote },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = localSubTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => handleSubTabRequest(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                  active
                    ? "bg-background text-primary shadow-2xs border border-border/60"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {localSubTab !== "notes" && (
          <div className="w-full sm:w-56">
            <Select
              value={String(selectedEnv.id)}
              onValueChange={handleEnvRequest}
            >
              <SelectTrigger aria-label="Environment">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {environments.map((env) => (
                  <SelectItem key={env.id} value={String(env.id)}>
                    {env.type}
                    {env.url ? ` — ${env.url}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      {localSubTab === "files" && (
        <FileBrowserPanel
          envId={selectedEnv.id}
          envType={selectedEnv.type}
          filePath={filePath}
          openFilePath={openFilePath}
          fileDraft={fileDraft}
          onNavigatePath={setFilePath}
          onSelectFile={(path) => {
            setOpenFilePath(path);
            setFileDraft(null);
          }}
          onFileDraftChange={setFileDraft}
        />
      )}

      {localSubTab === "env" && (
        <EnvEditorPanel
          projectId={projectId}
          envId={selectedEnv.id}
          envType={selectedEnv.type}
          environments={environments}
          envDraft={envDraft}
          onEnvDraftChange={setEnvDraft}
        />
      )}

      {localSubTab === "logs" && <LogsViewerPanel envId={selectedEnv.id} />}

      {localSubTab === "notes" && (
        <EnvNotesPanel projectId={projectId} projectName={projectName} />
      )}

      <AlertDialog
        open={pendingAction !== null}
        onOpenChange={(open) => {
          if (!open) setPendingAction(null);
        }}
        title={discardDialogTitle}
        description={discardDialogDescription}
        confirmLabel="Discard & Switch"
        confirmVariant="destructive"
        onConfirm={handleConfirmDiscard}
      />
    </div>
  );
}
