import type {
  EnvironmentSummary,
  HardeningResult,
  SecuritySchedule,
} from "../../security/types";

export interface SecurityTabEnvironment {
  id: number;
  type: string;
  url?: string;
  root_path?: string;
  backup_path?: string;
  google_drive_folder_id: string | null;
  server: {
    id: number;
    name: string;
    ip_address: string;
  };
}

export type SecureGuardPreset = "beginner" | "balanced" | "maximum" | "custom";

export interface HardeningJobLogResponse {
  id: number;
  status: string;
  execution_log: HardeningResult[] | null;
}

export type { EnvironmentSummary, HardeningResult, SecuritySchedule };
