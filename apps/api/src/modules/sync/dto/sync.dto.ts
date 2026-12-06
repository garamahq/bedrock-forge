import {
  IsInt,
  IsPositive,
  IsIn,
  IsOptional,
  IsBoolean,
} from "class-validator";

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

export class PreflightCheckDto {
  @IsIn(["sync:clone", "sync:push", "plugin:update", "git:deploy"])
  operation!: "sync:clone" | "sync:push" | "plugin:update" | "git:deploy";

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
  @IsBoolean()
  skipSafetyBackup?: boolean;
}
