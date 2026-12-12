export interface ProjectClient {
  id: number;
  name: string;
}

export interface ProjectPackage {
  id: number;
  name: string;
}

export interface ProjectEnvironment {
  id: number;
  url: string;
  type: string;
  php_version?: string | null;
  server: { id: number; name: string; ip_address: string };
  monitors: {
    last_status: number | null;
    last_is_up?: boolean | null;
    last_error?: string | null;
    uptime_pct: string | null;
  }[];
  backups: { created_at: string; status: string }[];
}

export interface Project {
  id: number;
  name: string;
  status: "active" | "inactive" | "archived";
  client: ProjectClient;
  hosting_package: ProjectPackage | null;
  support_package: ProjectPackage | null;
  _count: { environments: number };
  environments: ProjectEnvironment[];
  github_repo?: string | null;
}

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
