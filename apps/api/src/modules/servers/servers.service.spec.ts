import { BadRequestException } from "@nestjs/common";
import { validateSync } from "class-validator";
import { createRemoteExecutor } from "@bedrock-forge/remote-executor";
import { DetectBedrockDto } from "./dto/detect-bedrock.dto";
import { ServersService } from "./servers.service";
import { ServersRepository } from "./servers.repository";
import { EncryptionService } from "../../common/encryption/encryption.service";
import { SettingsService } from "../settings/settings.service";

jest.mock("@bedrock-forge/remote-executor", () => {
  const actual = jest.requireActual("@bedrock-forge/remote-executor");
  return {
    ...actual,
    createRemoteExecutor: jest.fn(),
  };
});

describe("ServersService", () => {
  it("uses the global SSH key when a server has no per-server key", async () => {
    const server = {
      id: BigInt(1),
      name: "Example server",
      ip_address: "192.0.2.1",
      ssh_port: 22,
      ssh_user: "root",
      ssh_private_key_encrypted: null,
      host_key_fingerprint: null,
    };
    const repository = {
      findByIdWithKey: jest.fn().mockResolvedValue(server),
      updateHostKeyFingerprint: jest.fn(),
    };
    const encryption = { decrypt: jest.fn() };
    const settings = {
      getDecrypted: jest
        .fn()
        .mockResolvedValue(
          "-----BEGIN OPENSSH PRIVATE KEY-----test-----END OPENSSH PRIVATE KEY-----",
        ),
    };
    const service = new ServersService(
      repository as unknown as ServersRepository,
      encryption as unknown as EncryptionService,
      settings as unknown as SettingsService,
    );

    await expect(service.getServerSshConfig(1)).resolves.toMatchObject({
      host: "192.0.2.1",
      port: 22,
      username: "root",
      privateKey:
        "-----BEGIN OPENSSH PRIVATE KEY-----test-----END OPENSSH PRIVATE KEY-----",
    });
    expect(settings.getDecrypted).toHaveBeenCalledWith(
      "global_ssh_private_key",
    );
  });

  it("reconciles decrypted non-PEM placeholders to null on startup without wiping valid or undecryptable keys (#141)", async () => {
    const repository = {
      findAllWithEncryptedKeys: jest.fn().mockResolvedValue([
        { id: BigInt(1), name: "LegacyServer", ssh_private_key_encrypted: "enc-placeholder" },
        { id: BigInt(2), name: "ValidServer", ssh_private_key_encrypted: "enc-valid" },
        { id: BigInt(3), name: "RotatedKeyServer", ssh_private_key_encrypted: "enc-unreadable" },
        { id: BigInt(4), name: "NoKeyServer", ssh_private_key_encrypted: null },
      ]),
      clearEncryptedKey: jest.fn().mockResolvedValue(undefined),
    };
    const encryption = {
      decrypt: jest.fn((cipher: string) => {
        if (cipher === "enc-placeholder") return "REPLACE_ME";
        if (cipher === "enc-valid") {
          return "-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----";
        }
        throw new Error("Unsupported state or unable to authenticate data");
      }),
    };
    const settings = { getDecrypted: jest.fn() };
    const service = new ServersService(
      repository as unknown as ServersRepository,
      encryption as unknown as EncryptionService,
      settings as unknown as SettingsService,
    );
    const warnSpy = jest.spyOn((service as any).logger, "warn").mockImplementation();

    await service.reconcileLegacyNonPemKeys();

    expect(repository.clearEncryptedKey).toHaveBeenCalledTimes(1);
    expect(repository.clearEncryptedKey).toHaveBeenCalledWith(BigInt(1));
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).not.toContain("REPLACE_ME");
    expect(warnSpy.mock.calls[0][0]).not.toContain("enc-placeholder");
  });

  it("runs legacy non-PEM reconciliation only once via AppSetting guard", async () => {
    const repository = {
      findAllWithEncryptedKeys: jest.fn().mockResolvedValue([]),
      clearEncryptedKey: jest.fn(),
    };
    const encryption = { decrypt: jest.fn() };
    const settings = {
      get: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          key: "servers_legacy_non_pem_reconciled_v1",
          value: "true",
        }),
      set: jest.fn().mockResolvedValue({}),
      getDecrypted: jest.fn(),
    };
    const service = new ServersService(
      repository as unknown as ServersRepository,
      encryption as unknown as EncryptionService,
      settings as unknown as SettingsService,
    );

    await service.onModuleInit();
    await service.onModuleInit();

    expect(repository.findAllWithEncryptedKeys).toHaveBeenCalledTimes(1);
    expect(settings.set).toHaveBeenCalledWith(
      "servers_legacy_non_pem_reconciled_v1",
      "true",
    );
  });

  describe("detectBedrock command injection protection (#152)", () => {
    it("rejects metacharacters and traversal segments in DetectBedrockDto", () => {
      const adversarial = [
        "/home/site/$(touch /tmp/pwned)",
        "/home/site/`id`",
        '/home/site/";id;"',
        "/home/site/foo;rm -rf /",
        "/home/site/foo|cat /etc/passwd",
        "/home/site/../etc/passwd",
        "relative/path",
      ];

      for (const candidate of adversarial) {
        const dto = Object.assign(new DetectBedrockDto(), { path: candidate });
        expect(validateSync(dto).length).toBeGreaterThan(0);
      }

      const valid = Object.assign(new DetectBedrockDto(), {
        path: "/home/example.com/public_html",
      });
      expect(validateSync(valid)).toHaveLength(0);
    });

    it("rejects unsafe paths at service level and single-quotes valid paths", async () => {
      const repository = {
        findByIdWithKey: jest.fn().mockResolvedValue({
          id: BigInt(1),
          name: "Server",
          ip_address: "192.0.2.1",
          ssh_port: 22,
          ssh_user: "root",
          ssh_private_key_encrypted: null,
          host_key_fingerprint: null,
        }),
      };
      const settings = {
        getDecrypted: jest
          .fn()
          .mockResolvedValue(
            "-----BEGIN OPENSSH PRIVATE KEY-----test-----END OPENSSH PRIVATE KEY-----",
          ),
      };
      const service = new ServersService(
        repository as unknown as ServersRepository,
        { decrypt: jest.fn() } as unknown as EncryptionService,
        settings as unknown as SettingsService,
      );

      await expect(
        service.detectBedrock(1, '/home/site/$(id)"'),
      ).rejects.toThrow(BadRequestException);

      const execute = jest.fn().mockResolvedValue({
        code: 0,
        stdout: "missing",
        stderr: "",
      });
      (createRemoteExecutor as jest.Mock).mockReturnValue({ execute });

      await service.detectBedrock(1, "/home/site.test/public_html");
      expect(execute).toHaveBeenCalledWith(
        "test -f '/home/site.test/public_html/composer.json' && echo found || echo missing",
      );
    });
  });

  describe("testConnection", () => {
    it("returns success: false with stderr/error message when SSH fails or returns non-zero", async () => {
      const repository = {
        findByIdWithKey: jest.fn().mockResolvedValue({
          id: BigInt(7),
          name: "Down Server",
          ip_address: "192.0.2.55",
          ssh_port: 22,
          ssh_user: "root",
          ssh_private_key_encrypted: null,
          host_key_fingerprint: null,
        }),
        updateStatus: jest.fn().mockResolvedValue({}),
        updateHostKeyFingerprint: jest.fn(),
        updateCyberPanelVersion: jest.fn(),
      };
      const settings = {
        getDecrypted: jest
          .fn()
          .mockResolvedValue(
            "-----BEGIN OPENSSH PRIVATE KEY-----test-----END OPENSSH PRIVATE KEY-----",
          ),
      };
      const service = new ServersService(
        repository as unknown as ServersRepository,
        { decrypt: jest.fn() } as unknown as EncryptionService,
        settings as unknown as SettingsService,
      );

      const execute = jest
        .fn()
        .mockResolvedValueOnce({ code: 1, stdout: "", stderr: "Permission denied" })
        .mockRejectedValueOnce(new Error("connect ETIMEDOUT 192.0.2.55:22"));
      (createRemoteExecutor as jest.Mock).mockReturnValue({ execute });

      const nonZero = await service.testConnection(7);
      expect(nonZero).toEqual({
        success: false,
        message: "Permission denied",
        cyberpanelVersion: undefined,
      });
      expect(repository.updateStatus).toHaveBeenCalledWith(BigInt(7), "offline");

      const thrown = await service.testConnection(7);
      expect(thrown).toEqual({
        success: false,
        message: "connect ETIMEDOUT 192.0.2.55:22",
      });
    });
  });
});
