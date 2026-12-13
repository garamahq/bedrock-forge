export interface InboxNotification {
  id: number;
  user_id: number;
  type: string;
  title: string;
  message: string;
  is_read: boolean;
  action_url: string | null;
  created_at: string;
}

export interface PaginatedInboxResponse {
  data: InboxNotification[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}
