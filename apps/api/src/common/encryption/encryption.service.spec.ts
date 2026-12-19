import { ConfigService } from "@nestjs/config";
import { createCipheriv, randomBytes } from "crypto";
import { EncryptionService } from "./encryption.service";

const KEY_1 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const KEY_2 = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

function makeConfig(values: Record<string, string | undefined>): ConfigService {
  return {
    get: (key: string) => values[key],
  } as unknown as ConfigService;
}

describe("EncryptionService (versioned envelope)", () => {
  it("encrypts using v1:<keyId>:<base64> and decrypts round-trip", () => {
    const svc = new EncryptionService(makeConfig({ "encryption.key": KEY_1 }));
    const enc = svc.encrypt("super-secret-value");

    expect(enc).toMatch(/^v1:[0-9a-f]{8}:/);
    expect(svc.decrypt(enc)).toBe("super-secret-value");
    expect(svc.needsReencryption(enc)).toBe(false);
  });

  it("transparently decrypts legacy unversioned base64 ciphertexts and flags re-encryption", () => {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", Buffer.from(KEY_1, "hex"), iv, {
      authTagLength: 16,
    });
    const encrypted = Buffer.concat([
      cipher.update("legacy-secret", "utf8"),
      cipher.final(),
    ]);
    const legacy = Buffer.concat([iv, encrypted, cipher.getAuthTag()]).toString(
      "base64",
    );

    const svc = new EncryptionService(makeConfig({ "encryption.key": KEY_1 }));
    expect(svc.decrypt(legacy)).toBe("legacy-secret");
    expect(svc.needsReencryption(legacy)).toBe(true);
  });

  it("rotates keys using encryption.previousKeys", () => {
    const oldSvc = new EncryptionService(
      makeConfig({ "encryption.key": KEY_1 }),
    );
    const oldCipher = oldSvc.encrypt("ssh-private-key");

    const newSvc = new EncryptionService(
      makeConfig({
        "encryption.key": KEY_2,
        "encryption.previousKeys": KEY_1,
      }),
    );

    expect(newSvc.needsReencryption(oldCipher)).toBe(true);
    expect(newSvc.decrypt(oldCipher)).toBe("ssh-private-key");

    const rotated = newSvc.encrypt("ssh-private-key");
    expect(newSvc.needsReencryption(rotated)).toBe(false);
    expect(newSvc.decrypt(rotated)).toBe("ssh-private-key");
  });
});
