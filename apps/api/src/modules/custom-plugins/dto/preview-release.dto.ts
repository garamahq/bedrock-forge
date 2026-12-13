import { IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";

export class PreviewReleaseDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  repo_url!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  repo_path?: string;

  @IsOptional()
  @IsIn(["plugin", "theme"])
  type?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  slug?: string;
}
