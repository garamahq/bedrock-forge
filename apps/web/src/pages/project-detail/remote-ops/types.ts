export type RemoteOpsSubTab = "files" | "env" | "logs" | "notes";

export interface RemoteOpsEnvironment {
  id: number;
  type: string;
  url?: string | null;
  root_path?: string | null;
}

export interface EnvPair {
  key: string;
  value: string;
  masked_value: string;
  is_secret: boolean;
  line: number;
}

export interface EnvTemplate {
  id: number;
  name: string;
  environment_type: string | null;
  required_keys: string[];
}

export interface EnvFileResponse {
  path: string;
  checksum: string;
  content: string;
  variables: EnvPair[];
  missing_required: string[];
  templates: EnvTemplate[];
  confirmation_phrase: string;
}

export interface EnvCompareRow {
  key: string;
  left: string | null;
  right: string | null;
  is_secret: boolean;
  status: "missing_left" | "missing_right" | "same" | "different";
}

export interface EnvCompareResponse {
  left: { environment_id: number; type: string };
  right: { environment_id: number; type: string };
  rows: EnvCompareRow[];
}

export interface RemoteRoot {
  key: string;
  label: string;
  path: string;
}

export interface RemoteFileItem {
  name: string;
  path: string;
  type: "directory" | "file";
  size: number;
  mode: string;
  modified_at: number;
}

export interface RemoteFilesListResponse {
  path: string;
  roots: RemoteRoot[];
  items: RemoteFileItem[];
}

export interface RemoteFileReadResponse {
  path: string;
  content: string;
  checksum: string;
}

export interface RemoteFileTailResponse {
  path: string;
  lines: string[];
  fetched_at: string;
}

export interface RemoteDownloadResponse {
  path: string;
  filename: string;
  encoding: string;
  content: string;
  sizeBytes?: number;
  checksum?: string;
}

export interface ResourceNote {
  id: number;
  resource_type: string;
  resource_id: string;
  body: string;
  pinned: boolean;
  created_by_id?: number | null;
  created_at?: string;
  updated_at: string;
}
