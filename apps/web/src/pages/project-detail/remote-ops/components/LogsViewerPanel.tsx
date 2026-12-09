import React, { useState } from "react";
import { Download, FileText, RefreshCw, ScrollText } from "lucide-react";
import { EmptyState, ErrorState } from "@/components/crud";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  useDownloadRemoteFileMutation,
  useRemoteFileTailQuery,
  useRemoteFilesQuery,
} from "../hooks";

interface LogsViewerPanelProps {
  envId: number;
}

export function LogsViewerPanel({ envId }: LogsViewerPanelProps): React.ReactElement {
  const [selectedLogPath, setSelectedLogPath] = useState<string | null>(null);
  const [tailLines, setTailLines] = useState<number>(200);
  const [liveTail, setLiveTail] = useState<boolean>(false);

  const rootFilesQuery = useRemoteFilesQuery(envId, undefined, true);
  const logsRootPath = rootFilesQuery.data?.roots.find((r) => r.key === "logs")?.path;

  const logsDirQuery = useRemoteFilesQuery(
    envId,
    logsRootPath,
    Boolean(logsRootPath),
  );
  const tailQuery = useRemoteFileTailQuery(envId, selectedLogPath, tailLines, liveTail);
  const downloadMutation = useDownloadRemoteFileMutation(envId);

  const logFiles = (logsDirQuery.data?.items ?? rootFilesQuery.data?.items ?? []).filter(
    (item) => item.type === "file",
  );

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      <Card className="lg:col-span-4">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Log Files</CardTitle>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-8 w-8"
              aria-label="Refresh log list"
              onClick={() => {
                if (logsRootPath) {
                  void logsDirQuery.refetch();
                } else {
                  void rootFilesQuery.refetch();
                }
              }}
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
          </div>
          {logsRootPath && (
            <p className="truncate font-mono text-xs text-muted-foreground" title={logsRootPath}>
              {logsRootPath}
            </p>
          )}
        </CardHeader>

        <CardContent>
          {logsDirQuery.isError ? (
            <ErrorState
              title="Unable to list logs"
              description={
                logsDirQuery.error instanceof Error
                  ? logsDirQuery.error.message
                  : "Logs directory unavailable."
              }
              onRetry={() => void logsDirQuery.refetch()}
              className="py-8"
            />
          ) : logFiles.length === 0 ? (
            <EmptyState
              icon={ScrollText}
              title="No log files found"
              description="No log files exist in the environment logs directory."
              className="py-8"
            />
          ) : (
            <div className="max-h-[420px] space-y-1 overflow-y-auto">
              {logFiles.map((item) => {
                const isActive = selectedLogPath === item.path;
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => setSelectedLogPath(item.path)}
                    className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      isActive
                        ? "bg-primary/10 font-semibold text-primary"
                        : "hover:bg-muted/50"
                    }`}
                  >
                    <FileText className="h-4 w-4 shrink-0" />
                    <span className="truncate font-mono">{item.name}</span>
                  </button>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="lg:col-span-8">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle className="truncate font-mono text-sm">
              {selectedLogPath ?? "Live Log Tail"}
            </CardTitle>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <Switch
                  id="live-tail-switch"
                  checked={liveTail}
                  onCheckedChange={setLiveTail}
                  disabled={!selectedLogPath}
                />
                <Label htmlFor="live-tail-switch" className="text-xs">
                  Live Tail (3s)
                </Label>
              </div>

              <div className="w-28">
                <Select
                  value={String(tailLines)}
                  onValueChange={(value) => setTailLines(Number(value))}
                >
                  <SelectTrigger aria-label="Log line count" className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="100">100 lines</SelectItem>
                    <SelectItem value="200">200 lines</SelectItem>
                    <SelectItem value="500">500 lines</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-8 w-8"
                aria-label="Refresh log tail"
                onClick={() => void tailQuery.refetch()}
                disabled={!selectedLogPath || tailQuery.isFetching}
              >
                <RefreshCw
                  className={`h-4 w-4 ${tailQuery.isFetching ? "animate-spin" : ""}`}
                />
              </Button>

              {selectedLogPath && (
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-8 w-8"
                  aria-label="Download active log"
                  onClick={() => downloadMutation.mutate(selectedLogPath)}
                  disabled={downloadMutation.isPending}
                >
                  <Download className="h-4 w-4" />
                </Button>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent>
          {!selectedLogPath ? (
            <EmptyState
              icon={ScrollText}
              title="Select a log file"
              description="Choose a log file on the left to inspect recent lines or enable live tailing."
              className="py-12"
            />
          ) : tailQuery.isError ? (
            <ErrorState
              title="Failed to tail log"
              description={
                tailQuery.error instanceof Error
                  ? tailQuery.error.message
                  : "Unable to read remote log lines."
              }
              onRetry={() => void tailQuery.refetch()}
              className="py-10"
            />
          ) : (
            <pre className="max-h-[460px] overflow-auto rounded-lg border border-border/60 bg-muted/40 p-3 font-mono text-xs leading-relaxed">
              {tailQuery.isLoading
                ? "Tailing log..."
                : tailQuery.data?.lines.length
                  ? tailQuery.data.lines.join("\n")
                  : "(Log file is empty)"}
            </pre>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
