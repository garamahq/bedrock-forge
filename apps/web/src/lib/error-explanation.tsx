import React, { useState } from "react";
import { toast } from "@/hooks/use-toast";
import { ApiError, type ApiErrorDetails } from "./api-error";
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  HelpCircle,
  RotateCcw,
} from "lucide-react";

export interface ParsedErrorExplanation {
  title: string;
  message: string;
  status?: number;
  code?: string;
  why: string;
  suggestion?: string;
  actionLabel?: string;
  actionHref?: string;
  technicalDetail?: string;
  rolledBack?: boolean;
}

function formatTechnicalDetail(
  details: ApiErrorDetails | undefined,
  rawMessage: string,
): string | undefined {
  if (details !== undefined && details !== null) {
    if (typeof details === "string") {
      return details.trim() || undefined;
    }
    if (!Array.isArray(details) && typeof details === "object") {
      const obj = details as Record<string, unknown>;
      const lines: string[] = [];
      if (typeof obj.environment === "string") {
        lines.push(`Environment: ${obj.environment}`);
      }
      if (typeof obj.file === "string") {
        lines.push(`File: ${obj.file}`);
      }
      if (typeof obj.jsonError === "string") {
        lines.push(`JSON Error: ${obj.jsonError}`);
      }
      if (Array.isArray(obj.errors) && obj.errors.length > 0) {
        lines.push("Validation errors:");
        for (const item of obj.errors) {
          lines.push(`  • ${String(item)}`);
        }
      }
      if (lines.length > 0) {
        return lines.join("\n");
      }
    }
    try {
      const pretty = JSON.stringify(details, null, 2);
      if (pretty && pretty !== "{}" && pretty !== "[]") {
        return pretty;
      }
    } catch {
      // Ignore circular structure
    }
  }
  if (rawMessage.includes("\n") || rawMessage.length > 220) {
    return rawMessage;
  }
  return undefined;
}

function summarizeMessage(rawMessage: string): string {
  const firstLine = rawMessage.split(/\r?\n/)[0]?.trim() ?? rawMessage.trim();
  if (firstLine.length <= 220) return firstLine;
  return `${firstLine.slice(0, 217)}...`;
}

export function parseErrorExplanation(
  error: unknown,
  fallbackTitle = "Operation failed",
): ParsedErrorExplanation {
  let rawMessage = "An unexpected error occurred.";
  let status: number | undefined;
  let code: string | undefined;
  let details: ApiErrorDetails | undefined;

  if (error instanceof ApiError) {
    rawMessage = error.message;
    status = error.status;
    code = error.code;
    details = error.details;
  } else if (error instanceof Error) {
    rawMessage = error.message;
  } else if (typeof error === "string") {
    rawMessage = error;
  } else if (error && typeof error === "object") {
    const obj = error as Record<string, unknown>;
    if (typeof obj.message === "string") {
      rawMessage = obj.message;
    } else if (Array.isArray(obj.message)) {
      rawMessage = obj.message.join(", ");
    }
    if (typeof obj.status === "number") {
      status = obj.status;
    }
    if (typeof obj.code === "string") {
      code = obj.code;
    }
    if (obj.details !== undefined) {
      details = obj.details as ApiErrorDetails;
    }
  }

  const message = summarizeMessage(rawMessage);
  const technicalDetail = formatTechnicalDetail(details, rawMessage);

  // Deduce "Why" and actionable suggestion based on code, error text, and HTTP status
  let why = "The server could not complete the request.";
  let suggestion: string | undefined = undefined;
  let actionLabel: string | undefined = undefined;
  let actionHref: string | undefined = undefined;

  const lowerMsg = rawMessage.toLowerCase();
  const unwrappedMsg = rawMessage.replace(/\r?\n\s*/g, "");
  const unwrappedLower = unwrappedMsg.toLowerCase();
  const rolledBack =
    lowerMsg.includes("automatically rolled back") ||
    lowerMsg.includes("rolled back target");

  const hostFromDetails =
    details &&
    typeof details === "object" &&
    !Array.isArray(details) &&
    typeof details.host === "string"
      ? details.host
      : undefined;
  const hostFromMsg =
    unwrappedMsg.match(
      /(?:could not resolve host|host\s+|repository\s+host)[:\s]+([a-z0-9.-]+\.[a-z]{2,})/i,
    )?.[1] ??
    unwrappedMsg.match(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/i)?.[1];
  const unreachableHost = hostFromDetails ?? hostFromMsg;

  const envName =
    details &&
    typeof details === "object" &&
    !Array.isArray(details) &&
    typeof details.environment === "string"
      ? details.environment
      : undefined;

  if (
    code === "COMPOSER_INVALID_JSON" ||
    (lowerMsg.includes("composer.json") && lowerMsg.includes("invalid json"))
  ) {
    why = envName
      ? `The ${envName} environment's composer.json contains a JSON syntax error, so Forge cannot inspect or modify its packages safely.`
      : "The environment's composer.json contains invalid JSON syntax and could not be parsed safely.";
    suggestion =
      "Fix the JSON syntax in composer.json (check trailing commas, missing quotes, or unclosed braces) in your repository or Files & Config tab, then run Compare again.";
  } else if (
    code === "COMPOSER_VALIDATE_FAILED" ||
    lowerMsg.includes("failed composer validate") ||
    lowerMsg.includes("composer.json failed validation")
  ) {
    why = envName
      ? `The ${envName} environment's composer.json failed Composer schema validation before changes were applied.`
      : "composer.json failed Composer schema validation before any update ran.";
    suggestion =
      "Open Technical details to see the exact schema error in composer.json, fix it on the environment, and re-run Compare.";
  } else if (rolledBack) {
    why =
      "The post-update health check detected a site error (HTTP 500 or fatal PHP autoloader failure), so Forge automatically restored the target environment to its pre-update Composer snapshot.";
    suggestion =
      "Inspect the Execution Log below to see the exact post-update error, verify the fix on your staging environment, and retry.";
  } else if (
    code === "COMPOSER_REPO_UNREACHABLE" ||
    /curl error (?:6|7|28)|could not resolve host|unreachable.*composer.*repo|http\/2\s+522/i.test(
      unwrappedLower,
    )
  ) {
    why = unreachableHost
      ? `Composer could not reach custom repository host "${unreachableHost}" (DNS resolution failed, offline, or timed out).`
      : "Composer could not reach a custom package repository host (DNS resolution failed, offline, or timed out).";
    suggestion =
      "Remove or replace the decommissioned repository in composer.json (for example switching private packages to GitHub VCS repositories or Satis), then re-run Compare.";
  } else if (
    /do not have the php curl extension|missing.*(?:curl|zip).*extension|ext-(?:curl|zip)\s+is\s+missing|requires ext-(?:curl|zip)/i.test(
      unwrappedLower,
    )
  ) {
    why =
      "The remote PHP CLI binary used to run Composer is missing the required curl or zip extension.";
    suggestion =
      "Verify that the environment has a LiteSpeed PHP CLI binary (/usr/local/lsws/lsphpXX/bin/php) with php-curl and php-zip enabled.";
  } else if (
    lowerMsg.includes("could not authenticate") ||
    lowerMsg.includes("authentication required") ||
    lowerMsg.includes("permission denied (publickey)") ||
    (lowerMsg.includes("composer") && lowerMsg.includes("401"))
  ) {
    why =
      "Composer could not authenticate against a private Git/VCS package repository on the remote server.";
    suggestion =
      "Check the server's Composer auth.json token or SSH deploy key permissions for that private repository.";
  } else if (
    lowerMsg.includes("composer lockfile mismatch") ||
    lowerMsg.includes("fixed to") && lowerMsg.includes("by a partial update")
  ) {
    why =
      "composer.json specifies newer plugin version constraints than composer.lock, so Composer blocks partial updates of WordPress Core alone.";
    suggestion =
      "Use 'Sync Lockfile & Retry' to update the drifted plugins together with WordPress Core, or align composer.lock via Sync / Plugins first.";
  } else if (
    lowerMsg.includes("could not read username") ||
    (lowerMsg.includes("authentication failed") && lowerMsg.includes("github")) ||
    (lowerMsg.includes("atomic extension manager") && lowerMsg.includes("repository not found"))
  ) {
    why =
      "GitHub rejected the repository clone because the repository is private or requires a Personal Access Token (PAT).";
    suggestion =
      "Add a valid GitHub Personal Access Token with repository read access in Settings → Integrations → GitHub, then retry.";
    actionLabel = "Configure GitHub Token";
    actionHref = "/settings/integrations?subtab=github";
  } else if (
    lowerMsg.includes("your requirements could not be resolved") ||
    lowerMsg.includes("selective composer update failed") ||
    lowerMsg.includes("could not find package")
  ) {
    why =
      "Composer hit a dependency constraint or version conflict between the selected package(s) and existing packages on Target.";
    suggestion =
      "Review version constraints in composer.json on Source and Target, include dependent packages together, or use Full Composer Lock mode to align lockfiles.";
  } else if (
    lowerMsg.includes("unable to exec") ||
    lowerMsg.includes("ssh server rejected") ||
    lowerMsg.includes("not connected") ||
    lowerMsg.includes("connection refused")
  ) {
    why =
      "Forge lost or could not start an SSH command session on the target server.";
    suggestion =
      "Verify server SSH reachability and host credentials in Servers, check the execution log, and retry once the connection is healthy.";
    actionLabel = "View Servers";
    actionHref = "/servers";
  } else if (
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
    code,
    why,
    suggestion,
    actionLabel,
    actionHref,
    technicalDetail,
    rolledBack: rolledBack || undefined,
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
  const [showTech, setShowTech] = useState(false);
  const [copied, setCopied] = useState(false);
  const exp = parseErrorExplanation(error, title);

  const handleCopy = () => {
    const text = [
      exp.title,
      exp.code ? `Code: ${exp.code}` : null,
      exp.message,
      exp.technicalDetail ?? null,
    ]
      .filter(Boolean)
      .join("\n\n");
    void navigator.clipboard?.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      className={`rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-destructive dark:text-destructive-foreground ${className}`}
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="h-5 w-5 shrink-0 mt-0.5 text-destructive" />
        <div className="space-y-2 text-sm flex-1 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{exp.title}</span>
              {exp.code && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-destructive/15 border border-destructive/30">
                  {exp.code}
                </span>
              )}
              {exp.rolledBack && (
                <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-warning/20 text-warning-foreground border border-warning/40">
                  <RotateCcw className="h-2.5 w-2.5" />
                  Rolled back
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 text-[11px] opacity-75 hover:opacity-100"
              title="Copy error details"
            >
              {copied ? (
                <Check className="h-3 w-3" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <p className="text-xs font-mono bg-destructive/15 p-2 rounded break-words">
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
          {exp.technicalDetail && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowTech((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium opacity-80 hover:opacity-100"
              >
                {showTech ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
                Technical details
              </button>
              {showTech && (
                <pre className="mt-1.5 max-h-48 overflow-auto rounded bg-background/80 p-2 text-[11px] font-mono text-foreground border border-destructive/20 whitespace-pre-wrap break-words">
                  {exp.technicalDetail}
                </pre>
              )}
            </div>
          )}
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
