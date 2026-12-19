import {
  IsArray,
  IsInt,
  IsIn,
  IsBoolean,
  Min,
  Max,
  ArrayMinSize,
  IsOptional,
} from "class-validator";
import {
  ENVIRONMENT_SCAN_TYPES,
  SERVER_SCAN_TYPES,
  type SecurityScanType,
} from "@bedrock-forge/shared";

const ALL_SECURITY_SCAN_TYPES: SecurityScanType[] = [
  ...SERVER_SCAN_TYPES,
  ...ENVIRONMENT_SCAN_TYPES,
];

export class UpsertSecurityScheduleDto {
  @IsArray()
  @ArrayMinSize(1)
  @IsIn(ALL_SECURITY_SCAN_TYPES, { each: true })
  scan_types!: SecurityScanType[];

  @IsIn(["daily", "weekly", "monthly"])
  frequency!: string;

  @IsInt()
  @Min(0)
  @Max(23)
  hour!: number;

  @IsInt()
  @Min(0)
  @Max(59)
  minute!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(6)
  day_of_week?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(28)
  day_of_month?: number;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsBoolean()
  notify_enabled?: boolean;

  @IsOptional()
  @IsIn(["critical", "high", "medium", "low", "info"])
  notify_threshold?: string;
}
