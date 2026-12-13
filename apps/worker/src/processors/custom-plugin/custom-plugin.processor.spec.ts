/// <reference types="jest" />
import { Test } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import { CustomPluginProcessor } from "./custom-plugin.processor";
import { PrismaService } from "../../prisma/prisma.service";
import { SshKeyService } from "../../services/ssh-key.service";
import { EncryptionService } from "../../encryption/encryption.service";
import { createRemoteExecutor } from "@bedrock-forge/remote-executor";

jest.mock("@bedrock-forge/remote-executor", () => ({
  createRemoteExecutor: jest.fn(),
}));
jest.mock("bullmq", () => {
  const actual = jest.requireActual("bullmq");
  return {
    ...actual,
    Queue: jest.fn().mockImplementation(() => ({
      add: jest.fn().mockResolvedValue({ id: "scan-1" }),
      close: jest.fn().mockResolvedValue(undefined),
    })),
  };
});
jest.mock("../../utils/processor-utils", () => {
  const actual = jest.requireActual("../../utils/processor-utils");
  return {
    ...actual,
    pushRemoteScript: jest.fn().mockResolvedValue(undefined),
    resolveWpCorePath: jest.fn().mockResolvedValue("/var/www/site/web/wp"),
    WpCliBuilder: {
      create: jest.fn().mockResolvedValue({
        lsphpBin: null,
        buildCommand: (c: string) => `wp ${c}`,
      }),
    },
  };
});

describe("CustomPluginProcessor", () => {
  let originalFetch: typeof fetch;
  let prisma: any;
  let executor: any;
  let processor: CustomPluginProcessor;

  beforeAll(() => {
    originalFetch = global.fetch;
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  beforeEach(async () => {
    prisma = {
      jobExecution: {
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({ id: BigInt(55) }),
      },
      environment: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: BigInt(5),
          root_path: "/var/www/misaha",
          server: { ip_address: "10.0.0.5", ssh_port: 22, ssh_user: "root" },
        }),
      },
      appSetting: {
        findUnique: jest.fn().mockResolvedValue({
          key: "GITHUB_API_TOKEN",
          value: "enc:ghp_secret",
        }),
      },
      environmentCustomPlugin: {
        upsert: jest.fn().mockResolvedValue({}),
        delete: jest.fn().mockResolvedValue({}),
      },
    };

    executor = {
      execute: jest.fn().mockResolvedValue({
        code: 0,
        stdout: JSON.stringify({ success: true, commit: "abc123", tag: "v1.4.0" }),
        stderr: "",
      }),
    };
    (createRemoteExecutor as jest.Mock).mockReturnValue(executor);

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ tag_name: "v1.4.0" }),
    }) as any;

    const module = await Test.createTestingModule({
      providers: [
        CustomPluginProcessor,
        { provide: PrismaService, useValue: prisma },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((k: string) =>
              k === "redis.url" ? "redis://localhost:6379" : "/tmp/scripts",
            ),
          },
        },
        {
          provide: SshKeyService,
          useValue: {
            getSshConfig: jest.fn().mockResolvedValue({
              host: "10.0.0.5",
              port: 22,
              username: "root",
              privateKey: "key",
            }),
          },
        },
        {
          provide: EncryptionService,
          useValue: {
            decrypt: jest.fn((v: string) => v.replace("enc:", "")),
          },
        },
      ],
    }).compile();

    processor = module.get(CustomPluginProcessor);
  });

  it("resolves latest GitHub release tag and passes --tag to github-extension-manager.php", async () => {
    const job = {
      id: "cp-1",
      data: {
        environmentId: 5,
        jobExecutionId: 401,
        customPluginId: 9,
        action: "add",
        slug: "mis-booking",
        repoUrl: "https://github.com/acme/mis-booking.git",
        repoPath: ".",
        type: "plugin",
      },
      updateProgress: jest.fn(),
    } as any;

    await processor.process(job);

    const execCmd = executor.execute.mock.calls.find(
      (c: any[]) => typeof c[0] === "string" && c[0].includes("github-extension-manager") || c[0].includes("/tmp/custom_plugin_cp-1.php"),
    )?.[0] as string;
    expect(execCmd).toContain("--tag='v1.4.0'");
    expect(execCmd).toContain("--github-token='ghp_secret'");
    expect(prisma.environmentCustomPlugin.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { installed_version: "v1.4.0" },
        create: expect.objectContaining({ installed_version: "v1.4.0" }),
      }),
    );
  });
});
