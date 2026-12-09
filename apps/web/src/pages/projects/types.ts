export interface SavedProjectView {
  id: string;
  name: string;
  search: string;
  clientId: string;
  serverId: string;
  status: string;
  coverage: string;
}

export interface BedrockJobRow {
  id: number;
  status: string;
  progress: number | null;
  last_error: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  environment: {
    id: number;
    type: string;
    url: string | null;
    project: { id: number; name: string; client: { id: number; name: string } };
  } | null;
}
