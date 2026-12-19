import { CheckCircle2, XCircle } from "lucide-react";
import { Separator } from "@/components/ui/separator";
import { Pagination } from "@/components/crud";
import { getEventLabel, type NotificationLog } from "./types";

const LOG_PAGE_SIZE = 15;

export function DeliveryLogsSection({
  logs,
  page,
  onPageChange,
}: {
  logs: NotificationLog[];
  page: number;
  onPageChange: (page: number) => void;
}) {
  if (logs.length === 0) return null;

  return (
    <div>
      <Separator className="mb-4" />
      <h2 className="text-base font-semibold mb-3">Recent Dispatch Logs</h2>
      <div className="rounded-xl border border-border/75 bg-card overflow-hidden shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border/60 bg-muted/45">
              <tr>
                <th className="px-4 py-2.5 text-left text-xs font-semibold text-muted-foreground">
                  Channel
                </th>
                <th className="px-4 py-2.5 text-left text-xs font-semibold text-muted-foreground">
                  Event
                </th>
                <th className="px-4 py-2.5 text-left text-xs font-semibold text-muted-foreground">
                  Status
                </th>
                <th className="px-4 py-2.5 text-left text-xs font-semibold text-muted-foreground">
                  Error
                </th>
                <th className="px-4 py-2.5 text-left text-xs font-semibold text-muted-foreground">
                  Time
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {logs
                .slice((page - 1) * LOG_PAGE_SIZE, page * LOG_PAGE_SIZE)
                .map((log) => (
                  <tr
                    key={log.id}
                    className="hover:bg-muted/30 transition-colors"
                  >
                    <td className="px-4 py-2 text-muted-foreground">
                      {log.channel?.name ?? "—"}
                    </td>
                    <td className="px-4 py-2 text-xs">
                      <span className="font-medium text-foreground">
                        {getEventLabel(log.event_type)}
                      </span>
                    </td>
                    <td className="px-4 py-2">
                      {log.status === "sent" ? (
                        <CheckCircle2 className="h-4 w-4 text-success" />
                      ) : (
                        <XCircle className="h-4 w-4 text-destructive" />
                      )}
                    </td>
                    <td className="px-4 py-2 text-xs text-muted-foreground truncate max-w-xs">
                      {log.error ?? "—"}
                    </td>
                    <td className="px-4 py-2 text-muted-foreground text-xs tabular-nums">
                      {new Date(log.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="mt-3">
        <Pagination
          page={page}
          totalPages={Math.ceil(logs.length / LOG_PAGE_SIZE)}
          onPageChange={onPageChange}
        />
      </div>
    </div>
  );
}
