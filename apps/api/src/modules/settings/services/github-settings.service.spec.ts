import { Test } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import { GithubSettingsService } from "./github-settings.service";
import { SettingsRepository } from "../settings.repository";
import { EncryptionService } from "../../../common/encryption/encryption.service";

describe("GithubSettingsService", () => {
  let originalFetch: typeof fetch;
  let repo: {
    findByKey: jest.Mock;
    upsert: jest.Mock;
    delete: jest.Mock;
  };
  let enc: { encrypt: jest.Mock; decrypt: jest.Mock };
  let config: { get: jest.Mock };
  let service: GithubSettingsService;

  beforeAll(() => {
    originalFetch = global.fetch;
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  beforeEach(async () => {
    repo = {
      findByKey: jest.fn(),
      upsert: jest.fn(),
      delete: jest.fn(),
    };
    enc = {
      encrypt: jest.fn((v: string) => `enc:${v}`),
      decrypt: jest.fn((v: string) => v.replace(/^enc:/, "")),
    };
    config = { get: jest.fn().mockReturnValue(undefined) };

    const module = await Test.createTestingModule({
      providers: [
        GithubSettingsService,
        { provide: SettingsRepository, useValue: repo },
        { provide: EncryptionService, useValue: enc },
        { provide: ConfigService, useValue: config },
      ],
    }).compile();

    service = module.get(GithubSettingsService);
  });

  it("masks stored GitHub token and never exposes plaintext", async () => {
    repo.findByKey.mockResolvedValue({
      key: "GITHUB_API_TOKEN",
      value: "enc:ghp_1234567890abcdef",
    });

    const res = await service.getGithubConfig();

    expect(res).toEqual({
      configured: true,
      hasToken: true,
      tokenPreview: "ghp_...cdef",
    });
  });

  it("encrypts token when saved", async () => {
    await service.setGithubToken("  ghp_mysecret9999  ");

    expect(enc.encrypt).toHaveBeenCalledWith("ghp_mysecret9999");
    expect(repo.upsert).toHaveBeenCalledWith(
      "GITHUB_API_TOKEN",
      "enc:ghp_mysecret9999",
    );
  });

  it("tests connection against GitHub /user endpoint", async () => {
    repo.findByKey.mockResolvedValue({
      key: "GITHUB_API_TOKEN",
      value: "enc:ghp_validtoken1234",
    });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ login: "lamah-dev", name: "Lamah" }),
    }) as any;

    const res = await service.testGithubConnection();

    expect(res).toEqual({
      success: true,
      message: "Connected to GitHub as @lamah-dev",
      data: { login: "lamah-dev", name: "Lamah" },
    });
  });

  it("returns boolean readiness without exposing tokenPreview", async () => {
    repo.findByKey.mockResolvedValue({
      key: "GITHUB_API_TOKEN",
      value: "enc:ghp_secret",
    });

    const configuredRes = await (service as any).getGithubReadiness();
    expect(configuredRes).toEqual({ configured: true });

    repo.findByKey.mockResolvedValue(null);
    const unconfiguredRes = await (service as any).getGithubReadiness();
    expect(unconfiguredRes).toEqual({ configured: false });
  });
});
