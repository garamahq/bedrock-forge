import React from "react";
import { toast } from "@/hooks/use-toast";
import { ApiError } from "./api-client";
import { AlertCircle, HelpCircle, ArrowRight } from "lucide-react";

export interface ParsedErrorExplanation {
  title: string;
  message: string;
  status?: number;
  why: string;
  suggestion?: string;
  actionLabel?: string;
  actionHref?: string;
}

export function parseErrorExplanation(
  error: unknown,
  fallbackTitle = "Operation failed",
): ParsedErrorExplanation {
  let message = "An unexpected error occurred.";
  let status: number | undefined;

  if (error instanceof ApiError) {
    message = error.message;
    status = error.status;
  } else if (error instanceof Error) {
    message = error.message;
  } else if (typeof error === "string") {
    message = error;
  } else if (error && typeof error === "object") {
    const obj = error as Record<string, unknown>;
    if (typeof obj.message === "string") {
      message = obj.message;
    } else if (Array.isArray(obj.message)) {
      message = obj.message.join(", ");
    }
    if (typeof obj.status === "number") {
      status = obj.status;
    }
  }

  // Deduce "Why" and actionable suggestion based on error text and status
  let why = "The server could not complete the request.";
  let suggestion: string | undefined = undefined;
  let actionLabel: string | undefined = undefined;
  let actionHref: string | undefined = undefined;

  const lowerMsg = message.toLowerCase();

  if (
    lowerMsg.includes("google drive folder id") ||
    lowerMsg.includes("google_drive_folder_id")
  ) {
    why =
      "Bedrock Forge stores backup archives in Google Drive via rclone for off-site disaster recovery. Every environment requires an assigned folder ID.";
    suggestion =
      "Go to Projects → Environments → Edit Environment, and provide your Google Drive folder ID or folder URL.";
    actionLabel = "Configure Environments";
    actionHref = "/projects";
  } else if (
    lowerMsg.includes("rclone") ||
    lowerMsg.includes("google drive not configured")
  ) {
    why =
      "Google Drive OAuth integration is not connected on this Forge instance.";
    suggestion =
      "An administrator needs to connect Google Drive in Settings → Google Drive.";
    actionLabel = "Open Settings";
    actionHref = "/settings";
  } else if (
    lowerMsg.includes("already has an active") ||
    status === 409 ||
    lowerMsg.includes("conflict")
  ) {
    why =
      "Another operation (such as a backup, restore, or sync) is currently queued or in-flight for this environment.";
    suggestion =
      "Wait for the active operation to complete in the Activity panel before starting another.";
    actionLabel = "View Activity";
    actionHref = "/activity";
  } else if (status === 401 || lowerMsg.includes("unauthorized")) {
    why = "Your session is invalid, expired, or you are not signed in.";
    suggestion = "Please log in again to refresh your authentication token.";
    actionLabel = "Log In";
    actionHref = "/login";
  } else if (status === 403 || lowerMsg.includes("forbidden")) {
    why =
      "Your current user account does not have permission for this action (Manager or Admin required).";
    suggestion = "Contact an administrator to request elevated permissions.";
  } else if (status === 404 || lowerMsg.includes("not found")) {
    why = "The requested environment, project, or backup record does not exist or has been removed.";
    suggestion = "Refresh the page to ensure your view is up to date.";
  } else if (status === 400 || lowerMsg.includes("bad request")) {
    why = "The request was rejected due to missing or invalid input parameters.";
    suggestion = "Verify all fields and selections match the expected format.";
  } else if (status && status >= 500) {
    why = "The server encountered an internal failure while executing the operation.";
    suggestion = "Check system health and server logs, or retry in a few moments.";
  }

  return {
    title: fallbackTitle,
    message,
    status,
    why,
    suggestion,
    actionLabel,
    actionHref,
  };
}

/**
 * Display an informative, beautifully formatted error toast explaining
 * the exact reason and actionable guidance.
 */
export function showEnhancedErrorToast(
  error: unknown,
  fallbackTitle = "Action failed",
) {
  const exp = parseErrorExplanation(error, fallbackTitle);

  toast({
    title: exp.title,
    variant: "destructive",
    description: (
      <div className="space-y-2 mt-1 text-xs">
        <div className="font-medium text-destructive-foreground flex items-start gap-1.5">
          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span>{exp.message}</span>
        </div>

        <div className="bg-destructive/15 dark:bg-destructive/25 p-2 rounded border border-destructive/20 text-destructive-foreground/90">
          <p className="font-semibold flex items-center gap-1 mb-0.5 text-[11px]">
            <HelpCircle className="h-3 w-3 shrink-0" />
            Why this happened:
          </p>
          <p className="opacity-90">{exp.why}</p>
        </div>

        {exp.suggestion && (
          <div className="text-[11px] opacity-90 pl-1 border-l-2 border-destructive-foreground/40">
            <span className="font-medium">How to fix: </span>
            {exp.suggestion}
          </div>
        )}

        {exp.status && (
          <div className="text-[10px] opacity-70">
            HTTP Code: <span className="font-mono">{exp.status}</span>
          </div>
        )}
      </div>
    ),
  });
}

/**
 * Reusable inline Error Explanation Card for banners, modals, and tables
 */
export function InlineErrorAlert({
  error,
  title,
  className = "",
}: {
  error: unknown;
  title?: string;
  className?: string;
}) {
  const exp = parseErrorExplanation(error, title);

  return (
    <div
      className={`rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-destructive dark:text-destructive-foreground ${className}`}
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="h-5 w-5 shrink-0 mt-0.5 text-destructive" />
        <div className="space-y-2 text-sm flex-1">
          <div className="font-semibold">{exp.title}</div>
          <p className="text-xs font-mono bg-destructive/15 p-1.5 rounded">
            {exp.message}
          </p>
          <div className="text-xs space-y-1">
            <p>
              <strong className="font-medium">Why: </strong>
              {exp.why}
            </p>
            {exp.suggestion && (
              <p>
                <strong className="font-medium">Remedy: </strong>
                {exp.suggestion}
              </p>
            )}
          </div>
          {exp.actionLabel && exp.actionHref && (
            <div className="pt-1">
              <a
                href={exp.actionHref}
                className="inline-flex items-center text-xs font-medium underline gap-1 hover:opacity-80"
              >
                {exp.actionLabel}
                <ArrowRight className="h-3 w-3" />
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
