import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { EnvelopeEncryption } from "@bedrock-forge/shared/encryption";

@Injectable()
export class EncryptionService {
  private readonly envelope: EnvelopeEncryption;

  constructor(private readonly config: ConfigService) {
    const hexKey = config.get<string>("encryption.key");
    if (!hexKey) {
      throw new Error(
        "ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes for AES-256)",
      );
    }
    const previousKeys =
      config.get<string>("encryption.previousKeys") ??
      process.env.ENCRYPTION_PREVIOUS_KEYS;
    const keyId =
      config.get<string>("encryption.keyId") ?? process.env.ENCRYPTION_KEY_ID;
    this.envelope = new EnvelopeEncryption(hexKey, previousKeys, keyId);
  }

  getKeyId(): string {
    return this.envelope.getKeyId();
  }

  encrypt(plain: string): string {
    return this.envelope.encrypt(plain);
  }

  decrypt(ciphertext: string): string {
    return this.envelope.decrypt(ciphertext);
  }

  needsReencryption(ciphertext: string): boolean {
    return this.envelope.needsReencryption(ciphertext);
  }
}
