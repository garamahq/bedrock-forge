import { useState } from "react";
import { Link } from "react-router-dom";
import { Bell, Check, CheckCheck, ExternalLink } from "lucide-react";
import { PageHeader, Pagination, ErrorState } from "@/components/crud";
import { EmptyState } from "@/components/ui/EmptyState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useInboxNotifications,
  useMarkAllInboxNotificationsRead,
  useMarkInboxNotificationRead,
} from "./inbox/hooks";

const PAGE_LIMIT = 20;

export function InboxPage() {
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);

  const { data, isLoading, isError, refetch } = useInboxNotifications({
    page,
    limit: PAGE_LIMIT,
    unreadOnly,
  });

  const markOneMutation = useMarkInboxNotificationRead();
  const markAllMutation = useMarkAllInboxNotificationsRead();

  const items = data?.data ?? [];
  const totalPages = data?.totalPages ?? 1;
  const hasUnread = items.some((item) => !item.is_read);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notification Inbox"
        description="Operational alerts and incidents assigned to your account."
        icon={<Bell className="h-4 w-4" />}
      >
        <Button
          variant="outline"
          size="sm"
          onClick={() => markAllMutation.mutate()}
          disabled={markAllMutation.isPending || (!hasUnread && !unreadOnly)}
        >
          <CheckCheck className="h-4 w-4 mr-1.5" />
          Mark all read
        </Button>
      </PageHeader>

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div
          className="inline-flex rounded-xl border border-border/70 bg-muted/70 p-1 gap-1"
          role="group"
          aria-label="Notification filter"
        >
          <Button
            variant={!unreadOnly ? "outline" : "ghost"}
            size="sm"
            className={
              !unreadOnly
                ? "bg-card text-foreground shadow-2xs border-border/80 hover:bg-card"
                : "text-muted-foreground hover:text-foreground"
            }
            onClick={() => {
              setUnreadOnly(false);
              setPage(1);
            }}
          >
            All
          </Button>
          <Button
            variant={unreadOnly ? "outline" : "ghost"}
            size="sm"
            className={
              unreadOnly
                ? "bg-card text-foreground shadow-2xs border-border/80 hover:bg-card"
                : "text-muted-foreground hover:text-foreground"
            }
            onClick={() => {
              setUnreadOnly(true);
              setPage(1);
            }}
          >
            Unread only
          </Button>
        </div>

        {data && (
          <p className="text-xs text-muted-foreground tabular-nums">
            {data.total} notification{data.total === 1 ? "" : "s"}
          </p>
        )}
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-20 rounded-xl" />
          ))}
        </div>
      ) : isError ? (
        <ErrorState
          title="Could not load notification inbox"
          description="Unable to fetch your notifications right now. Try again."
          onRetry={() => void refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          icon={Bell}
          title={unreadOnly ? "No unread notifications" : "No notifications yet"}
          description={
            unreadOnly
              ? "You are caught up on all alerts."
              : "Operational alerts for backups, monitors, and security will appear here."
          }
        />
      ) : (
        <>
          <div className="border border-border/75 rounded-xl divide-y divide-border/50 bg-card overflow-hidden shadow-2xs">
            {items.map((item) => (
              <div
                key={item.id}
                className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5 transition-colors ${
                  !item.is_read ? "bg-primary/5" : "hover:bg-muted/30"
                }`}
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    {!item.is_read && (
                      <span
                        className="h-2 w-2 rounded-full bg-primary shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span className="text-sm font-semibold text-foreground">
                      {item.title}
                    </span>
                    <Badge variant="outline" className="text-xs font-mono">
                      {item.type}
                    </Badge>
                    {!item.is_read && (
                      <Badge variant="secondary" className="text-xs">
                        Unread
                      </Badge>
                    )}
                    <span className="text-xs text-muted-foreground">
                      {new Date(item.created_at).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {item.message}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {!item.is_read && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 text-xs gap-1"
                      onClick={() => markOneMutation.mutate(item.id)}
                      disabled={markOneMutation.isPending}
                    >
                      <Check className="h-3.5 w-3.5" />
                      Mark read
                    </Button>
                  )}
                  {item.action_url && (
                    <Button
                      asChild
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs gap-1"
                      onClick={() => {
                        if (!item.is_read) {
                          markOneMutation.mutate(item.id);
                        }
                      }}
                    >
                      <Link to={item.action_url}>
                        <span>Open</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </Link>
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <Pagination
            page={page}
            totalPages={totalPages}
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
}
