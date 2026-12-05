import { IsIn, IsOptional, IsInt, IsPositive, IsString } from "class-validator";

export class EnqueueBackupDto {
  @IsOptional() @IsInt() @IsPositive() environmentId?: number;
  @IsOptional() @IsInt() @IsPositive() environment_id?: number;
  @IsIn(["full", "db_only", "files_only", "incremental"]) type!: string;
  @IsOptional() @IsString() label?: string;
}

export class RestoreBackupDto {
  @IsOptional() @IsInt() @IsPositive() backupId?: number;
  @IsOptional() @IsInt() @IsPositive() backup_id?: number;
  @IsOptional() @IsInt() @IsPositive() targetEnvironmentId?: number;
  @IsOptional() @IsInt() @IsPositive() target_environment_id?: number;
}
