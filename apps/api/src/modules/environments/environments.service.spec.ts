import { Test } from "@nestjs/testing";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { createRemoteExecutor } from "@bedrock-forge/remote-executor";
import { EnvironmentsService } from "./environments.service";
import { EnvironmentsRepository } from "./environments.repository";
import { ServersService } from "../servers/servers.service";
import { MonitorsService } from "../monitors/monitors.service";
import { DomainsService } from "../domains/domains.service";
import { PrismaService } from "../../prisma/prisma.service";
import { BackupSchedulesService } from "../backups/backup-schedules.service";
import { PluginUpdateSchedulesService } from "../plugin-update-schedules/plugin-update-schedules.service";
import { JOB_TYPES } from "@bedrock-forge/shared";

jest.mock("@bedrock-forge/remote-executor", () => ({
  createRemoteExecutor: jest.fn(),
  credentialParser: {
    parse: jest.fn(),
    parseEnvFile: jest.fn(),
  },
}));

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeRepo() {
  return {
    findAll: jest.fn(),
    findByProject: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    createEnvironment: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    getDbCredentials: jest.fn(),
    upsertDbCredentials: jest.fn(),
    findProjectWithHostingPackage: jest.fn().mockResolvedValue(null),
    countEnvironmentsForProject: jest.fn().mockResolvedValue(0),
    createJobExecution: jest.fn().mockResolvedValue({ id: BigInt(1) }),
    updateJobExecution: jest.fn().mockResolvedValue({}),
    getSchedulesForEnvironment: jest.fn().mockResolvedValue({
      backupSchedules: [],
      pluginUpdateSchedules: [],
      monitors: [],
    }),
    disableEnvironmentSchedules: jest.fn().mockResolvedValue([]),
    updateGitDeployment: jest.fn().mockResolvedValue({}),
  };
}

function makeServersService() {
  return {
    getServerSshConfig: jest.fn(),
    scanProjects: jest.fn(),
  };
}

function makeMonitorsService() {
  return { create: jest.fn().mockResolvedValue({}) };
}

function makeDomainsService() {
  return { findOrCreate: jest.fn().mockResolvedValue({}) };
}

function makeEnv(
  overrides: Partial<{
    id: bigint;
    root_path: string;
    url: string;
    server_id: bigint;
  }> = {},
) {
  return {
    id: BigInt(1),
    type: "production",
    url: "https://example.com",
    root_path: "/var/www/html",
    project_id: BigInt(10),
    server_id: BigInt(5),
    ...overrides,
  };
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe("EnvironmentsService", () => {
  let svc: EnvironmentsService;
  let repo: ReturnType<typeof makeRepo>;
  let monitorsService: ReturnType<typeof makeMonitorsService>;
  let domainsService: ReturnType<typeof makeDomainsService>;
  let serversService: ReturnType<typeof makeServersService>;

  beforeEach(async () => {
    repo = makeRepo();
    serversService = makeServersService();
    monitorsService = makeMonitorsService();
    domainsService = makeDomainsService();

    const module = await Test.createTestingModule({
      providers: [
        EnvironmentsService,
        { provide: EnvironmentsRepository, useValue: repo },
        { provide: ServersService, useValue: serversService },
        { provide: MonitorsService, useValue: monitorsService },
        { provide: DomainsService, useValue: domainsService },
        {
          provide: PrismaService,
          useValue: {
            $transaction: jest.fn().mockImplementation((cb) => (typeof cb === "function" ? cb(this) : cb)),
            monitor: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
            backupSchedule: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
            pluginUpdateSchedule: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
            cleanupSchedule: { updateMany: jest.fn() },
            securityScanSchedule: { updateMany: jest.fn() },
            jobExecution: {
              create: jest.fn().mockResolvedValue({ id: BigInt(1) }),
              update: jest.fn().mockResolvedValue({}),
            },
          },
        },
        {
          provide: BackupSchedulesService,
          useValue: { removeRepeatableJob: jest.fn() },
        },
        {
          provide: PluginUpdateSchedulesService,
          useValue: { removeRepeatableJob: jest.fn() },
        },
        {
          provide: "BullQueue_projects",
          useValue: { add: jest.fn().mockResolvedValue({ id: "1" }) },
        },
        {
          provide: "BullQueue_security",
          useValue: { add: jest.fn().mockResolvedValue({ id: "1" }) },
        },
      ],
    }).compile();

    svc = module.get(EnvironmentsService);
  });

  // ── findOne ──────────────────────────────────────────────────────────────

  describe("findOne", () => {
    it("returns the environment when found", async () => {
      const env = makeEnv();
      repo.findById.mockResolvedValue(env);
      const result = await svc.findOne(1);
      expect(result).toBe(env);
      expect(repo.findById).toHaveBeenCalledWith(BigInt(1));
    });

    it("throws NotFoundException when not found", async () => {
      repo.findById.mockResolvedValue(null);
      await expect(svc.findOne(99)).rejects.toThrow(NotFoundException);
    });
  });

  // ── create ───────────────────────────────────────────────────────────────

  describe("create", () => {
    const baseDto = {
      url: "https://mysite.com",
      type: "production" as const,
      root_path: "/var/www/html",
      server_id: 5,
    };

    it("auto-creates a monitor after creating the environment", async () => {
      const env = makeEnv({ id: BigInt(7) });
      repo.create.mockResolvedValue(env);

      await svc.create(10, baseDto);

      expect(monitorsService.create).toHaveBeenCalledWith(
        expect.objectContaining({ environment_id: 7, enabled: true }),
      );
    });

    it("auto-creates a domain record from the URL hostname", async () => {
      const env = makeEnv({ id: BigInt(7) });
      repo.create.mockResolvedValue(env);

      await svc.create(10, { ...baseDto, url: "https://mysite.com/wp-admin" });

      expect(domainsService.findOrCreate).toHaveBeenCalledWith("mysite.com");
    });

    it("stores DB credentials when provided", async () => {
      const env = makeEnv({ id: BigInt(7) });
      repo.create.mockResolvedValue(env);
      repo.upsertDbCredentials.mockResolvedValue({});

      const credentials = {
        dbName: "mydb",
        dbUser: "user",
        dbPassword: "pass",
        dbHost: "localhost",
      };
      await svc.create(10, { ...baseDto, db_credentials: credentials });

      expect(repo.upsertDbCredentials).toHaveBeenCalledWith(
        BigInt(7),
        credentials,
      );
    });

    it("still succeeds when monitor auto-creation fails", async () => {
      const env = makeEnv({ id: BigInt(7) });
      repo.create.mockResolvedValue(env);
      monitorsService.create.mockRejectedValue(
        new Error("Monitor quota exceeded"),
      );

      // Should not throw — error is swallowed with a warning
      await expect(svc.create(10, baseDto)).resolves.toBe(env);
    });

    it("still succeeds when domain auto-creation fails due to invalid URL", async () => {
      const env = makeEnv({ id: BigInt(8) });
      repo.create.mockResolvedValue(env);

      // Invalid URL — new URL() will throw
      await expect(
        svc.create(10, { ...baseDto, url: "not-a-url" }),
      ).resolves.toBe(env);
    });

    it("still succeeds when domain service throws", async () => {
      const env = makeEnv({ id: BigInt(8) });
      repo.create.mockResolvedValue(env);
      domainsService.findOrCreate.mockRejectedValue(
        new Error("Domain conflict"),
      );

      await expect(svc.create(10, baseDto)).resolves.toBe(env);
    });

    it("does not call upsertDbCredentials when dto has no db_credentials", async () => {
      const env = makeEnv({ id: BigInt(9) });
      repo.create.mockResolvedValue(env);

      await svc.create(10, baseDto);

      expect(repo.upsertDbCredentials).not.toHaveBeenCalled();
    });

    it("enforces hosting package limit by throwing BadRequestException if max_sites limit is reached", async () => {
      repo.findProjectWithHostingPackage.mockResolvedValue({
        id: BigInt(10),
        hosting_package: { max_sites: 2 },
      });
      repo.countEnvironmentsForProject.mockResolvedValue(2);

      await expect(svc.create(10, baseDto)).rejects.toThrow(
        "Environment quota reached. Your hosting package allows a maximum of 2 sites/environments for this project."
      );
      expect(repo.create).not.toHaveBeenCalled();
    });

    it("allows environment creation if max_sites limit is not reached", async () => {
      const env = makeEnv({ id: BigInt(7) });
      repo.create.mockResolvedValue(env);
      repo.findProjectWithHostingPackage.mockResolvedValue({
        id: BigInt(10),
        hosting_package: { max_sites: 2 },
      });
      repo.countEnvironmentsForProject.mockResolvedValue(1);

      const result = await svc.create(10, baseDto);
      expect(result).toBe(env);
      expect(repo.create).toHaveBeenCalled();
    });
  });

  // ── update ───────────────────────────────────────────────────────────────

  describe("update", () => {
    it("throws NotFoundException when environment not found", async () => {
      repo.findById.mockResolvedValue(null);
      await expect(svc.update(99, {} as any)).rejects.toThrow(
        NotFoundException,
      );
      expect(repo.update).not.toHaveBeenCalled();
    });

    it("calls repo.update after confirming existence", async () => {
      const env = makeEnv({ id: BigInt(1) });
      repo.findById.mockResolvedValue(env);
      repo.update.mockResolvedValue(env);

      await svc.update(1, { url: "https://updated.com" } as any);

      expect(repo.update).toHaveBeenCalledWith(BigInt(1), expect.any(Object));
    });
  });

  // ── remove ───────────────────────────────────────────────────────────────

  describe("remove", () => {
    it("throws NotFoundException when environment not found", async () => {
      repo.findById.mockResolvedValue(null);
      await expect(svc.remove(99)).rejects.toThrow(NotFoundException);
      expect(repo.delete).not.toHaveBeenCalled();
    });

    it("enqueues ENVIRONMENT_DECOMMISSION job and returns execution details", async () => {
      repo.findById.mockResolvedValue(makeEnv());

      const result = await svc.remove(1);

      expect(result).toEqual({
        environmentId: 1,
        jobExecutionId: 1,
        jobId: "1",
        message: expect.any(String),
      });
    });
  });

  // ── scanServerForNewEnv ──────────────────────────────────────────────────

  describe("scanServerForNewEnv", () => {
    it("marks sites already used in the project as alreadyInThisProject=true", async () => {
      repo.findByProject.mockResolvedValue([
        makeEnv({ root_path: "/existing/path" }),
      ]);
      serversService.scanProjects.mockResolvedValue([
        { serverId: 3, path: "/existing/path", name: "existing" },
        { serverId: 3, path: "/new/path", name: "new" },
      ]);

      const results = await svc.scanServerForNewEnv(1, 3);

      expect(results).toHaveLength(2);
      const existing = results.find((r) => r.path === "/existing/path");
      const newSite = results.find((r) => r.path === "/new/path");
      expect(existing?.alreadyInThisProject).toBe(true);
      expect(newSite?.alreadyInThisProject).toBe(false);
    });

    it("filters out results from other servers", async () => {
      repo.findByProject.mockResolvedValue([]);
      serversService.scanProjects.mockResolvedValue([
        { serverId: 3, path: "/on-server-3", name: "site-a" },
        { serverId: 99, path: "/on-other-server", name: "site-b" },
      ]);

      const results = await svc.scanServerForNewEnv(1, 3);

      expect(results).toHaveLength(1);
      expect(results[0].path).toBe("/on-server-3");
    });
  });

  describe("getWpUsers", () => {
    const creds = {
      dbHost: "localhost",
      dbUser: "wp_user",
      dbPassword: "secret",
      dbName: "wp_db",
    };

    function mockExecutor(
      implementation: (command: string) => Promise<{
        code: number;
        stdout: string;
        stderr: string;
      }>,
    ) {
      const executor = {
        execute: jest.fn(implementation),
        pushFile: jest.fn().mockResolvedValue(undefined),
      };
      (createRemoteExecutor as jest.Mock).mockReturnValue(executor);
      serversService.getServerSshConfig.mockResolvedValue({
        host: "127.0.0.1",
        port: 22,
        username: "root",
        privateKey: "key",
      });
      return executor;
    }

    beforeEach(() => {
      repo.findById.mockResolvedValue(
        makeEnv({ root_path: "/home/example.com/public_html" }),
      );
      repo.getDbCredentials.mockResolvedValue(creds);
    });

    it("runs the remote scanner with detected OpenLiteSpeed PHP", async () => {
      const executor = mockExecutor(async (command) => {
        if (command.includes("grep -oE")) {
          return {
            code: 0,
            stdout: "/usr/local/lsws/lsphp83/bin/php",
            stderr: "",
          };
        }
        if (command.includes("[ -x '/usr/local/lsws/lsphp83/bin/php' ]")) {
          return { code: 0, stdout: "yes", stderr: "" };
        }
        if (command.includes("base64 -d")) {
          return { code: 0, stdout: "", stderr: "" };
        }
        if (command.includes("bf-wp-users")) {
          return {
            code: 0,
            stdout: JSON.stringify({
              users: [
                {
                  id: 1,
                  user_login: "admin",
                  user_email: "admin@example.com",
                  display_name: "Admin",
                  user_registered: "2026-01-01 00:00:00",
                  roles: ["administrator"],
                },
              ],
            }),
            stderr: "",
          };
        }
        return { code: 0, stdout: "", stderr: "" };
      });

      const result = await svc.getWpUsers(1);

      expect(result).toHaveLength(1);
      expect(
        executor.execute.mock.calls.some(([command]) =>
          command.startsWith(
            "'/usr/local/lsws/lsphp83/bin/php' '/tmp/bf-wp-users-",
          ),
        ),
      ).toBe(true);
    });

    it("falls back to PATH php when no OpenLiteSpeed PHP is detected", async () => {
      const executor = mockExecutor(async (command) => {
        if (
          command.includes("grep -oE") ||
          command.includes("ls /usr/local/lsws")
        ) {
          return { code: 0, stdout: "", stderr: "" };
        }
        if (command.includes("base64 -d")) {
          return { code: 0, stdout: "", stderr: "" };
        }
        if (command.includes("bf-wp-users")) {
          return { code: 0, stdout: JSON.stringify({ users: [] }), stderr: "" };
        }
        return { code: 0, stdout: "", stderr: "" };
      });

      await svc.getWpUsers(1);

      expect(
        executor.execute.mock.calls.some(([command]) =>
          command.startsWith("php '/tmp/bf-wp-users-"),
        ),
      ).toBe(true);
    });

    it("throws a clear error when the scanner exits non-zero", async () => {
      mockExecutor(async (command) => {
        if (
          command.includes("grep -oE") ||
          command.includes("ls /usr/local/lsws")
        ) {
          return { code: 0, stdout: "", stderr: "" };
        }
        if (command.includes("base64 -d")) {
          return { code: 0, stdout: "", stderr: "" };
        }
        if (command.includes("bf-wp-users")) {
          return { code: 1, stdout: "", stderr: "PDO driver missing" };
        }
        return { code: 0, stdout: "", stderr: "" };
      });

      await expect(svc.getWpUsers(1)).rejects.toThrow(
        "wp-users scan failed: PDO driver missing",
      );
    });

    it("throws a clear error when script reports error with no users", async () => {
      mockExecutor(async (command) => {
        if (
          command.includes("grep -oE") ||
          command.includes("ls /usr/local/lsws")
        ) {
          return { code: 0, stdout: "", stderr: "" };
        }
        if (command.includes("base64 -d")) {
          return { code: 0, stdout: "", stderr: "" };
        }
        if (command.includes("bf-wp-users")) {
          return {
            code: 0,
            stdout: JSON.stringify({
              users: [],
              error: "DB connection failed: Access denied",
            }),
            stderr: "",
          };
        }
        return { code: 0, stdout: "", stderr: "" };
      });

      await expect(svc.getWpUsers(1)).rejects.toThrow(
        "WordPress scan error: DB connection failed: Access denied",
      );
    });

    it("throws a clear error when the scanner returns invalid JSON", async () => {
      mockExecutor(async (command) => {
        if (
          command.includes("grep -oE") ||
          command.includes("ls /usr/local/lsws")
        ) {
          return { code: 0, stdout: "", stderr: "" };
        }
        if (command.includes("base64 -d")) {
          return { code: 0, stdout: "", stderr: "" };
        }
        if (command.includes("bf-wp-users")) {
          return { code: 0, stdout: "<br>warning", stderr: "" };
        }
        return { code: 0, stdout: "", stderr: "" };
      });

      await expect(svc.getWpUsers(1)).rejects.toThrow(
        "wp-users returned invalid JSON",
      );
    });
  });

  // ── Git Deployment & Webhooks ──────────────────────────────────────────────

  describe("Git Deployment & Webhooks", () => {
    const mockEnvWithGit = {
      id: BigInt(1),
      type: "production",
      root_path: "/home/example.com/public_html",
      git_branch: "main",
      deploy_webhook_token: "secret-token-123456",
      server: { id: BigInt(5), name: "Server 5" },
    };

    it("deployGit creates a job execution and enqueues to projectsQueue", async () => {
      repo.findById.mockResolvedValue(mockEnvWithGit);

      const result = await svc.deployGit(1, {
        branch: "main",
        commitSha: "abc1234",
      });

      expect(result).toHaveProperty("jobExecutionId");
      expect(repo.createJobExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          job_type: JOB_TYPES.PROJECT_GIT_DEPLOY,
        }),
      );
    });

    it("updateGitSettings updates git branch and remote url in repo", async () => {
      repo.findById.mockResolvedValue(mockEnvWithGit);

      await svc.updateGitSettings(1, {
        git_branch: "develop",
        git_remote_url: "https://github.com/owner/repo.git",
      });

      expect(repo.updateGitDeployment).toHaveBeenCalledWith(
        BigInt(1),
        expect.objectContaining({
          git_branch: "develop",
          git_remote_url: "https://github.com/owner/repo.git",
        }),
      );
    });

    it("generateDeployWebhookToken generates a hex token and persists it", async () => {
      repo.findById.mockResolvedValue(mockEnvWithGit);

      const res = await svc.generateDeployWebhookToken(1);

      expect(res.token).toHaveLength(48);
      expect(repo.updateGitDeployment).toHaveBeenCalledWith(
        BigInt(1),
        expect.objectContaining({
          deploy_webhook_token: res.token,
        }),
      );
    });

    it("triggerDeployWebhook returns pong on GitHub ping event", async () => {
      repo.findById.mockResolvedValue(mockEnvWithGit);

      const res = await svc.triggerDeployWebhook(1, {
        token: "secret-token-123456",
        event: "ping",
      });

      expect(res).toEqual({
        message: "pong",
        environmentId: 1,
        branch: "main",
        status: "ok",
      });
    });

    it("triggerDeployWebhook skips when pushed ref does not match environment branch", async () => {
      repo.findById.mockResolvedValue(mockEnvWithGit);

      const res = await svc.triggerDeployWebhook(1, {
        token: "secret-token-123456",
        event: "push",
        body: {
          ref: "refs/heads/feature-branch",
        },
      });

      expect(res).toEqual({
        status: "skipped",
        reason: expect.stringContaining("does not match configured environment branch"),
        pushedBranch: "feature-branch",
        configuredBranch: "main",
      });
    });

    it("triggerDeployWebhook queues deploy when pushed ref matches branch", async () => {
      repo.findById.mockResolvedValue(mockEnvWithGit);

      const res = await svc.triggerDeployWebhook(1, {
        token: "secret-token-123456",
        event: "push",
        body: {
          ref: "refs/heads/main",
          after: "deadbeef00112233",
        },
      });

      expect(res).toHaveProperty("jobExecutionId");
    });

    it("triggerDeployWebhook throws UnauthorizedException on invalid token", async () => {
      repo.findById.mockResolvedValue(mockEnvWithGit);

      await expect(
        svc.triggerDeployWebhook(1, {
          token: "wrong-token",
        }),
      ).rejects.toThrow("Invalid deploy webhook token or signature");
    });

    it("triggerDeployWebhook skips tag pushes (#93)", async () => {
      repo.findById.mockResolvedValue(mockEnvWithGit);
      const deploySpy = jest.spyOn(svc, "deployGit");

      const res = await svc.triggerDeployWebhook(1, {
        token: "secret-token-123456",
        event: "push",
        body: {
          ref: "refs/tags/v1.0.0",
          after: "deadbeef00112233445566778899001122334455",
        },
      });

      expect(res).toMatchObject({ status: "skipped" });
      expect(deploySpy).not.toHaveBeenCalled();
      expect(repo.createJobExecution).not.toHaveBeenCalled();
    });

    it("triggerDeployWebhook skips branch-deletion push events (#93)", async () => {
      repo.findById.mockResolvedValue(mockEnvWithGit);
      const deploySpy = jest.spyOn(svc, "deployGit");

      const resDeleted = await svc.triggerDeployWebhook(1, {
        token: "secret-token-123456",
        event: "push",
        body: {
          ref: "refs/heads/main",
          deleted: true,
          after: "0000000000000000000000000000000000000000",
        },
      });
      expect(resDeleted).toMatchObject({ status: "skipped" });

      const resZeroAfter = await svc.triggerDeployWebhook(1, {
        token: "secret-token-123456",
        event: "push",
        body: {
          ref: "refs/heads/main",
          after: "0000000000000000000000000000000000000000",
        },
      });
      expect(resZeroAfter).toMatchObject({ status: "skipped" });
      expect(deploySpy).not.toHaveBeenCalled();
    });

    it("triggerDeployWebhook skips non-push GitHub events such as delete/create (#93)", async () => {
      repo.findById.mockResolvedValue(mockEnvWithGit);
      const deploySpy = jest.spyOn(svc, "deployGit");

      const res = await svc.triggerDeployWebhook(1, {
        token: "secret-token-123456",
        event: "delete",
        body: { ref: "feature/old", ref_type: "branch" },
      });

      expect(res).toMatchObject({ status: "skipped" });
      expect(deploySpy).not.toHaveBeenCalled();
    });

    it("triggerDeployWebhook still allows manual token-only triggers without x-github-event (#93)", async () => {
      repo.findById.mockResolvedValue(mockEnvWithGit);

      const res = await svc.triggerDeployWebhook(1, {
        token: "secret-token-123456",
        body: {},
      });

      expect(res).toHaveProperty("jobExecutionId");
    });

    it("triggerDeployWebhook deploys published GitHub release when git_deploy_source is latest_release", async () => {
      repo.findById.mockResolvedValue({
        ...mockEnvWithGit,
        git_deploy_source: "latest_release",
      });
      const deploySpy = jest.spyOn(svc, "deployGit");

      const res = await svc.triggerDeployWebhook(1, {
        token: "secret-token-123456",
        event: "release",
        body: {
          action: "published",
          release: {
            tag_name: "v2.4.0",
            draft: false,
            prerelease: false,
          },
        },
      });

      expect(res).toHaveProperty("jobExecutionId");
      expect(deploySpy).toHaveBeenCalledWith(1, {
        releaseTag: "v2.4.0",
        useLatestRelease: true,
      });
    });

    it("triggerDeployWebhook skips prereleases and branch pushes when git_deploy_source is latest_release", async () => {
      repo.findById.mockResolvedValue({
        ...mockEnvWithGit,
        git_deploy_source: "latest_release",
      });
      const deploySpy = jest.spyOn(svc, "deployGit");

      const prerelease = await svc.triggerDeployWebhook(1, {
        token: "secret-token-123456",
        event: "release",
        body: {
          action: "published",
          release: { tag_name: "v2.5.0-rc.1", draft: false, prerelease: true },
        },
      });
      expect(prerelease).toMatchObject({ status: "skipped" });

      const branchPush = await svc.triggerDeployWebhook(1, {
        token: "secret-token-123456",
        event: "push",
        body: { ref: "refs/heads/main", after: "deadbeef1234" },
      });
      expect(branchPush).toMatchObject({ status: "skipped" });
      expect(deploySpy).not.toHaveBeenCalled();
    });

    it("getServerDeployKey returns existing server public SSH key", async () => {
      repo.findById.mockResolvedValue(mockEnvWithGit);
      serversService.getServerSshConfig.mockResolvedValue({
        host: "1.2.3.4",
        port: 22,
        username: "root",
        privateKey: "fake",
      });

      (createRemoteExecutor as jest.Mock).mockReturnValue({
        execute: jest.fn().mockImplementation(async (cmd: string) => {
          if (cmd.includes("cat ~/.ssh/id_ed25519.pub")) {
            return {
              code: 0,
              stdout: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIB... test@server",
              stderr: "",
            };
          }
          return { code: 0, stdout: "", stderr: "" };
        }),
      });

      const res = await svc.getServerDeployKey(1);

      expect(res.publicKey).toContain("ssh-ed25519");
      expect(res.isGenerated).toBe(false);
    });
  });

  describe("createFull credential hygiene (#108)", () => {
    it("stores encrypted DB credentials and omits dbPassword from JobExecution log and queue payload", async () => {
      const env = makeEnv({ id: BigInt(42) });
      (repo as any).createProvisioningRecords = jest
        .fn()
        .mockImplementation(async (input: { bullJobId: string }) => ({
          environment: env,
          jobExecution: { id: BigInt(99), bull_job_id: input.bullJobId },
        }));
      const projectsQueue = (svc as unknown as { projectsQueue: { add: jest.Mock } }).projectsQueue;

      const syntheticPass = "syntHetic-Db-Pass-98765!";
      await svc.createFull(10, {
        server_id: 5,
        domain: "secure-app.example.test",
        admin_email: "admin@example.test",
        db_name: "wp_sec",
        db_user: "u_sec",
        db_password: syntheticPass,
        db_host: "localhost",
      } as any);

      expect((repo as any).createProvisioningRecords).toHaveBeenCalledWith(
        expect.objectContaining({
          dbCredentials: {
            dbName: "wp_sec",
            dbUser: "u_sec",
            dbPassword: syntheticPass,
            dbHost: "localhost",
          },
        }),
      );

      const execCall = (repo as any).createProvisioningRecords.mock.calls[0][0];
      const serializedPayload = JSON.stringify(execCall.payload);
      expect(serializedPayload).not.toContain(syntheticPass);
      expect(serializedPayload).not.toContain("dbPassword");

      const queueCall = projectsQueue.add.mock.calls[0][1];
      expect(JSON.stringify(queueCall)).not.toContain(syntheticPass);
      expect(JSON.stringify(queueCall)).not.toContain("dbPassword");
    });
  });

  describe("createFull enqueue failure and job-ID linking (#109)", () => {
    it("pre-allocates bull_job_id UUID and marks JobExecution failed when queue.add throws", async () => {
      const env = makeEnv({ id: BigInt(42) });
      (repo as any).createProvisioningRecords = jest
        .fn()
        .mockImplementation(async (input: { bullJobId: string }) => ({
          environment: env,
          jobExecution: { id: BigInt(99), bull_job_id: input.bullJobId },
        }));
      const projectsQueue = (
        svc as unknown as { projectsQueue: { add: jest.Mock } }
      ).projectsQueue;
      projectsQueue.add.mockRejectedValueOnce(new Error("Redis connection lost"));

      await expect(
        svc.createFull(10, {
          server_id: 5,
          domain: "envfail.example.test",
          admin_email: "admin@example.test",
        } as any),
      ).rejects.toThrow("Redis connection lost");

      expect((repo as any).createProvisioningRecords).toHaveBeenCalledWith(
        expect.objectContaining({
          bullJobId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
        }),
      );
      expect(repo.updateJobExecution).toHaveBeenCalledWith(
        BigInt(99),
        expect.objectContaining({
          status: "failed",
          last_error: expect.stringContaining("Redis connection lost"),
        }),
      );
    });

    it("keeps pre-allocated bull_job_id valid when post-enqueue bull_job_id update rejects", async () => {
      const env = makeEnv({ id: BigInt(42) });
      (repo as any).createProvisioningRecords = jest
        .fn()
        .mockImplementation(async (input: { bullJobId: string }) => ({
          environment: env,
          jobExecution: { id: BigInt(99), bull_job_id: input.bullJobId },
        }));
      const projectsQueue = (
        svc as unknown as { projectsQueue: { add: jest.Mock } }
      ).projectsQueue;
      projectsQueue.add.mockResolvedValueOnce({ id: "override-id" });
      repo.updateJobExecution.mockRejectedValueOnce(new Error("DB busy"));

      const result = await svc.createFull(10, {
        server_id: 5,
        domain: "envlinkfail.example.test",
        admin_email: "admin@example.test",
      } as any);

      expect(result.jobExecutionId).toBe(99);
      expect(repo.updateJobExecution).toHaveBeenCalledTimes(1);
    });
  });

  describe("upsertDbCredentials verification (#138)", () => {
    it("verifies credentials against MySQL isolated from /root/.my.cnf and rejects invalid ones", async () => {
      const env = makeEnv({ id: BigInt(11), server_id: BigInt(5) });
      repo.findById.mockResolvedValue(env);
      serversService.getServerSshConfig.mockResolvedValue({
        host: "198.51.100.1",
        port: 22,
        username: "root",
        privateKey: "key",
      });

      const execMock = jest.fn().mockImplementation((cmd: string) => {
        if (cmd.includes("SELECT 1")) {
          expect(cmd).toContain("HOME=/nonexistent");
          return Promise.resolve({
            code: 1,
            stdout: "ERROR 1045 (28000): Access denied",
            stderr: "",
          });
        }
        return Promise.resolve({ code: 0, stdout: "", stderr: "" });
      });
      (createRemoteExecutor as jest.Mock).mockReturnValue({ execute: execMock });

      await expect(
        svc.upsertDbCredentials(11, {
          dbName: "site_db",
          dbUser: "site_u",
          dbPassword: "wrong",
          dbHost: "localhost",
        }),
      ).rejects.toThrow(BadRequestException);

      expect(repo.upsertDbCredentials).not.toHaveBeenCalled();
      expect(execMock.mock.calls.some(([c]: [string]) => c.includes("rm -rf"))).toBe(
        true,
      );
    });

    it("persists DB credentials when isolated MySQL verification succeeds", async () => {
      const env = makeEnv({ id: BigInt(11), server_id: BigInt(5) });
      repo.findById.mockResolvedValue(env);
      serversService.getServerSshConfig.mockResolvedValue({
        host: "198.51.100.1",
        port: 22,
        username: "root",
        privateKey: "key",
      });
      repo.upsertDbCredentials.mockResolvedValue({
        dbName: "site_db",
        dbUser: "site_u",
        dbPassword: "good",
        dbHost: "localhost",
      });

      const execMock = jest.fn().mockResolvedValue({ code: 0, stdout: "1\n", stderr: "" });
      (createRemoteExecutor as jest.Mock).mockReturnValue({ execute: execMock });

      const saved = await svc.upsertDbCredentials(11, {
        dbName: "site_db",
        dbUser: "site_u",
        dbPassword: "good",
        dbHost: "localhost",
      });

      expect(saved.dbUser).toBe("site_u");
      expect(repo.upsertDbCredentials).toHaveBeenCalledWith(
        BigInt(11),
        expect.objectContaining({ dbName: "site_db", dbUser: "site_u" }),
      );
    });
  });

  describe("getPhpInfo", () => {
    it("fetches PHP info over SSH and persists php_version on the environment", async () => {
      const env = makeEnv({ id: BigInt(15), server_id: BigInt(5) });
      repo.findById.mockResolvedValue(env);
      repo.update.mockResolvedValue(env);
      serversService.getServerSshConfig.mockResolvedValue({
        host: "198.51.100.1",
        port: 22,
        username: "root",
        privateKey: "key",
      });

      const execMock = jest.fn().mockResolvedValue({
        code: 0,
        stdout: JSON.stringify({
          memory_limit: "256M",
          php_version: "8.3.14",
        }),
        stderr: "",
      });
      (createRemoteExecutor as jest.Mock).mockReturnValue({ execute: execMock });

      const info = await svc.getPhpInfo(15);

      expect(info.php_version).toBe("8.3.14");
      expect(repo.update).toHaveBeenCalledWith(BigInt(15), {
        php_version: "8.3.14",
      });
    });
  });
});
