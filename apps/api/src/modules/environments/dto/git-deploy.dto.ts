import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from "class-validator";

const SAFE_GIT_TAG_RE = /^[A-Za-z0-9._/@-]+$/;

export class DeployEnvironmentDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  branch?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  commitSha?: string;

  @IsOptional()
  @IsBoolean()
  useLatestRelease?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Matches(SAFE_GIT_TAG_RE, {
    message: "releaseTag contains unsupported characters",
  })
  releaseTag?: string;

  @IsOptional()
  @IsBoolean()
  runComposer?: boolean;

  @IsOptional()
  @IsBoolean()
  updateDb?: boolean;

  @IsOptional()
  @IsBoolean()
  flushCache?: boolean;
}

export class UpdateEnvironmentGitDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  git_remote_url?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  git_branch?: string;

  @IsOptional()
  @IsIn(["branch", "latest_release"])
  git_deploy_source?: "branch" | "latest_release";
}
