import { IsString, MinLength } from "class-validator";
import { IsPemPrivateKey } from "../../../common/validators/is-pem-private-key.decorator";

export class SetSshKeyDto {
  @IsString()
  @MinLength(20)
  @IsPemPrivateKey()
  key!: string;
}
