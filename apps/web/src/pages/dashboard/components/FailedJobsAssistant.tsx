import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  AlertCircle,
  RotateCcw,
  X,
  ChevronRight,
  Terminal,
  Clock,
  Sparkles,
} from "lucide-react";
import { parseErrorExplanation } from "@/lib/error-explanation";

interface JobItem {
  id: number;
  queue_name: string;
  job_type: string | null;
  status: string;
  progress: number;
  last_error?: string | null;
  payload?: Record<string, unknown> | null;
  created_at: string;
  environment?: {
    id?: number;
    url: string;
    project?: { id: number; name: string };
  } | null;
}

interface FailedJobsAssistantProps {
  failedJobs: JobItem[];
  onRetry: (job: JobItem) => void;
  isRetrying?: boolean;
}

export function FailedJobsAssistant({
  failedJobs,
  onRetry,
  isRetrying,
}: FailedJobsAssistantProps) {
  const [dismissedIds, setDismissedIds] = useState<number[]>(() => {
    try {
      const stored = localStorage.getItem("forge_dismissed_failed_jobs");
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });

  const [expandedLogId, setExpandedLogId] = useState<number | null>(null);

  const activeJobs = (failedJobs || []).filter(
    (j) => !dismissedIds.includes(j.id),
  );

  if (activeJobs.length === 0) return null;

  const handleDismiss = (id: number) => {
    const updated = [...dismissedIds, id];
    setDismissedIds(updated);
    try {
      localStorage.setItem(
        "forge_dismissed_failed_jobs",
        JSON.stringify(updated),
      );
    } catch {
      // ignore
    }
  };

  const handleDismissAll = () => {
    const updated = [...dismissedIds, ...activeJobs.map((j) => j.id)];
    setDismissedIds(updated);
    try {
      localStorage.setItem(
        "forge_dismissed_failed_jobs",
        JSON.stringify(updated),
      );
    } catch {
      // ignore
    }
  };

  return (
    <div className="relative overflow-hidden rounded-xl border border-destructive/25 bg-destructive/5 p-4 transition-all duration-200">
      <div className="flex items-center justify-between gap-4 pb-3 border-b border-destructive/15">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
            <AlertCircle className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
              Action Required
              <StatusBadge
                status="failed"
                label={`${activeJobs.length} ${activeJobs.length === 1 ? "issue" : "issues"}`}
                className="text-[10px] px-1.5 py-0"
              />
            </h3>
            <p className="text-xs text-muted-foreground">
              Review and retry failed background operations
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {activeJobs.length > 1 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs text-muted-foreground hover:text-foreground"
              onClick={handleDismissAll}
            >
              Dismiss all
            </Button>
          )}
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="h-7 text-xs gap-1 text-muted-foreground hover:text-foreground"
          >
            <Link to="/activity?status=failed">
              Activity log <ChevronRight className="h-3 w-3" />
            </Link>
          </Button>
        </div>
      </div>

      <div className="mt-3 space-y-2.5">
        {activeJobs.slice(0, 3).map((job) => {
          const exp = parseErrorExplanation(
            job.last_error || "Job failed during execution",
          );
          const isLogExpanded = expandedLogId === job.id;
          const isTimeout = (job.last_error || "").includes("timed out");

          return (
            <div
              key={job.id}
              className="rounded-lg border border-border/50 bg-card/80 p-3 transition-colors hover:border-border"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap text-xs">
                    <span className="font-semibold text-foreground capitalize">
                      {job.job_type?.replace(":", " ") || job.queue_name}
                    </span>
                    {job.environment?.project?.name && (
                      <span className="text-muted-foreground">
                        for{" "}
                        <strong className="text-foreground font-medium">
                          {job.environment.project.name}
                        </strong>
                      </span>
                    )}
                    <span className="text-muted-foreground/75 flex items-center gap-1 text-[11px] tabular-nums">
                      <Clock className="h-3 w-3" />
                      {new Date(job.created_at).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>

                  {/* Clean human summary */}
                  <p className="text-xs text-foreground/90 font-medium">
                    {isTimeout
                      ? "Operation exceeded previous 30s limit during large site compression."
                      : exp.message}
                  </p>

                  <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                    <Sparkles className="h-3 w-3 text-primary shrink-0" />
                    <span>
                      {isTimeout
                        ? "Timeout limits have been expanded. Click Retry to run the backup with generous time limits."
                        : exp.suggestion || exp.why}
                    </span>
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                  <Button
                    size="sm"
                    variant="default"
                    className="h-7 text-xs gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90"
                    onClick={() => onRetry(job)}
                    disabled={isRetrying}
                  >
                    <RotateCcw className={`h-3 w-3 ${isRetrying ? "animate-spin" : ""}`} />
                    Retry
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs text-muted-foreground hover:text-foreground px-2"
                    onClick={() =>
                      setExpandedLogId(isLogExpanded ? null : job.id)
                    }
                    title="View Raw Command"
                    aria-label="View Raw Command"
                  >
                    <Terminal className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                    onClick={() => handleDismiss(job.id)}
                    title="Dismiss"
                    aria-label="Dismiss"
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>

              {/* Raw log inspection on demand */}
              {isLogExpanded && job.last_error && (
                <div className="mt-2.5 pt-2 border-t border-border/40 text-[11px]">
                  <p className="text-muted-foreground font-mono text-[10px] uppercase mb-1">
                    Raw error output:
                  </p>
                  <div className="rounded bg-muted/80 p-2 font-mono text-[11px] text-destructive break-all select-all">
                    {job.last_error}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
