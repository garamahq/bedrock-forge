import {
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
} from "class-validator";

export class WatcherHeartbeatDto {
  @IsInt()
  server_id!: number;

  @IsOptional()
  @IsInt()
  pid?: number;

  @IsOptional()
  @IsInt()
  active_connections?: number;

  @IsOptional()
  @IsInt()
  failed_logins_10m?: number;

  @IsOptional()
  @IsInt()
  wp_login_hits_5m?: number;

  @IsOptional()
  @IsInt()
  exploit_probe_hits_5m?: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  top_attacker_ips?: string[];

  @IsOptional()
  @IsBoolean()
  cpu_spike?: boolean;

  @IsOptional()
  @IsBoolean()
  memory_spike?: boolean;
}
