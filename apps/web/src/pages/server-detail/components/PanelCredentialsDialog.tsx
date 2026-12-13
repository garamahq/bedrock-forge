import React, { useState } from "react";
import { Copy, ExternalLink, Eye, EyeOff, Lock } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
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
import type { PanelCredentials } from "../types";

export function PanelCredentialsDialog({
  open,
  onOpenChange,
  serverName,
  creds,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  serverName: string;
  creds: PanelCredentials;
}): React.ReactElement {
  const [showPassword, setShowPassword] = useState(false);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Lock className="h-5 w-5 text-primary" />
            Control Panel Credentials
          </DialogTitle>
          <DialogDescription>
            Credentials for accessing the control panel on {serverName}.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-3">
          {creds.url && (
            <div className="space-y-1.5">
              <Label
                htmlFor="panel-creds-url"
                className="text-xs font-semibold text-muted-foreground"
              >
                Panel URL
              </Label>
              <div className="flex gap-2">
                <Input
                  id="panel-creds-url"
                  value={creds.url}
                  readOnly
                  className="font-mono text-xs bg-muted/40 select-all"
                />
                <Button
                  variant="outline"
                  size="icon"
                  className="shrink-0"
                  aria-label="Copy control panel URL"
                  onClick={() => {
                    void navigator.clipboard.writeText(creds.url || "");
                    toast({ title: "URL copied to clipboard" });
                  }}
                >
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label
              htmlFor="panel-creds-user"
              className="text-xs font-semibold text-muted-foreground"
            >
              Username
            </Label>
            <div className="flex gap-2">
              <Input
                id="panel-creds-user"
                value={creds.username}
                readOnly
                className="font-mono text-xs bg-muted/40 select-all"
              />
              <Button
                variant="outline"
                size="icon"
                className="shrink-0"
                aria-label="Copy control panel username"
                onClick={() => {
                  void navigator.clipboard.writeText(creds.username);
                  toast({ title: "Username copied to clipboard" });
                }}
              >
                <Copy className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {creds.password && (
            <div className="space-y-1.5">
              <Label
                htmlFor="panel-creds-pass"
                className="text-xs font-semibold text-muted-foreground"
              >
                Password
              </Label>
              <div className="flex gap-2">
                <Input
                  id="panel-creds-pass"
                  type={showPassword ? "text" : "password"}
                  value={creds.password}
                  readOnly
                  className="font-mono text-xs bg-muted/40 select-all"
                />
                <Button
                  variant="outline"
                  size="icon"
                  className="shrink-0"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  className="shrink-0"
                  aria-label="Copy control panel password"
                  onClick={() => {
                    void navigator.clipboard.writeText(creds.password || "");
                    toast({ title: "Password copied to clipboard" });
                  }}
                >
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
        </div>
        <DialogFooter className="flex sm:justify-between items-center gap-2">
          <div className="text-xs text-muted-foreground italic sm:text-left flex-1">
            Copy credentials before proceeding.
          </div>
          <div className="flex gap-2 shrink-0">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              Dismiss
            </Button>
            {creds.url && (
              <Button
                size="sm"
                className="gap-1.5"
                onClick={() => {
                  window.open(creds.url, "_blank", "noopener,noreferrer");
                  onOpenChange(false);
                }}
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Go to Panel
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
