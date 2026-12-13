import { Database, Layers, RefreshCw } from "lucide-react";
import { Environment } from "./types";
import { useSyncHistoryQuery, useCancelSyncMutation } from "./hooks";
import { PushPanel } from "./components/PushPanel";
import { UpdatesSyncPanel } from "./components/UpdatesSyncPanel";
import { SyncHistoryRow } from "./components/SyncHistoryRow";
import { Pagination, ErrorState } from "@/components/crud";
import { Button } from "@/components/ui/button";
import { useState } from "react";

export function SyncTab({
  projectId,
  environments,
}: {
  projectId: number;
  environments: Environment[];
}) {
  const [page, setPage] = useState(1);
  const [syncMode, setSyncMode] = useState<"data" | "updates">("data");
  const envIds = environments.map((e) => e.id).join(",");

  const {
    data: historyData,
    isLoading: historyLoading,
    isError: historyError,
    refetch: refetchHistory,
  } = useSyncHistoryQuery(projectId, envIds, environments.length > 0, page);

  const cancelHistoryMutation = useCancelSyncMutation(projectId);

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="rounded-xl border border-border/75 bg-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 shadow-2xs">
        <div className="space-y-1 min-w-0 flex-1">
          <h3 className="text-base font-semibold tracking-tight">
            Sync Environments
          </h3>
          <p className="text-xs sm:text-sm text-muted-foreground">
            {syncMode === "updates"
              ? "Compare WordPress Core, Plugins, and Themes and promote tested Composer updates safely without touching live data."
              : "Copy the database, site files, or both between environments with preflight checks and safety backups."}
          </p>
        </div>

        {environments.length >= 2 && (
          <div className="flex items-center gap-1 rounded-xl border border-border/70 bg-muted/50 p-1 shrink-0">
            <Button
              type="button"
              size="sm"
              variant={syncMode === "data" ? "default" : "ghost"}
              className="h-8 px-3 text-xs"
              onClick={() => setSyncMode("data")}
            >
              <Database className="h-3.5 w-3.5 mr-1.5" />
              Data &amp; Files
            </Button>
            <Button
              type="button"
              size="sm"
              variant={syncMode === "updates" ? "default" : "ghost"}
              className="h-8 px-3 text-xs"
              onClick={() => setSyncMode("updates")}
            >
              <Layers className="h-3.5 w-3.5 mr-1.5" />
              Updates (Composer)
            </Button>
          </div>
        )}
      </div>

      {environments.length < 2 ? (
        <div className="text-center py-12 text-muted-foreground border border-dashed rounded-xl bg-card/40">
          <RefreshCw className="h-10 w-10 mx-auto mb-3 opacity-40" />
          <p className="font-medium">Need at least 2 environments to sync</p>
          <p className="text-sm mt-1">
            Add environments in the Environments tab
          </p>
        </div>
      ) : syncMode === "updates" ? (
        <UpdatesSyncPanel projectId={projectId} environments={environments} />
      ) : (
        <PushPanel projectId={projectId} environments={environments} />
      )}

      <div className="space-y-3">
        <h4 className="text-sm font-semibold">Sync History</h4>

        {historyError ? (
          <ErrorState
            title="Sync history could not be loaded"
            description="The request failed. Retry to check recent sync jobs."
            onRetry={() => void refetchHistory()}
          />
        ) : historyLoading ? (
          <div className="border rounded-xl text-center py-8 text-muted-foreground text-sm bg-card/40">
            Loading sync history…
          </div>
        ) : !historyData?.data?.length ? (
          <div className="border rounded-xl text-center py-8 text-muted-foreground text-sm bg-card/40">
            No sync jobs yet for this project.
          </div>
        ) : (
          <div className="border rounded-xl overflow-hidden bg-card">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
              <thead className="border-b bg-muted/40">
                <tr>
                  <th className="text-left px-4 py-2.5 text-xs font-medium text-muted-foreground">
                    Status
                  </th>
                  <th className="text-left px-2 py-2.5 text-xs font-medium text-muted-foreground">
                    Type
                  </th>
                  <th className="text-left px-2 py-2.5 text-xs font-medium text-muted-foreground">
                    Started
                  </th>
                  <th className="text-left px-2 py-2.5 text-xs font-medium text-muted-foreground">
                    Duration
                  </th>
                  <th className="text-left px-2 py-2.5 text-xs font-medium text-muted-foreground">
                    Details
                  </th>
                  <th className="py-2.5 pr-4 pl-2 w-16" />
                </tr>
              </thead>
              <tbody>
                {historyData.data.map((row) => (
                  <SyncHistoryRow
                    key={row.id}
                    row={row}
                    onCancel={cancelHistoryMutation.mutate}
                    isCancelling={cancelHistoryMutation.isPending}
                  />
                ))}
              </tbody>
            </table>
            </div>
          </div>
        )}
        {historyData && historyData.total > 10 && (
          <Pagination
            page={page}
            totalPages={Math.ceil(historyData.total / 10)}
            onPageChange={setPage}
          />
        )}
      </div>
    </div>
  );
}
export default SyncTab;
