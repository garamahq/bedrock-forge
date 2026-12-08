import {
  IsInt,
  IsPositive,
  IsIn,
  IsOptional,
  IsBoolean,
  IsArray,
  IsString,
  Matches,
} from "class-validator";
import { SAFE_EXTENSION_SLUG_RE } from "@bedrock-forge/shared";

export class SyncCloneDto {
  @IsInt() @IsPositive() sourceEnvironmentId!: number;
  @IsInt() @IsPositive() targetEnvironmentId!: number;
  @IsOptional() @IsBoolean() skipSafetyBackup?: boolean;
}

export class SyncPushDto {
  @IsInt() @IsPositive() sourceEnvironmentId!: number;
  @IsInt() @IsPositive() targetEnvironmentId!: number;
  @IsIn(["database", "files", "both"]) scope!: string;
  @IsOptional() @IsBoolean() skipSafetyBackup?: boolean;
}

export class UpdatesCompareDto {
  @IsInt() @IsPositive() sourceEnvironmentId!: number;
  @IsInt() @IsPositive() targetEnvironmentId!: number;
}

export class SyncUpdatesDto {
  @IsInt() @IsPositive() sourceEnvironmentId!: number;
  @IsInt() @IsPositive() targetEnvironmentId!: number;
  @IsIn(["lockfile", "selective"]) mode!: "lockfile" | "selective";
  @IsOptional() @IsBoolean() includeCore?: boolean;
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Matches(SAFE_EXTENSION_SLUG_RE, { each: true })
  pluginSlugs?: string[];
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Matches(SAFE_EXTENSION_SLUG_RE, { each: true })
  themeSlugs?: string[];
  @IsOptional() @IsBoolean() skipSafetyBackup?: boolean;
  @IsOptional() @IsBoolean() removeTargetOnly?: boolean;
}

export class PreflightCheckDto {
  @IsIn(["sync:clone", "sync:push", "sync:updates", "plugin:update", "git:deploy"])
  operation!:
    | "sync:clone"
    | "sync:push"
    | "sync:updates"
    | "plugin:update"
    | "git:deploy";

  @IsOptional()
  @IsInt()
  @IsPositive()
  sourceEnvironmentId?: number;

  @IsInt()
  @IsPositive()
  targetEnvironmentId!: number;

  @IsOptional()
  @IsIn(["database", "files", "both"])
  scope?: "database" | "files" | "both";

  @IsOptional()
  @IsIn(["lockfile", "selective"])
  updatesMode?: "lockfile" | "selective";

  @IsOptional()
  @IsBoolean()
  includeCore?: boolean;

  @IsOptional()
  @IsBoolean()
  skipSafetyBackup?: boolean;
}
