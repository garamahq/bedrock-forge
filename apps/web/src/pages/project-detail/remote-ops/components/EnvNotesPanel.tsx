import React, { useState } from "react";
import { Pencil, Pin, Plus, StickyNote, Trash2 } from "lucide-react";
import { EmptyState, ErrorState } from "@/components/crud";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  useCreateProjectNoteMutation,
  useDeleteProjectNoteMutation,
  useProjectNotesQuery,
  useUpdateProjectNoteMutation,
} from "../hooks";
import type { ResourceNote } from "../types";

interface EnvNotesPanelProps {
  projectId: number;
  projectName: string;
}

export function EnvNotesPanel({
  projectId,
  projectName,
}: EnvNotesPanelProps): React.ReactElement {
  const [newBody, setNewBody] = useState("");
  const [newPinned, setNewPinned] = useState(false);
  const [editingNote, setEditingNote] = useState<ResourceNote | null>(null);
  const [editBody, setEditBody] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ResourceNote | null>(null);

  const notesQuery = useProjectNotesQuery(projectId, true);
  const createMutation = useCreateProjectNoteMutation(projectId, () => {
    setNewBody("");
    setNewPinned(false);
  });
  const updateMutation = useUpdateProjectNoteMutation(projectId);
  const deleteMutation = useDeleteProjectNoteMutation(projectId);

  const handleCreateNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBody.trim()) return;
    createMutation.mutate({ body: newBody.trim(), pinned: newPinned });
  };

  const handleSaveEdit = (note: ResourceNote) => {
    if (!editBody.trim()) return;
    updateMutation.mutate(
      { noteId: note.id, body: editBody.trim() },
      {
        onSuccess: () => {
          setEditingNote(null);
          setEditBody("");
        },
      },
    );
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            Operations Notes — {projectName}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateNote} className="space-y-3">
            <Textarea
              value={newBody}
              onChange={(e) => setNewBody(e.target.value)}
              placeholder="Add a project note (deployment quirks, credentials location, release checklist)..."
              rows={3}
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="pin-new-note"
                  checked={newPinned}
                  onCheckedChange={(checked) => setNewPinned(checked === true)}
                />
                <Label htmlFor="pin-new-note" className="text-xs">
                  Pin note to top
                </Label>
              </div>
              <Button
                type="submit"
                disabled={!newBody.trim() || createMutation.isPending}
                className="gap-1.5"
              >
                <Plus className="h-4 w-4" />
                {createMutation.isPending ? "Saving..." : "Save Note"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {notesQuery.isError ? (
        <ErrorState
          title="Unable to load notes"
          description={
            notesQuery.error instanceof Error
              ? notesQuery.error.message
              : "Could not load project notes."
          }
          onRetry={() => void notesQuery.refetch()}
        />
      ) : notesQuery.isLoading ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          Loading notes...
        </p>
      ) : !notesQuery.data?.length ? (
        <EmptyState
          icon={StickyNote}
          title="No project notes yet"
          description="Record team runbooks, deployment reminders, or environment caveats here."
        />
      ) : (
        <div className="space-y-3">
          {notesQuery.data.map((note) => {
            const isEditing = editingNote?.id === note.id;
            return (
              <Card key={note.id}>
                <CardContent className="space-y-3 pt-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {note.pinned && (
                        <Badge variant="secondary" className="gap-1">
                          <Pin className="h-3 w-3" />
                          Pinned
                        </Badge>
                      )}
                      <span className="text-xs text-muted-foreground">
                        Updated {new Date(note.updated_at).toLocaleString()}
                      </span>
                    </div>

                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        aria-label={note.pinned ? "Unpin note" : "Pin note"}
                        onClick={() =>
                          updateMutation.mutate({
                            noteId: note.id,
                            pinned: !note.pinned,
                          })
                        }
                      >
                        <Pin
                          className={`h-4 w-4 ${note.pinned ? "text-primary" : ""}`}
                        />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        aria-label="Edit note"
                        onClick={() => {
                          setEditingNote(note);
                          setEditBody(note.body);
                        }}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-destructive hover:text-destructive"
                        aria-label="Delete note"
                        onClick={() => setDeleteTarget(note)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>

                  {isEditing ? (
                    <div className="space-y-2">
                      <Textarea
                        aria-label="Edit note body"
                        value={editBody}
                        onChange={(e) => setEditBody(e.target.value)}
                        rows={3}
                      />
                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setEditingNote(null)}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={!editBody.trim() || updateMutation.isPending}
                          onClick={() => handleSaveEdit(note)}
                        >
                          Save
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <p className="whitespace-pre-wrap text-sm leading-relaxed">
                      {note.body}
                    </p>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="Delete project note"
        description="Are you sure you want to permanently remove this note?"
        confirmLabel="Delete"
        confirmVariant="destructive"
        isPending={deleteMutation.isPending}
        onConfirm={() => {
          if (!deleteTarget) return;
          deleteMutation.mutate(deleteTarget.id, {
            onSuccess: () => setDeleteTarget(null),
          });
        }}
      />
    </div>
  );
}
