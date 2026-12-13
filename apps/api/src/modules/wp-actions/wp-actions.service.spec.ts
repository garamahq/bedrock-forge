import { Test } from "@nestjs/testing";
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { getQueueToken } from "@nestjs/bullmq";
import { WpActionsService } from "./wp-actions.service";
import { WpActionsRepository } from "./wp-actions.repository";
import { ServersService } from "../servers/servers.service";
import { JobOrchestratorService } from "../job-executions/job-orchestrator.service";
import { QUEUES, JOB_TYPES } from "@bedrock-forge/shared";

jest.mock("@bedrock-forge/remote-executor", () => ({
  createRemoteExecutor: jest.fn(),
}));

import { createRemoteExecutor } from "@bedrock-forge/remote-executor";

describe("WpActionsService", () => {
  let service: WpActionsService;
  let repo: { findEnvironment: jest.Mock; hasActiveCoreUpdateJob: jest.Mock };
  let serversService: { getServerSshConfig: jest.Mock };
  let jobOrchestrator: { enqueue: jest.Mock };
  let queue: { add: jest.Mock };
  let mockExecutor: { execute: jest.Mock; pushFile: jest.Mock };

  beforeEach(async () => {
    repo = {
      findEnvironment: jest.fn(),
      hasActiveCoreUpdateJob: jest.fn().mockResolvedValue(false),
    };
    serversService = {
      getServerSshConfig: jest.fn().mockResolvedValue({
        host: "127.0.0.1",
        port: 22,
        username: "deploy",
      }),
    };
    jobOrchestrator = {
      enqueue: jest.fn().mockResolvedValue({
        jobExecutionId: 101,
        bullJobId: "bull-1",
      }),
    };
    queue = {
      add: jest.fn(),
    };
    mockExecutor = {
      execute: jest.fn().mockResolvedValue({ code: 0, stdout: "Success", stderr: "" }),
      pushFile: jest.fn().mockResolvedValue(undefined),
    };
    (createRemoteExecutor as jest.Mock).mockReturnValue(mockExecutor);

    const module = await Test.createTestingModule({
      providers: [
        WpActionsService,
        { provide: WpActionsRepository, useValue: repo },
        { provide: ServersService, useValue: serversService },
        { provide: JobOrchestratorService, useValue: jobOrchestrator },
        { provide: getQueueToken(QUEUES.WP_ACTIONS), useValue: queue },
      ],
    }).compile();

    service = module.get<WpActionsService>(WpActionsService);
  });

  describe("runCli", () => {
    it("throws NotFoundException if environment not found", async () => {
      repo.findEnvironment.mockResolvedValue(null);
      await expect(service.runCli(999, { command: "cache flush" })).rejects.toThrow(
        NotFoundException,
      );
    });

    it("throws BadRequestException if environment has no root_path", async () => {
      repo.findEnvironment.mockResolvedValue({ id: BigInt(1), root_path: null });
      await expect(service.runCli(1, { command: "cache flush" })).rejects.toThrow(
        BadRequestException,
      );
    });

    it("throws BadRequestException if command contains shell chaining or dangerous tokens", async () => {
      repo.findEnvironment.mockResolvedValue({
        id: BigInt(1),
        root_path: "/var/www/site",
        server: { id: 10 },
      });
      mockExecutor.execute.mockResolvedValue({ code: 0, stdout: "bedrock", stderr: "" });

      await expect(service.runCli(1, { command: "cache flush; rm -rf /" })).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.runCli(1, { command: "eval-file hack.php" })).rejects.toThrow(
        BadRequestException,
      );
    });

    it("successfully runs clean wp command stripping leading 'wp ' prefix", async () => {
      repo.findEnvironment.mockResolvedValue({
        id: BigInt(1),
        root_path: "/var/www/site",
        server: { id: 10 },
      });
      mockExecutor.execute.mockImplementation(async (cmd: string) => {
        if (cmd.startsWith("[ -d ") && cmd.includes("/web/wp")) return { code: 0, stdout: "bedrock", stderr: "" };
        if (cmd.startsWith("stat -c '%U'")) return { code: 0, stdout: "siteuser\n", stderr: "" };
        if (cmd === "id -u && id -un") return { code: 0, stdout: "0\nroot\n", stderr: "" };
        if (cmd.includes("command -v sudo")) return { code: 0, stdout: "", stderr: "" };
        if (cmd.includes("ls /usr/local/lsws/lsphp*/bin/php")) {
          return { code: 0, stdout: "/usr/local/lsws/lsphp83/bin/php\n", stderr: "" };
        }
        if (cmd.includes("which wp")) return { code: 0, stdout: "/usr/local/bin/wp\n", stderr: "" };
        if (cmd.includes("cache flush")) {
          return { code: 0, stdout: "Success: Cache flushed.", stderr: "" };
        }
        return { code: 0, stdout: "", stderr: "" };
      });

      const result = await service.runCli(1, { command: "wp cache flush" });
      expect(result.command).toBe("wp cache flush");
      expect(result.stdout).toContain("Success: Cache flushed.");
      expect(result.exitCode).toBe(0);
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
      const wpCall = mockExecutor.execute.mock.calls.find(([c]: [string]) =>
        c.includes("cache flush"),
      )?.[0] as string;
      expect(wpCall).toContain("sudo -u siteuser '/usr/local/lsws/lsphp83/bin/php' '/usr/local/bin/wp'");
    });
  });

  describe("runSearchReplace", () => {
    it("constructs and runs safe wp search-replace with dry-run under site owner and lsphp", async () => {
      repo.findEnvironment.mockResolvedValue({
        id: BigInt(1),
        root_path: "/var/www/site",
        server: { id: 10 },
      });
      mockExecutor.execute.mockImplementation(async (cmd: string) => {
        if (cmd.startsWith("[ -d ") && cmd.includes("/web/wp")) return { code: 0, stdout: "bedrock", stderr: "" };
        if (cmd.startsWith("stat -c '%U'")) return { code: 0, stdout: "siteuser\n", stderr: "" };
        if (cmd === "id -u && id -un") return { code: 0, stdout: "0\nroot\n", stderr: "" };
        if (cmd.includes("command -v sudo")) return { code: 0, stdout: "", stderr: "" };
        if (cmd.includes("ls /usr/local/lsws/lsphp*/bin/php")) {
          return { code: 0, stdout: "/usr/local/lsws/lsphp83/bin/php\n", stderr: "" };
        }
        if (cmd.includes("which wp")) return { code: 0, stdout: "/usr/local/bin/wp\n", stderr: "" };
        if (cmd.includes("search-replace")) {
          return { code: 0, stdout: "50 replacements found", stderr: "" };
        }
        return { code: 0, stdout: "", stderr: "" };
      });

      const result = await service.runSearchReplace(1, {
        search: "http://old.com",
        replace: "https://new.com",
        dry_run: true,
        skip_transients: true,
      });

      expect(result.dryRun).toBe(true);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("50 replacements found");
      const executedCmd = mockExecutor.execute.mock.calls.find(([c]: [string]) =>
        c.includes("search-replace"),
      )?.[0] as string;
      expect(executedCmd).toContain("search-replace");
      expect(executedCmd).toContain("--dry-run");
      expect(executedCmd).not.toContain("--skip-transients");
    });
  });

  describe("exportDb", () => {
    it("creates backup dir and runs wp db export under site runtime", async () => {
      repo.findEnvironment.mockResolvedValue({
        id: BigInt(1),
        root_path: "/var/www/site",
        backup_path: "/var/backups",
        server: { id: 10 },
      });
      mockExecutor.execute.mockImplementation(async (cmd: string) => {
        if (cmd.startsWith("[ -d ") && cmd.includes("/web/wp")) return { code: 0, stdout: "bedrock", stderr: "" };
        if (cmd.includes("db export")) {
          return { code: 0, stdout: "Success: Exported to file", stderr: "" };
        }
        if (cmd.includes("stat -c '%s'")) {
          return { code: 0, stdout: "1048576", stderr: "" };
        }
        return { code: 0, stdout: "", stderr: "" };
      });

      const result = await service.exportDb(1);
      expect(result.success).toBe(true);
      expect(result.filename).toMatch(/^db-snapshot-.*\.sql$/);
      expect(result.sizeBytes).toBe(1048576);
    });
  });

  describe("enqueueFix", () => {
    it("enqueues fix action via JobOrchestrator", async () => {
      repo.findEnvironment.mockResolvedValue({
        id: BigInt(1),
        root_path: "/var/www/site",
        server: { id: 10 },
      });

      const res = await service.enqueueFix(1, { action: "clear_cache" });
      expect(res.jobExecutionId).toBe(101);
      expect(jobOrchestrator.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          queueName: QUEUES.WP_ACTIONS,
          jobType: JOB_TYPES.WP_FIX_ACTION,
          payload: { environmentId: 1, action: "clear_cache" },
        }),
      );
    });
  });

  describe("enqueueCoreUpdate", () => {
    it("forwards target_version and sync_lockfile options to job payload", async () => {
      repo.findEnvironment.mockResolvedValue({
        id: BigInt(27),
        root_path: "/home/e-naas.staging.ly/public_html",
        server: { id: 3 },
      });

      const res = await (service as any).enqueueCoreUpdate(27, {
        target_version: "7.1.5",
        sync_lockfile: true,
      });

      expect(res.jobExecutionId).toBe(101);
      expect(jobOrchestrator.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          queueName: QUEUES.WP_ACTIONS,
          jobType: JOB_TYPES.WP_CORE_UPDATE,
          payload: {
            environmentId: 27,
            targetVersion: "7.1.5",
            syncLockfile: true,
          },
        }),
      );
    });

    it("throws ConflictException when a wp:core-update job is already active or queued", async () => {
      repo.findEnvironment.mockResolvedValue({
        id: BigInt(27),
        root_path: "/home/e-naas.staging.ly/public_html",
        server: { id: 3 },
      });
      repo.hasActiveCoreUpdateJob.mockResolvedValue(true);

      await expect(service.enqueueCoreUpdate(27)).rejects.toThrow(
        ConflictException,
      );
      expect(jobOrchestrator.enqueue).not.toHaveBeenCalled();
    });
  });
});
