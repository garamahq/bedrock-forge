import { api } from "@/lib/api-client";
import type { PaginatedInboxResponse } from "./types";

export function fetchNotificationsInbox(params: {
  page: number;
  limit: number;
  unreadOnly: boolean;
}): Promise<PaginatedInboxResponse> {
  const query = new URLSearchParams({
    page: String(params.page),
    limit: String(params.limit),
  });
  if (params.unreadOnly) {
    query.set("unread", "true");
  }
  return api.get<PaginatedInboxResponse>(
    `/notifications/inbox?${query.toString()}`,
  );
}

export function markInboxNotificationRead(
  id: number,
): Promise<{ ok: boolean }> {
  return api.post<{ ok: boolean }>(`/notifications/inbox/${id}/read`, {});
}

export function markAllInboxNotificationsRead(): Promise<{ ok: boolean }> {
  return api.post<{ ok: boolean }>("/notifications/inbox/read-all", {});
}
