/// <reference types="jest" />

const queueAddMock = jest.fn();
const queueCloseMock = jest.fn().mockResolvedValue(undefined);
const queueCtorMock = jest.fn().mockImplementation(() => ({
  add: queueAddMock,
  close: queueCloseMock,
}));
const remoteExecuteMock = jest.fn();

jest.mock("bullmq", () => ({
  ...jest.requireActual("bullmq"),
  Queue: queueCtorMock,
}));

jest.mock("@bedrock-forge/remote-executor", () => ({
  createRemoteExecutor: jest.fn(() => ({
    execute: remoteExecuteMock,
    pushFile: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock("../../utils/processor-utils", () => ({
  ...jest.requireActual("../../utils/processor-utils"),
  pushRemoteScript: jest.fn().mockResolvedValue(undefined),
}));

import { PluginScanProcessor } from "./plugin-scan.processor";
import type { SiteHealthResult } from "../../utils/site-health";

function makeProcessor(prisma: any) {
  return new PluginScanProcessor(prisma, {} as any, {} as any) as any;
}

describe("PluginScanProcessor custom plugin reconciliation", () => {
  it("upserts detected monorepo catalog plugins", async () => {
    const prisma = {
      customPlugin: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: BigInt(7),
            slug: "wp-secure-guard",
            repo_url: "git@github.com:satusdev/wp-secure-guard.git",
          },
        ]),
      },
      environmentCustomPlugin: {
        upsert: jest.fn(),
        deleteMany: jest.fn(),
      },
    };
    const processor = makeProcessor(prisma);

    await processor.reconcileCustomPluginCatalog(BigInt(3), [
      {
        slug: "wp-secure-guard",
        version: "1.0.0",
        managed_by_monorepo: true,
        monorepo_repo_url: "https://github.com/satusdev/wp-secure-guard.git",
        is_mu_plugin: false,
      },
    ]);

    expect(prisma.environmentCustomPlugin.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          environment_id_custom_plugin_id: {
            environment_id: BigInt(3),
            custom_plugin_id: BigInt(7),
          },
        },
        update: { installed_version: "1.0.0" },
      }),
    );
    expect(prisma.environmentCustomPlugin.deleteMany).not.toHaveBeenCalled();
  });

  it("deletes stale custom plugin rows when scan no longer detects them", async () => {
    const prisma = {
      customPlugin: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: BigInt(7),
            slug: "wp-secure-guard",
            repo_url: "git@github.com:satusdev/wp-secure-guard.git",
          },
        ]),
      },
      environmentCustomPlugin: {
        upsert: jest.fn(),
        deleteMany: jest.fn(),
      },
    };
    const processor = makeProcessor(prisma);

    await processor.reconcileCustomPluginCatalog(BigInt(3), []);

    expect(prisma.environmentCustomPlugin.upsert).not.toHaveBeenCalled();
    expect(prisma.environmentCustomPlugin.deleteMany).toHaveBeenCalledWith({
      where: {
        environment_id: BigInt(3),
        custom_plugin_id: { in: [BigInt(7)] },
      },
    });
  });

  it("allocates pre-flight backup bull_job_id and marks both backup and execution failed when Redis add fails (#43)", async () => {
    queueAddMock.mockReset();
    queueCloseMock.mockReset();
    queueCloseMock.mockResolvedValue(undefined);
    queueAddMock.mockRejectedValueOnce(new Error("Redis timeout"));

    const execCreate = jest.fn().mockResolvedValue({ id: BigInt(50) });
    const execUpdate = jest.fn().mockResolvedValue({});
    const backupCreate = jest.fn().mockResolvedValue({ id: BigInt(60) });
    const backupUpdate = jest.fn().mockResolvedValue({});
    const prisma = {
      environment: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: BigInt(3),
          google_drive_folder_id: "folder-1",
          server: { id: BigInt(1), ip_address: "192.0.2.3" },
        }),
      },
      jobExecution: {
        create: execCreate,
        update: execUpdate,
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      backup: {
        create: backupCreate,
        update: backupUpdate,
      },
      $transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          jobExecution: { create: execCreate },
          backup: { create: backupCreate },
        }),
      ),
    };
    const processor = new PluginScanProcessor(
      prisma as never,
      { get: jest.fn().mockReturnValue("redis://localhost:6379") } as never,
      {} as never,
    );

    const job = {
      id: "pm-1",
      name: "plugin:manage",
      data: {
        environmentId: 3,
        action: "update",
        plugins: ["akismet"],
        jobExecutionId: 91,
        skipSafetyBackup: false,
      } satisfies Record<string, unknown>,
      updateProgress: jest.fn().mockResolvedValue(undefined),
    };

    await expect(processor.process(job as never)).rejects.toThrow("Redis timeout");

    expect(backupCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "pending",
          job_execution_id: BigInt(50),
        }),
      }),
    );
    expect(backupUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: BigInt(60) },
        data: expect.objectContaining({ status: "failed" }),
      }),
    );
    expect(queueCloseMock).toHaveBeenCalled();
  });
});

class TestPluginScanProcessor extends PluginScanProcessor {
  healthResults: SiteHealthResult[] = [];
  protected checkHealth(url: string): Promise<SiteHealthResult> {
    const next = this.healthResults.shift();
    if (next) return Promise.resolve(next);
    return Promise.resolve({
      healthy: true,
      url,
      status: 200,
      durationMs: 12,
    });
  }
  protected sleep(): Promise<void> {
    return Promise.resolve();
  }
}

const HEALTHY_HTTP: SiteHealthResult = {
  healthy: true,
  url: "https://site.test/",
  status: 200,
  durationMs: 12,
};

const FATAL_200_HTTP: SiteHealthResult = {
  healthy: false,
  url: "https://site.test/",
  status: 200,
  durationMs: 15,
  failureKind: "fatal_marker",
  reason: 'Fatal error marker found: "<b>Fatal error</b>:"',
};

function makePluginInfo(
  overrides: Partial<{
    slug: string;
    name: string;
    version: string;
    latest_version: string | null;
    managed_by_composer: boolean;
    composer_constraint: string | null;
    status: "active" | "inactive";
  }> = {},
) {
  return {
    slug: overrides.slug ?? "metform",
    name: overrides.name ?? "MetForm",
    version: overrides.version ?? "4.3.7",
    latest_version:
      overrides.latest_version !== undefined ? overrides.latest_version : "4.3.8",
    update_available: true,
    author: "Author",
    plugin_uri: "https://example.com",
    description: "Plugin",
    managed_by_composer: overrides.managed_by_composer ?? true,
    composer_constraint:
      overrides.composer_constraint !== undefined
        ? overrides.composer_constraint
        : "^4.3",
    status: overrides.status ?? "active",
  };
}

function makeManagePrisma(overrides: { plugins?: unknown; rootPath?: string; url?: string } = {}) {
  const execCreate = jest.fn().mockResolvedValue({ id: BigInt(999) });
  return {
    environment: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        id: BigInt(5),
        url: overrides.url ?? "https://site.test",
        root_path: overrides.rootPath ?? "/home/site.test/public_html",
        google_drive_folder_id: null,
        server: { id: BigInt(1), ip_address: "192.0.2.5" },
      }),
    },
    pluginScan: {
      findFirst: jest.fn().mockResolvedValue(
        overrides.plugins
          ? { plugins: overrides.plugins }
          : {
              plugins: {
                is_bedrock: true,
                plugins: [makePluginInfo()],
              },
            },
      ),
    },
    jobExecution: {
      create: execCreate,
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
}

function defaultManageExecResult(cmd: string) {
  // Bedrock layout check (resolveWpCorePath)
  if (cmd.includes("/web/wp") && cmd.includes("echo bedrock")) {
    return { code: 0, stdout: "bedrock\n", stderr: "" };
  }
  if (cmd.includes("which wp")) {
    return { code: 0, stdout: "/usr/local/bin/wp\n", stderr: "" };
  }
  // vhost.conf & lsphp83 resolution with json,curl,zip
  if (cmd.includes("vhost.conf")) {
    return { code: 0, stdout: "/usr/local/lsws/lsphp83/bin/lsphp\n", stderr: "" };
  }
  if (cmd.includes("[ -f '/usr/local/lsws/lsphp83/bin/php' ]")) {
    return { code: 0, stdout: "yes\n", stderr: "" };
  }
  if (cmd.includes("'/usr/local/lsws/lsphp83/bin/php' -r ")) {
    return { code: 0, stdout: "", stderr: "" };
  }
  if (cmd.includes("stat -c '%U'")) {
    return { code: 0, stdout: "siteuser\n", stderr: "" };
  }
  if (cmd.includes("id -u && id -un")) {
    return { code: 0, stdout: "0\nroot\n", stderr: "" };
  }
  if (cmd.includes("eval ") && cmd.includes("WP_BOOTSTRAP_OK")) {
    return { code: 0, stdout: "WP_BOOTSTRAP_OK\n", stderr: "" };
  }
  return { code: 0, stdout: "{}", stderr: "" };
}

function ranCommands(): string[] {
  return remoteExecuteMock.mock.calls.map((c) => String(c[0]));
}

describe("PluginScanProcessor plugin:manage health checks & rollback", () => {
  beforeEach(() => {
    remoteExecuteMock.mockReset();
    queueAddMock.mockReset();
    queueCloseMock.mockReset();
    queueCloseMock.mockResolvedValue(undefined);
    queueCtorMock.mockClear();
    remoteExecuteMock.mockImplementation((cmd: string) =>
      Promise.resolve(defaultManageExecResult(cmd)),
    );
  });

  it("snapshots Composer state with lsphp(curl,zip), restores ownership, verifies WP bootstrap + HTTP, reuses injected pluginScansQueue, and completes when healthy", async () => {
    const prisma = makeManagePrisma();
    const injectedPluginScansQueue = { add: jest.fn().mockResolvedValue({ id: "scan-next" }) };
    const processor = new TestPluginScanProcessor(
      prisma as never,
      {
        get: jest.fn((key: string) =>
          key === "scriptsPath" ? "/scripts" : "redis://localhost:6379",
        ),
      } as never,
      { getSshConfig: jest.fn().mockResolvedValue({}) } as never,
      undefined,
      injectedPluginScansQueue as never,
    );
    processor.healthResults = [HEALTHY_HTTP, HEALTHY_HTTP];

    await processor.process({
      id: "pm-10",
      name: "plugin:manage",
      data: {
        environmentId: 5,
        action: "update-all",
        jobExecutionId: 201,
        skipSafetyBackup: true,
      },
      updateProgress: jest.fn().mockResolvedValue(undefined),
    } as never);

    const cmds = ranCommands();
    expect(
      cmds.some(
        (c) =>
          c.includes("'/usr/local/lsws/lsphp83/bin/php'") &&
          c.includes("--action=snapshot"),
      ),
    ).toBe(true);
    expect(cmds.some((c) => c.includes("chmod 750 '/home/site.test/public_html'"))).toBe(true);
    expect(cmds.filter((c) => c.includes("WP_BOOTSTRAP_OK"))).toHaveLength(2);
    expect(cmds.some((c) => c.includes("--action=restore"))).toBe(false);
    expect(injectedPluginScansQueue.add).toHaveBeenCalledTimes(1);
    expect(queueCtorMock).not.toHaveBeenCalled();
  });

  it("rolls back update-all via composer-manager restore and fails without queuing scan when site returns HTTP 200 with fatal marker", async () => {
    const prisma = makeManagePrisma();
    const injectedPluginScansQueue = { add: jest.fn().mockResolvedValue({ id: "scan-next" }) };
    const processor = new TestPluginScanProcessor(
      prisma as never,
      { get: jest.fn().mockReturnValue("/scripts") } as never,
      { getSshConfig: jest.fn().mockResolvedValue({}) } as never,
      undefined,
      injectedPluginScansQueue as never,
    );
    // baseline healthy -> post (retry x2) HTTP 200 fatal -> post-rollback healthy
    processor.healthResults = [
      HEALTHY_HTTP,
      FATAL_200_HTTP,
      FATAL_200_HTTP,
      HEALTHY_HTTP,
    ];

    await expect(
      processor.process({
        id: "pm-11",
        name: "plugin:manage",
        data: {
          environmentId: 5,
          action: "update-all",
          jobExecutionId: 202,
          skipSafetyBackup: true,
        },
        updateProgress: jest.fn().mockResolvedValue(undefined),
      } as never),
    ).rejects.toThrow(/rolled back/);

    const cmds = ranCommands();
    const restoreCmd = cmds.find((c) => c.includes("--action=restore"));
    expect(restoreCmd).toBeDefined();
    expect(restoreCmd).not.toContain("--skip-install=1");
    expect(injectedPluginScansQueue.add).not.toHaveBeenCalled();
  });

  it("rolls back update-all when wp eval bootstrap probe fails even if HTTP 200 is cached", async () => {
    const prisma = makeManagePrisma();
    const injectedPluginScansQueue = { add: jest.fn() };
    let bootstrapCalls = 0;
    remoteExecuteMock.mockImplementation((cmd: string) => {
      if (cmd.includes("eval ") && cmd.includes("WP_BOOTSTRAP_OK")) {
        bootstrapCalls += 1;
        if (bootstrapCalls === 2) {
          return Promise.resolve({
            code: 255,
            stdout:
              'Fatal error: Uncaught Error: Class "MetForm\\Core\\Forms\\Duplicator" not found in /app/plugins/metform/base.php:27\n',
            stderr: "",
          });
        }
        return Promise.resolve({ code: 0, stdout: "WP_BOOTSTRAP_OK\n", stderr: "" });
      }
      return Promise.resolve(defaultManageExecResult(cmd));
    });

    const processor = new TestPluginScanProcessor(
      prisma as never,
      { get: jest.fn().mockReturnValue("/scripts") } as never,
      { getSshConfig: jest.fn().mockResolvedValue({}) } as never,
      undefined,
      injectedPluginScansQueue as never,
    );
    processor.healthResults = [HEALTHY_HTTP, HEALTHY_HTTP, HEALTHY_HTTP];

    await expect(
      processor.process({
        id: "pm-12",
        name: "plugin:manage",
        data: {
          environmentId: 5,
          action: "update-all",
          jobExecutionId: 203,
          skipSafetyBackup: true,
        },
        updateProgress: jest.fn().mockResolvedValue(undefined),
      } as never),
    ).rejects.toThrow(/Duplicator.*rolled back/s);

    expect(ranCommands().some((c) => c.includes("--action=restore"))).toBe(true);
    expect(injectedPluginScansQueue.add).not.toHaveBeenCalled();
  });

  it("passes --skip-install=1 during rollback when composer update-all fails before mutating packages", async () => {
    const prisma = makeManagePrisma();
    remoteExecuteMock.mockImplementation((cmd: string) => {
      if (cmd.includes("--action='update-all'")) {
        return Promise.resolve({
          code: 2,
          stdout: "",
          stderr: "Your requirements could not be resolved to an installable set of packages.",
        });
      }
      return Promise.resolve(defaultManageExecResult(cmd));
    });

    const processor = new TestPluginScanProcessor(
      prisma as never,
      { get: jest.fn().mockReturnValue("/scripts") } as never,
      { getSshConfig: jest.fn().mockResolvedValue({}) } as never,
    );
    processor.healthResults = [HEALTHY_HTTP];

    await expect(
      processor.process({
        id: "pm-13",
        name: "plugin:manage",
        data: {
          environmentId: 5,
          action: "update-all",
          jobExecutionId: 204,
          skipSafetyBackup: true,
        },
        updateProgress: jest.fn().mockResolvedValue(undefined),
      } as never),
    ).rejects.toThrow(/resolved/);

    const restoreCmd = ranCommands().find((c) => c.includes("--action=restore"));
    expect(restoreCmd).toBeDefined();
    expect(restoreCmd).toContain("--skip-install=1");
  });

  it("does NOT roll back when baseline bootstrap/health was already fatal before a repair update", async () => {
    const prisma = makeManagePrisma();
    const injectedPluginScansQueue = { add: jest.fn().mockResolvedValue({ id: "scan-ok" }) };
    remoteExecuteMock.mockImplementation((cmd: string) => {
      if (cmd.includes("eval ") && cmd.includes("WP_BOOTSTRAP_OK")) {
        return Promise.resolve({
          code: 255,
          stdout: 'Fatal error: Uncaught Error: Class "MetForm\\Core\\Forms\\Duplicator" not found\n',
          stderr: "",
        });
      }
      if (cmd.includes("plugin get ")) {
        return Promise.resolve({ code: 0, stdout: "4.3.8\n", stderr: "" });
      }
      return Promise.resolve(defaultManageExecResult(cmd));
    });

    const processor = new TestPluginScanProcessor(
      prisma as never,
      { get: jest.fn().mockReturnValue("/scripts") } as never,
      { getSshConfig: jest.fn().mockResolvedValue({}) } as never,
      undefined,
      injectedPluginScansQueue as never,
    );
    processor.healthResults = [FATAL_200_HTTP, FATAL_200_HTTP, FATAL_200_HTTP];

    await processor.process({
      id: "pm-14",
      name: "plugin:manage",
      data: {
        environmentId: 5,
        action: "update",
        slug: "metform",
        jobExecutionId: 205,
        skipSafetyBackup: true,
      },
      updateProgress: jest.fn().mockResolvedValue(undefined),
    } as never);

    expect(ranCommands().some((c) => c.includes("--action=restore"))).toBe(false);
    expect(injectedPluginScansQueue.add).toHaveBeenCalledTimes(1);
  });

  it("deactivates plugin automatically when non-Composer activate triggers WP bootstrap fatal error", async () => {
    const prisma = makeManagePrisma({
      plugins: {
        is_bedrock: true,
        plugins: [makePluginInfo({ slug: "bad-plugin", managed_by_composer: false, composer_constraint: null })],
      },
    });
    const injectedPluginScansQueue = { add: jest.fn() };
    let bootstrapCalls = 0;
    remoteExecuteMock.mockImplementation((cmd: string) => {
      if (cmd.includes("eval ") && cmd.includes("WP_BOOTSTRAP_OK")) {
        bootstrapCalls += 1;
        if (bootstrapCalls === 2) {
          return Promise.resolve({
            code: 255,
            stdout: "Fatal error: Call to undefined function broken_init()\n",
            stderr: "",
          });
        }
        return Promise.resolve({ code: 0, stdout: "WP_BOOTSTRAP_OK\n", stderr: "" });
      }
      return Promise.resolve(defaultManageExecResult(cmd));
    });

    const processor = new TestPluginScanProcessor(
      prisma as never,
      { get: jest.fn().mockReturnValue("/scripts") } as never,
      { getSshConfig: jest.fn().mockResolvedValue({}) } as never,
      undefined,
      injectedPluginScansQueue as never,
    );
    processor.healthResults = [HEALTHY_HTTP, HEALTHY_HTTP, HEALTHY_HTTP];

    await expect(
      processor.process({
        id: "pm-15",
        name: "plugin:manage",
        data: {
          environmentId: 5,
          action: "activate",
          slug: "bad-plugin",
          jobExecutionId: 206,
          skipSafetyBackup: true,
        },
        updateProgress: jest.fn().mockResolvedValue(undefined),
      } as never),
    ).rejects.toThrow(/rolled back/);

    expect(
      ranCommands().some((c) => c.includes("plugin deactivate 'bad-plugin'")),
    ).toBe(true);
    expect(injectedPluginScansQueue.add).not.toHaveBeenCalled();
  });

  it("fails loudly with pre-flight safety backup guidance and does NOT enqueue plugin:scan when non-Composer manual update breaks WP bootstrap", async () => {
    const prisma = makeManagePrisma({
      plugins: {
        is_bedrock: true,
        plugins: [
          makePluginInfo({
            slug: "manual-plugin",
            version: "1.0.0",
            latest_version: "1.1.0",
            managed_by_composer: false,
            composer_constraint: null,
          }),
        ],
      },
    });
    const injectedPluginScansQueue = { add: jest.fn() };
    let bootstrapCalls = 0;
    remoteExecuteMock.mockImplementation((cmd: string) => {
      if (cmd.includes("eval ") && cmd.includes("WP_BOOTSTRAP_OK")) {
        bootstrapCalls += 1;
        if (bootstrapCalls === 2) {
          return Promise.resolve({
            code: 255,
            stdout: "Fatal error: Syntax error in manual-plugin\n",
            stderr: "",
          });
        }
        return Promise.resolve({ code: 0, stdout: "WP_BOOTSTRAP_OK\n", stderr: "" });
      }
      if (cmd.includes("plugin get ")) {
        return Promise.resolve({ code: 0, stdout: "1.1.0\n", stderr: "" });
      }
      return Promise.resolve(defaultManageExecResult(cmd));
    });

    const processor = new TestPluginScanProcessor(
      prisma as never,
      { get: jest.fn().mockReturnValue("/scripts") } as never,
      { getSshConfig: jest.fn().mockResolvedValue({}) } as never,
      undefined,
      injectedPluginScansQueue as never,
    );
    processor.healthResults = [HEALTHY_HTTP, HEALTHY_HTTP];

    await expect(
      processor.process({
        id: "pm-16",
        name: "plugin:manage",
        data: {
          environmentId: 5,
          action: "update",
          slug: "manual-plugin",
          jobExecutionId: 207,
          skipSafetyBackup: true,
        },
        updateProgress: jest.fn().mockResolvedValue(undefined),
      } as never),
    ).rejects.toThrow(/pre-flight safety backup/i);

    expect(ranCommands().some((c) => c.includes("--action=restore"))).toBe(false);
    expect(injectedPluginScansQueue.add).not.toHaveBeenCalled();
  });
});
