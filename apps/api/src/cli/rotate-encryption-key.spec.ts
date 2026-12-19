import { EnvelopeEncryption } from "@bedrock-forge/shared/encryption";
import {
  RotationPrismaClient,
  runKeyRotation,
} from "./rotate-encryption-key";

const OLD_KEY =
  "1111111111111111111111111111111111111111111111111111111111111111"; // gitleaks:allow
const NEW_KEY =
  "2222222222222222222222222222222222222222222222222222222222222222"; // gitleaks:allow

describe("rotate-encryption-key CLI", () => {
  const oldEnc = new EnvelopeEncryption(OLD_KEY);
  const rotatingEnc = new EnvelopeEncryption(NEW_KEY, OLD_KEY);
  const newOnlyEnc = new EnvelopeEncryption(NEW_KEY);

  function buildMockPrisma() {
    const serverRow = {
      id: BigInt(1),
      ssh_private_key_encrypted: oldEnc.encrypt("-----BEGIN OPENSSH PRIVATE KEY-----\ntest\n-----END OPENSSH PRIVATE KEY-----"),
      cyberpanel_login: oldEnc.encrypt(
        JSON.stringify({ url: "https://cp.test:8090", username: "admin", password: "secret" }),
      ),
    };
    const wpCredRow = {
      id: BigInt(2),
      db_name_encrypted: oldEnc.encrypt("wp_prod"),
      db_user_encrypted: oldEnc.encrypt("wp_user"),
      db_password_encrypted: oldEnc.encrypt("wp_pass"),
      db_host_encrypted: oldEnc.encrypt("127.0.0.1"),
    };
    const envRow = {
      id: BigInt(3),
      deploy_webhook_token: "abcdef0123456789abcdef0123456789abcdef0123456789",
    };
    const channelRow = {
      id: BigInt(4),
      slack_bot_token_enc: oldEnc.encrypt("xoxb-test"),
      google_chat_webhook_url_enc: oldEnc.encrypt("https://chat.googleapis.com/v1/spaces/test"),
      webhook_url_enc: oldEnc.encrypt("https://hooks.example.com/1"),
      webhook_secret_enc: oldEnc.encrypt("hmac-secret"),
    };
    const userRow = {
      id: BigInt(5),
      totp_secret_encrypted: oldEnc.encrypt("JBSWY3DPEHPK3PXP"),
    };
    const appSettingsRows = [
      { key: "global_ssh_private_key", value: oldEnc.encrypt("ssh-global-pem") },
      { key: "rclone_gdrive_config", value: oldEnc.encrypt("[gdrive]\ntype = drive\n") },
      { key: "GITHUB_API_TOKEN", value: oldEnc.encrypt("ghp_test_token") },
      { key: "cloudflare_api_token", value: oldEnc.encrypt("cf_test_token") },
      { key: "pagespeed_api_key", value: oldEnc.encrypt("ps_test_key") },
    ];

    const prisma = {
      server: {
        findMany: jest.fn().mockResolvedValue([serverRow]),
        update: jest.fn().mockResolvedValue({}),
      },
      wpDbCredentials: {
        findMany: jest.fn().mockResolvedValue([wpCredRow]),
        update: jest.fn().mockResolvedValue({}),
      },
      environment: {
        findMany: jest.fn().mockResolvedValue([envRow]),
        update: jest.fn().mockResolvedValue({}),
      },
      notificationChannel: {
        findMany: jest.fn().mockResolvedValue([channelRow]),
        update: jest.fn().mockResolvedValue({}),
      },
      user: {
        findMany: jest.fn().mockResolvedValue([userRow]),
        update: jest.fn().mockResolvedValue({}),
      },
      appSetting: {
        findMany: jest.fn().mockResolvedValue(appSettingsRows),
        update: jest.fn().mockResolvedValue({}),
      },
    };

    return prisma;
  }

  it("verifies all encrypted models in --dry-run without mutating records", async () => {
    const prisma = buildMockPrisma();
    const summary = await runKeyRotation(
      prisma as unknown as RotationPrismaClient,
      rotatingEnc,
      newOnlyEnc,
      { dryRun: true },
    );

    expect(summary.dryRun).toBe(true);
    expect(summary.updatedCount).toBe(10);
    expect(summary.verifiedCount).toBe(17);
    expect(prisma.server.update).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.appSetting.update).not.toHaveBeenCalled();
  });

  it("re-encrypts all models (including MFA TOTP, CyberPanel, and rclone_gdrive_config) so primary-only key decrypts every field", async () => {
    const prisma = buildMockPrisma();
    const summary = await runKeyRotation(
      prisma as unknown as RotationPrismaClient,
      rotatingEnc,
      newOnlyEnc,
      { dryRun: false },
    );

    expect(summary.updatedCount).toBe(10);
    expect(prisma.server.update).toHaveBeenCalledTimes(1);
    const serverData = prisma.server.update.mock.calls[0][0].data as {
      ssh_private_key_encrypted: string;
      cyberpanel_login: string;
    };
    expect(newOnlyEnc.decrypt(serverData.ssh_private_key_encrypted)).toContain(
      "BEGIN OPENSSH PRIVATE KEY",
    );
    expect(JSON.parse(newOnlyEnc.decrypt(serverData.cyberpanel_login))).toEqual({
      url: "https://cp.test:8090",
      username: "admin",
      password: "secret",
    });

    expect(prisma.user.update).toHaveBeenCalledTimes(1);
    const userData = prisma.user.update.mock.calls[0][0].data as {
      totp_secret_encrypted: string;
    };
    expect(newOnlyEnc.decrypt(userData.totp_secret_encrypted)).toBe(
      "JBSWY3DPEHPK3PXP",
    );

    expect(prisma.appSetting.update).toHaveBeenCalledTimes(5);
    for (const call of prisma.appSetting.update.mock.calls) {
      const updatedVal = (call[0] as { data: { value: string } }).data.value;
      expect(updatedVal.startsWith(`v1:${newOnlyEnc.getKeyId()}:`)).toBe(true);
      expect(() => newOnlyEnc.decrypt(updatedVal)).not.toThrow();
    }
  });

  it("aborts immediately when any stored ciphertext cannot be decrypted by the keyring", async () => {
    const prisma = buildMockPrisma();
    const unrelatedEnc = new EnvelopeEncryption(
      "3333333333333333333333333333333333333333333333333333333333333333", // gitleaks:allow
    );
    prisma.user.findMany.mockResolvedValueOnce([
      {
        id: BigInt(99),
        totp_secret_encrypted: unrelatedEnc.encrypt("BROKEN_KEY"),
      },
    ]);

    await expect(
      runKeyRotation(
        prisma as unknown as RotationPrismaClient,
        rotatingEnc,
        newOnlyEnc,
        { dryRun: true },
      ),
    ).rejects.toThrow();
  });
});
