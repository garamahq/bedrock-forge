import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const ENVELOPE_PREFIX = "v1";

export interface KeyEntry {
  keyId: string;
  key: Buffer;
}

export function deriveKeyId(hexKey: string): string {
  return createHash("sha256").update(hexKey).digest("hex").slice(0, 8);
}

export function parseKeyEntry(raw: string): KeyEntry {
  const trimmed = raw.trim();
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx > 0) {
    const kid = trimmed.slice(0, colonIdx).trim();
    const hex = trimmed.slice(colonIdx + 1).trim();
    if (hex.length !== 64 || !/^[0-9a-fA-F]{64}$/.test(hex)) {
      throw new Error(`Invalid encryption key format for keyId '${kid}'`);
    }
    return { keyId: kid, key: Buffer.from(hex, "hex") };
  }

  if (trimmed.length !== 64 || !/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    throw new Error(
      "ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes for AES-256)",
    );
  }
  return { keyId: deriveKeyId(trimmed), key: Buffer.from(trimmed, "hex") };
}

/**
 * Versioned AES-256-GCM envelope encryption (`v1:<keyId>:<base64>`).
 * Supports transparent decryption of legacy unversioned base64 ciphertexts
 * and previous rotation keys passed via `previousKeysRaw`.
 */
export class EnvelopeEncryption {
  private readonly primary: KeyEntry;
  private readonly keyring = new Map<string, Buffer>();
  private readonly fallbackKeys: Buffer[] = [];

  constructor(
    primaryHexKey: string,
    previousKeysRaw?: string,
    explicitKeyId?: string,
  ) {
    const parsedPrimary = parseKeyEntry(primaryHexKey);
    this.primary = explicitKeyId
      ? { keyId: explicitKeyId, key: parsedPrimary.key }
      : parsedPrimary;
    this.keyring.set(this.primary.keyId, this.primary.key);
    this.fallbackKeys.push(this.primary.key);

    if (previousKeysRaw) {
      for (const part of previousKeysRaw.split(",")) {
        if (!part.trim()) continue;
        const entry = parseKeyEntry(part);
        if (!this.keyring.has(entry.keyId)) {
          this.keyring.set(entry.keyId, entry.key);
        }
        this.fallbackKeys.push(entry.key);
      }
    }
  }

  getKeyId(): string {
    return this.primary.keyId;
  }

  encrypt(plaintext: string): string {
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv(ALGORITHM, this.primary.key, iv, {
      authTagLength: TAG_LENGTH,
    });
    const encrypted = Buffer.concat([
      cipher.update(plaintext, "utf-8"),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    const payload = Buffer.concat([iv, encrypted, tag]).toString("base64");
    return `${ENVELOPE_PREFIX}:${this.primary.keyId}:${payload}`;
  }

  decrypt(ciphertext: string): string {
    if (ciphertext.startsWith(`${ENVELOPE_PREFIX}:`)) {
      const parts = ciphertext.split(":");
      if (parts.length !== 3) {
        throw new Error("Invalid versioned ciphertext envelope");
      }
      const [, keyId, payloadB64] = parts;
      const key = this.keyring.get(keyId);
      if (key) {
        return this.decryptRawBase64(payloadB64, key);
      }
      for (const candidate of this.fallbackKeys) {
        try {
          return this.decryptRawBase64(payloadB64, candidate);
        } catch {
          // try next key
        }
      }
      throw new Error(`Unknown encryption keyId: ${keyId}`);
    }

    for (const candidate of this.fallbackKeys) {
      try {
        return this.decryptRawBase64(ciphertext, candidate);
      } catch {
        // try next key
      }
    }
    throw new Error("Failed to decrypt ciphertext with any configured key");
  }

  needsReencryption(ciphertext: string): boolean {
    if (!ciphertext.startsWith(`${ENVELOPE_PREFIX}:`)) {
      return true;
    }
    const [, keyId] = ciphertext.split(":");
    return keyId !== this.primary.keyId;
  }

  private decryptRawBase64(payloadB64: string, key: Buffer): string {
    const combined = Buffer.from(payloadB64, "base64");
    if (combined.length < IV_LENGTH + TAG_LENGTH) {
      throw new Error("Invalid ciphertext: too short");
    }
    const iv = combined.subarray(0, IV_LENGTH);
    const tag = combined.subarray(combined.length - TAG_LENGTH);
    const encrypted = combined.subarray(
      IV_LENGTH,
      combined.length - TAG_LENGTH,
    );

    const decipher = createDecipheriv(ALGORITHM, key, iv, {
      authTagLength: TAG_LENGTH,
    });
    decipher.setAuthTag(tag);

    return Buffer.concat([
      decipher.update(encrypted),
      decipher.final(),
    ]).toString("utf-8");
  }
}
