import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useAuthStore } from "@/store/auth.store";
import { toast } from "@/hooks/use-toast";
import {
  fetchNotificationsInbox,
  markAllInboxNotificationsRead,
  markInboxNotificationRead,
} from "./api";
import type { PaginatedInboxResponse } from "./types";

export function useInboxNotifications(params: {
  page: number;
  limit: number;
  unreadOnly: boolean;
}): UseQueryResult<PaginatedInboxResponse> {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  return useQuery<PaginatedInboxResponse>({
    queryKey: [
      "notifications-inbox",
      userId,
      params.page,
      params.limit,
      params.unreadOnly,
    ],
    queryFn: () => fetchNotificationsInbox(params),
    enabled: userId !== null,
  });
}

export function useMarkInboxNotificationRead(): UseMutationResult<
  { ok: boolean },
  Error,
  number
> {
  const queryClient = useQueryClient();
  const userId = useAuthStore((s) => s.user?.id ?? null);
  return useMutation<{ ok: boolean }, Error, number>({
    mutationFn: (id: number) => markInboxNotificationRead(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["notifications-inbox"] });
      void queryClient.invalidateQueries({
        queryKey: ["notifications-unread", userId],
      });
      void queryClient.invalidateQueries({
        queryKey: ["notifications-inbox-preview", userId],
      });
    },
    onError: () => {
      toast({
        title: "Failed to mark notification as read",
        variant: "destructive",
      });
    },
  });
}

export function useMarkAllInboxNotificationsRead(): UseMutationResult<
  { ok: boolean },
  Error,
  void
> {
  const queryClient = useQueryClient();
  const userId = useAuthStore((s) => s.user?.id ?? null);
  return useMutation<{ ok: boolean }, Error, void>({
    mutationFn: () => markAllInboxNotificationsRead(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["notifications-inbox"] });
      void queryClient.invalidateQueries({
        queryKey: ["notifications-unread", userId],
      });
      void queryClient.invalidateQueries({
        queryKey: ["notifications-inbox-preview", userId],
      });
    },
    onError: () => {
      toast({
        title: "Failed to mark notifications as read",
        variant: "destructive",
      });
    },
  });
}
