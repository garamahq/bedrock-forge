import { BadRequestException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import {
  buildTelegramSendMessageBody,
  compareWpVersions,
  escapeTelegramHtml,
  matchesWpvulnOperator,
  redactTelegramSecrets,
} from "@bedrock-forge/shared";
import { SecurityFeedsSettingsService } from "./security-feeds-settings.service";
import { SettingsRepository } from "../settings.repository";
import { EncryptionService } from "../../../common/encryption/encryption.service";

describe("SecurityFeedsSettingsService & Shared Security Helpers", () => {
  let originalFetch: typeof fetch;
  let repo: {
    findByKey: jest.Mock;
    upsert: jest.Mock;
    delete: jest.Mock;
  };
  let enc: { encrypt: jest.Mock; decrypt: jest.Mock };
  let config: { get: jest.Mock };
  let service: SecurityFeedsSettingsService;

  beforeAll(() => {
    originalFetch = global.fetch;
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  beforeEach(async () => {
    repo = {
      findByKey: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue(undefined),
      delete: jest.fn().mockResolvedValue(undefined),
    };
    enc = {
      encrypt: jest.fn((v: string) => `enc:${v}`),
      decrypt: jest.fn((v: string) => v.replace(/^enc:/, "")),
    };
    config = { get: jest.fn().mockReturnValue(undefined) };

    const module = await Test.createTestingModule({
      providers: [
        SecurityFeedsSettingsService,
        { provide: SettingsRepository, useValue: repo },
        { provide: EncryptionService, useValue: enc },
        { provide: ConfigService, useValue: config },
      ],
    }).compile();

    service = module.get(SecurityFeedsSettingsService);
  });

  it("masks stored WPScan token and calculates expiring_soon countdown", async () => {
    const fiveDaysFromNow = new Date(Date.now() + 5 * 24 * 3600_000).toISOString();
    repo.findByKey.mockImplementation(async (key: string) => {
      if (key === "wpscan_api_token") {
        return { key, value: "enc:wpsc_1234567890abcdef9f2a" };
      }
      if (key === "wpscan_key_expires_at") {
        return { key, value: fiveDaysFromNow };
      }
      if (key === "wpscan_status_snapshot") {
        return {
          key,
          value: JSON.stringify({
            status: "active",
            plan: "free",
            requestsRemaining: 19,
            requestsLimit: 25,
            lastCheckedAt: "2026-12-15T08:00:00.000Z",
            lastError: null,
          }),
        };
      }
      return null;
    });

    const res = await service.getSecurityFeedsConfig();

    expect(res.hasWpscanKey).toBe(true);
    expect(res.wpscanKeySource).toBe("database");
    expect(res.wpscanKeyPreview).toBe("wpsc••••9f2a");
    expect(res.wpscanStatus).toBe("expiring_soon");
    expect(res.wpscanRequestsRemaining).toBe(19);
    expect(res.wpscanRequestsLimit).toBe(25);
    expect(res.wpscanKeyDaysRemaining).toBeGreaterThanOrEqual(4);
    expect(res.wpscanKeyDaysRemaining).toBeLessThanOrEqual(6);
  });

  it("rejects invalid WPScan token BEFORE overwriting an existing working key", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => "Unauthorized",
    }) as unknown as typeof fetch;

    await expect(
      service.setSecurityFeedsConfig({
        wpscanApiToken: "bad_invalid_token_12345",
      }),
    ).rejects.toThrow(BadRequestException);

    // Crucial safety guarantee: repo.upsert("wpscan_api_token", ...) must NOT have been called
    expect(repo.upsert).not.toHaveBeenCalledWith(
      "wpscan_api_token",
      expect.anything(),
    );
  });

  it("rotates valid WPScan token and stores status snapshot", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        plan: "enterprise",
        requests_remaining: 480,
        requests_limit: 500,
      }),
    }) as unknown as typeof fetch;

    await service.setSecurityFeedsConfig({
      wpscanApiToken: "  wpsc_valid_rotated_key_9999  ",
      clearWpscanKeyExpiresAt: true,
    });

    expect(enc.encrypt).toHaveBeenCalledWith("wpsc_valid_rotated_key_9999");
    expect(repo.upsert).toHaveBeenCalledWith(
      "wpscan_api_token",
      "enc:wpsc_valid_rotated_key_9999",
    );
    expect(repo.delete).toHaveBeenCalledWith("wpscan_key_expires_at");
  });

  describe("Telegram & WPVulnerability safety contracts", () => {
    it("redacts Telegram bot tokens from URLs and raw error excerpts", () => {
      const leak =
        "POST https://api.telegram.org/bot123456789:ABCdefGHIjklMNOpqrsTUVwxyz123456/sendMessage failed (token 123456789:ABCdefGHIjklMNOpqrsTUVwxyz123456)";
      const clean = redactTelegramSecrets(leak);
      expect(clean).not.toContain("ABCdefGHIjklMNOpqrsTUVwxyz123456");
      expect(clean).toContain("bot[REDACTED]");
    });

    it("escapes attacker-controlled HTML and omits localhost inline buttons for Telegram", () => {
      const escaped = escapeTelegramHtml('<script>alert("xss")</script> & /tmp/a>b.php');
      expect(escaped).toBe(
        "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; /tmp/a&gt;b.php",
      );

      const localPayload = JSON.parse(
        buildTelegramSendMessageBody({
          chatId: "-100123456789",
          htmlText: "<b>Alert</b>",
          threadId: "42",
          buttonLabel: "Open in Forge",
          buttonUrl: "http://localhost:5173/security",
        }),
      ) as Record<string, unknown>;
      expect(localPayload.message_thread_id).toBe(42);
      expect(localPayload.reply_markup).toBeUndefined();

      const publicPayload = JSON.parse(
        buildTelegramSendMessageBody({
          chatId: "-100123456789",
          htmlText: "<b>Alert</b>",
          buttonLabel: "Open in Forge",
          buttonUrl: "https://forge.example.com/security?tab=findings",
        }),
      ) as Record<string, unknown>;
      expect(publicPayload.reply_markup).toBeDefined();
    });

    it("evaluates WPVulnerability min/max version operators accurately", () => {
      expect(compareWpVersions("6.4.2", "6.4.3")).toBe(-1);
      expect(compareWpVersions("6.4.3-rc1", "6.4.3")).toBe(-1);
      expect(
        matchesWpvulnOperator("5.6.0", {
          max_version: "5.6.0",
          max_operator: "le",
        }),
      ).toBe(true);
      expect(
        matchesWpvulnOperator("6.3.9", {
          min_version: "6.4.0",
          min_operator: "ge",
          max_version: "6.4.3",
          max_operator: "lt",
        }),
      ).toBe(false);
      expect(
        matchesWpvulnOperator("6.4.2", {
          min_version: "6.4.0",
          min_operator: "ge",
          max_version: "6.4.3",
          max_operator: "lt",
        }),
      ).toBe(true);
    });
  });
});
