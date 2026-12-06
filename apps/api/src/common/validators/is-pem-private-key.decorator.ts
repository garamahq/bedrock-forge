import {
  registerDecorator,
  type ValidationArguments,
  type ValidationOptions,
} from "class-validator";
import { isValidPemPrivateKey } from "@bedrock-forge/shared";

export interface IsPemPrivateKeyOptions {
  /** Allow empty string `""` (e.g. to explicitly clear an existing key). */
  allowEmpty?: boolean;
}

export function IsPemPrivateKey(
  options: IsPemPrivateKeyOptions = {},
  validationOptions?: ValidationOptions,
): PropertyDecorator {
  const { allowEmpty = false } = options;

  return (object: object, propertyName: string | symbol) => {
    registerDecorator({
      name: "isPemPrivateKey",
      target: object.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          if (value === undefined || value === null) return true;
          if (typeof value !== "string") return false;
          if (value === "") return allowEmpty;
          return isValidPemPrivateKey(value);
        },
        defaultMessage(args?: ValidationArguments): string {
          const prop = args?.property ?? "value";
          return `${prop} must be a valid PEM/OpenSSH private key (-----BEGIN ... PRIVATE KEY-----)`;
        },
      },
    });
  };
}
