import React from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function SaveProjectViewDialog({
  open,
  onOpenChange,
  savedViewName,
  onSavedViewNameChange,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  savedViewName: string;
  onSavedViewNameChange: (value: string) => void;
  onSave: () => void;
}): React.ReactElement {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Save this project view</DialogTitle>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="saved-project-view-name">View name</Label>
          <Input
            id="saved-project-view-name"
            value={savedViewName}
            onChange={(event) => onSavedViewNameChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && savedViewName.trim()) {
                event.preventDefault();
                onSave();
              }
            }}
            maxLength={60}
            placeholder="Production sites for Acme"
            autoFocus
          />
          <p className="text-xs text-muted-foreground">
            Saves the current search, client, server, and status filters in this
            browser.
          </p>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={onSave}
            disabled={!savedViewName.trim()}
          >
            Save view
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
