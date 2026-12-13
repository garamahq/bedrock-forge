import { IsNotEmpty, IsString, MaxLength } from "class-validator";

export class SetGithubSettingsDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  token!: string;
}
