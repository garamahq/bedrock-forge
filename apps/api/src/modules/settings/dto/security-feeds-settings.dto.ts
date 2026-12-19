import {
  IsBoolean,
  IsDateString,
  IsOptional,
  IsString,
  MaxLength,
} from "class-validator";

export class SetSecurityFeedsSettingsDto {
  @IsOptional()
  @IsString()
  @MaxLength(256)
  wpscanApiToken?: string;

  /** ISO-8601 expiration / renewal date for the WPScan API subscription key, or empty string to clear */
  @IsOptional()
  @IsDateString()
  wpscanKeyExpiresAt?: string;

  @IsOptional()
  @IsBoolean()
  clearWpscanKeyExpiresAt?: boolean;

  @IsOptional()
  @IsBoolean()
  wpvulnEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  osvComposerEnabled?: boolean;
}
