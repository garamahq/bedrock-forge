const executeMock = jest.fn();

jest.mock("@bedrock-forge/remote-executor", () => ({
  createRemoteExecutor: jest.fn(() => ({
    execute: executeMock,
    pushFile: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock("../../utils/processor-utils", () => ({
  ...jest.requireActual("../../utils/processor-utils"),
  pushRemoteScript: jest.fn().mockResolvedValue(undefined),
}));

import type { Job } from "bullmq";
import { PluginUpdateProcessor } from "./plugin-update.processor";
import type { SiteHealthResult } from "../../utils/site-health";

const healthy: SiteHealthResult = {
  healthy: true,
  url: "https://site.test/",
  status: 200,
  durationMs: 10,
};
const broken: SiteHealthResult = {
  healthy: false,
  url: "https://site.test/",
  status: 500,
  durationMs: 10,
  reason: "HTTP 500",
};

class TestProcessor extends PluginUpdateProcessor {
  healthResults: SiteHealthResult[] = [];
  protected checkHealth(): Promise<SiteHealthResult> {
    return Promise.resolve(this.healthResults.shift() ?? healthy);
  }
  protected sleep(): Promise<void> {
    return Promise.resolve();
  }
}

function makePrisma() {
  return {
    pluginUpdateSchedule: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ id: BigInt(1), enabled: true }),
      update: jest.fn().mockResolvedValue({}),
    },
    pluginScan: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ plugins: { is_bedrock: true } }),
    },
    environment: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        id: BigInt(10),
        url: "https://site.test",
        root_path: "/home/site/public_html",
        google_drive_folder_id: null,
        server: { id: BigInt(1), ip_address: "192.0.2.10" },
      }),
    },
    jobExecution: {
      create: jest.fn().mockResolvedValue({ id: BigInt(101) }),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
}

function makeProcessor(prisma: ReturnType<typeof makePrisma>) {
  const notifications = { add: jest.fn().mockResolvedValue({}) };
  const scans = { add: jest.fn().mockResolvedValue({ id: "scan-1" }) };
  const processor = new TestProcessor(
    prisma as never,
    { get: jest.fn().mockReturnValue("/scripts") } as never,
    { getSshConfig: jest.fn().mockResolvedValue({}) } as never,
    {} as never,
    scans as never,
    notifications as never,
  );
  return { processor, notifications, scans };
}

const job = {
  id: "pu-7",
  name: "plugin:scheduled-update",
  data: { scheduleId: 1, environmentId: 10 },
  updateProgress: jest.fn().mockResolvedValue(undefined),
} as unknown as Job;

function commandsRun(): string[] {
  return executeMock.mock.calls.map((c) => String(c[0]));
}

function defaultExecResult(cmd: string) {
  if (cmd.includes("ls /usr/local/lsws/lsphp*/bin/php")) {
    return { code: 0, stdout: "/usr/local/lsws/lsphp83/bin/php\n", stderr: "" };
  }
  if (cmd.includes("[ -x ") || cmd.includes("[ -f ")) {
    return { code: 0, stdout: "yes\n", stderr: "" };
  }
  return { code: 0, stdout: "{}", stderr: "" };
}

describe("PluginUpdateProcessor health check & rollback", () => {
  beforeEach(() => {
    executeMock.mockReset();
    executeMock.mockImplementation((cmd: string) =>
      Promise.resolve(defaultExecResult(cmd)),
    );
  });

  it("snapshots composer state using resolved lsphp binary and completes when the site stays healthy", async () => {
    const prisma = makePrisma();
    const { processor, notifications } = makeProcessor(prisma);

    await processor.process(job);

    const cmds = commandsRun();
    expect(
      cmds.some(
        (c) =>
          c.includes("'/usr/local/lsws/lsphp83/bin/php'") &&
          c.includes("--action=snapshot"),
      ),
    ).toBe(true);
    expect(
      cmds.some(
        (c) =>
          c.includes("'/usr/local/lsws/lsphp83/bin/php'") &&
          c.includes("--action=update-all"),
      ),
    ).toBe(true);
    expect(cmds.some((c) => c.includes("--action=restore"))).toBe(false);
    expect(cmds.some((c) => c.includes("chmod 750 '/home/site/public_html'"))).toBe(true);
    expect(notifications.add).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ eventType: "plugin-update.completed" }),
      expect.anything(),
    );
  });

  it("rolls back when the site becomes unhealthy after the update", async () => {
    const prisma = makePrisma();
    const { processor, notifications } = makeProcessor(prisma);
    // baseline healthy → post (2 attempts) broken → after rollback healthy
    processor.healthResults = [healthy, broken, broken, healthy];

    await expect(processor.process(job)).rejects.toThrow(/rolled back/);

    const cmds = commandsRun();
    expect(cmds.some((c) => c.includes("--action=restore"))).toBe(true);
    expect(
      cmds.filter((c) => c.includes("chmod 750 '/home/site/public_html'")).length,
    ).toBeGreaterThanOrEqual(2);
    expect(notifications.add).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ eventType: "plugin-update.failed" }),
      expect.anything(),
    );
  });

  it("does not roll back when the site was already unhealthy before the update", async () => {
    const prisma = makePrisma();
    const { processor } = makeProcessor(prisma);
    processor.healthResults = [broken, broken, broken];

    await processor.process(job);

    expect(commandsRun().some((c) => c.includes("--action=restore"))).toBe(
      false,
    );
  });

  it("passes --skip-install=1 during rollback when composer update fails before mutating packages", async () => {
    const prisma = makePrisma();
    const { processor } = makeProcessor(prisma);
    executeMock.mockImplementation((cmd: string) =>
      Promise.resolve(
        cmd.includes("--action=update-all")
          ? { code: 2, stdout: "", stderr: "Your requirements could not be resolved" }
          : defaultExecResult(cmd),
      ),
    );

    await expect(processor.process(job)).rejects.toThrow(/resolved/);
    const restoreCmd = commandsRun().find((c) => c.includes("--action=restore"));
    expect(restoreCmd).toBeDefined();
    expect(restoreCmd).toContain("--skip-install=1");
  });

  it("runs full composer install rollback when composer update fails after mutating packages", async () => {
    const prisma = makePrisma();
    const { processor } = makeProcessor(prisma);
    executeMock.mockImplementation((cmd: string) =>
      Promise.resolve(
        cmd.includes("--action=update-all")
          ? { code: 2, stdout: "Package operations: 1 install, 1 update\nUpgrading failed", stderr: "" }
          : defaultExecResult(cmd),
      ),
    );

    await expect(processor.process(job)).rejects.toThrow(/Upgrading failed/);
    const restoreCmd = commandsRun().find((c) => c.includes("--action=restore"));
    expect(restoreCmd).toBeDefined();
    expect(restoreCmd).not.toContain("--skip-install=1");
  });

  it("aborts before mutating anything when the snapshot fails", async () => {
    const prisma = makePrisma();
    const { processor } = makeProcessor(prisma);
    executeMock.mockImplementation((cmd: string) =>
      Promise.resolve(
        cmd.includes("--action=snapshot")
          ? { code: 1, stdout: "", stderr: "disk full" }
          : defaultExecResult(cmd),
      ),
    );

    await expect(processor.process(job)).rejects.toThrow(/snapshot/);
    expect(commandsRun().some((c) => c.includes("--action=update-all"))).toBe(
      false,
    );
  });
});
