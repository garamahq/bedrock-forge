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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
    <Tabs
      value={localSubTab}
      onValueChange={handleSubTabRequest}
      className="space-y-4"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <TabsList aria-label="Files and config sections">
          <TabsTrigger value="files">
            <FileCode2 className="h-3.5 w-3.5" />
            <span>Files</span>
          </TabsTrigger>
          <TabsTrigger value="env">
            <KeyRound className="h-3.5 w-3.5" />
            <span>.env Editor</span>
          </TabsTrigger>
          <TabsTrigger value="logs">
            <ScrollText className="h-3.5 w-3.5" />
            <span>Logs</span>
          </TabsTrigger>
          <TabsTrigger value="notes">
            <StickyNote className="h-3.5 w-3.5" />
            <span>Notes</span>
          </TabsTrigger>
        </TabsList>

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

      <TabsContent value="files" className="mt-0">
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
      </TabsContent>

      <TabsContent value="env" className="mt-0">
        <EnvEditorPanel
          projectId={projectId}
          envId={selectedEnv.id}
          envType={selectedEnv.type}
          environments={environments}
          envDraft={envDraft}
          onEnvDraftChange={setEnvDraft}
        />
      </TabsContent>

      <TabsContent value="logs" className="mt-0">
        <LogsViewerPanel envId={selectedEnv.id} />
      </TabsContent>

      <TabsContent value="notes" className="mt-0">
        <EnvNotesPanel projectId={projectId} projectName={projectName} />
      </TabsContent>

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
    </Tabs>
  );
}
