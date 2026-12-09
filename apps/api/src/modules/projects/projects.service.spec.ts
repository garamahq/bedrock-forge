import { Test } from "@nestjs/testing";
import { getQueueToken } from "@nestjs/bullmq";
import { ProjectsService } from "./projects.service";
import { ProjectsRepository } from "./projects.repository";
import { PrismaService } from "../../prisma/prisma.service";
import { DomainsService } from "../domains/domains.service";
import { MonitorsService } from "../monitors/monitors.service";
import { BackupSchedulesService } from "../backups/backup-schedules.service";
import { PluginUpdateSchedulesService } from "../plugin-update-schedules/plugin-update-schedules.service";
import { QUEUES } from "@bedrock-forge/shared";
import { BadRequestException } from "@nestjs/common";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeRepo() {
  return {
    findAllPaginated: jest.fn(),
    findById: jest.fn(),
    findProjectHistory: jest.fn(),
    create: jest.fn(),
    createFull: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    importFromServer: jest.fn(),
    importBulk: jest.fn(),
    getSchedulesForEnvironments: jest.fn().mockResolvedValue({
      backupSchedules: [],
      pluginUpdateSchedules: [],
      monitors: [],
    }),
    disableEnvironmentSchedules: jest.fn().mockResolvedValue([]),
    enableEnvironmentMonitors: jest.fn().mockResolvedValue([]),
    createJobExecution: jest.fn().mockResolvedValue({ id: BigInt(99) }),
    updateBullJobId: jest.fn().mockResolvedValue({}),
  };
}

function makePrisma() {
  return {
    backupSchedule: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({}),
    },
    pluginUpdateSchedule: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({}),
    },
    monitor: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({}),
    },
    cleanupSchedule: {
      updateMany: jest.fn().mockResolvedValue({}),
    },
    securityScanSchedule: {
      updateMany: jest.fn().mockResolvedValue({}),
    },
    jobExecution: {
      create: jest.fn().mockResolvedValue({ id: BigInt(99) }),
    },
    $transaction: jest.fn().mockImplementation((promises) => Promise.all(promises)),
  };
}

function makeQueue() {
  return { add: jest.fn().mockResolvedValue({ id: "job-abc" }) };
}

function makeDomainsService() {
  return { findOrCreate: jest.fn().mockResolvedValue({}) };
}

function makeMonitorsService() {
  return {
    create: jest.fn().mockResolvedValue({}),
    registerRepeatable: jest.fn().mockResolvedValue({}),
    unregisterRepeatable: jest.fn().mockResolvedValue({}),
  };
}

function makeBackupSchedulesService() {
  return { removeRepeatableJob: jest.fn().mockResolvedValue({}) };
}

function makePluginUpdateSchedulesService() {
  return { removeRepeatableJob: jest.fn().mockResolvedValue({}) };
}

function makeProject(id: bigint = BigInt(1)) {
  return { id, name: "My Site", client_id: BigInt(2) };
}

function makeEnvironment(id: bigint = BigInt(10)) {
  return {
    id,
    type: "production",
    url: "https://mysite.com",
    root_path: "/var/www/html",
    server_id: BigInt(5),
    project_id: BigInt(1),
  };
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe("ProjectsService", () => {
  let svc: ProjectsService;
  let repo: ReturnType<typeof makeRepo>;
  let domainsService: ReturnType<typeof makeDomainsService>;
  let monitorsService: ReturnType<typeof makeMonitorsService>;
  let backupSchedulesService: ReturnType<typeof makeBackupSchedulesService>;
  let pluginUpdateSchedulesService: ReturnType<typeof makePluginUpdateSchedulesService>;
  let queue: ReturnType<typeof makeQueue>;

  let prisma: ReturnType<typeof makePrisma>;

  beforeEach(async () => {
    repo = makeRepo();
    domainsService = makeDomainsService();
    monitorsService = makeMonitorsService();
    backupSchedulesService = makeBackupSchedulesService();
    pluginUpdateSchedulesService = makePluginUpdateSchedulesService();
    queue = makeQueue();
    prisma = makePrisma();

    const module = await Test.createTestingModule({
      providers: [
        ProjectsService,
        { provide: ProjectsRepository, useValue: repo },
        { provide: PrismaService, useValue: prisma },
        { provide: getQueueToken(QUEUES.PROJECTS), useValue: queue },
        { provide: DomainsService, useValue: domainsService },
        { provide: MonitorsService, useValue: monitorsService },
        { provide: BackupSchedulesService, useValue: backupSchedulesService },
        { provide: PluginUpdateSchedulesService, useValue: pluginUpdateSchedulesService },
      ],
    }).compile();

    svc = module.get(ProjectsService);
  });

  // ── CRUD ────────────────────────────────────────────────────────────────

  describe("findOne", () => {
    it("delegates to repo with BigInt id", () => {
      repo.findById.mockResolvedValue(makeProject());
      svc.findOne(5);
      expect(repo.findById).toHaveBeenCalledWith(BigInt(5));
    });

    it("maps is_bedrock boolean from latest plugin scan without leaking plugin_scans array", async () => {
      repo.findById.mockResolvedValue({
        ...makeProject(BigInt(5)),
        environments: [
          {
            ...makeEnvironment(BigInt(10)),
            plugin_scans: [
              { plugins: { is_bedrock: true, plugins: [{ slug: "acf" }] } },
            ],
          },
          {
            ...makeEnvironment(BigInt(11)),
            url: "https://classic.test",
            plugin_scans: [
              { plugins: { is_bedrock: false, plugins: [{ slug: "akismet" }] } },
            ],
          },
          {
            ...makeEnvironment(BigInt(12)),
            url: "https://unscanned.test",
            plugin_scans: [],
          },
        ],
      });

      const project = await svc.findOne(5);

      expect(project.environments[0]).toMatchObject({
        id: BigInt(10),
        is_bedrock: true,
      });
      expect(project.environments[0]).not.toHaveProperty("plugin_scans");
      expect(project.environments[1]).toMatchObject({
        id: BigInt(11),
        is_bedrock: false,
      });
      expect(project.environments[1]).not.toHaveProperty("plugin_scans");
      expect(project.environments[2]).toMatchObject({
        id: BigInt(12),
        is_bedrock: null,
      });
    });
  });

  describe("getHistory", () => {
    it("merges environment operations with redacted audit summaries", async () => {
      repo.findById.mockResolvedValue({
        id: BigInt(1),
        environments: [
          { id: BigInt(10), type: "production", url: "https://mysite.com" },
        ],
      } as Awaited<ReturnType<ProjectsRepository["findById"]>>);
      repo.findProjectHistory.mockResolvedValue({
        jobs: [
          {
            id: BigInt(77),
            queue_name: "backups",
            job_type: "backup:create",
            status: "completed",
            created_at: new Date("2026-09-20T10:00:00.000Z"),
            started_at: new Date("2026-09-20T10:00:01.000Z"),
            completed_at: new Date("2026-09-20T10:00:02.000Z"),
            environment: {
              id: BigInt(10),
              type: "production",
              url: "https://mysite.com",
            },
          },
        ],
        auditLogs: [
          {
            id: BigInt(19),
            action: "environment.update",
            resource_type: "environment",
            resource_id: BigInt(10),
            metadata: { outcome: "success", userEmail: "private@example.test" },
            created_at: new Date("2026-09-19T10:00:00.000Z"),
            user: { name: "Operator" },
          },
        ],
        totalJobs: 1,
        totalAuditLogs: 1,
      });

      const result = await svc.getHistory(1, 1, 10, "backup");

      expect(repo.findProjectHistory).toHaveBeenCalledWith(
        BigInt(1),
        [BigInt(10)],
        1,
        10,
        "backup",
      );
      expect(result.data[0]).toEqual(
        expect.objectContaining({
          id: "job:77",
          kind: "operation",
          action: "backup:create",
          status: "completed",
          environment: {
            id: 10,
            type: "production",
            url: "https://mysite.com",
          },
        }),
      );
      expect(result.data[1]).not.toHaveProperty("metadata");
      expect(result.data[1]?.environment).toEqual({
        id: 10,
        type: "production",
        url: "https://mysite.com",
      });
    });
  });

  describe("create", () => {
    it("converts ids to BigInt before delegating", async () => {
      repo.create.mockResolvedValue(makeProject());
      await svc.create({
        name: "New Site",
        client_id: 3,
        hosting_package_id: 7,
        support_package_id: 2,
      } as any);
      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          client_id: BigInt(3),
          hosting_package_id: BigInt(7),
          support_package_id: BigInt(2),
        }),
      );
    });

    it("rejects credential-like content in project notes", async () => {
      expect(() =>
        svc.create({
          name: "New Site",
          client_id: 3,
          notes: "DB_PASSWORD=real-secret-value",
        }),
      ).toThrow(BadRequestException);
      expect(repo.create).not.toHaveBeenCalled();
    });

    it("allows placeholder examples in project notes", async () => {
      repo.create.mockResolvedValue(makeProject());
      await svc.create({
        name: "New Site",
        client_id: 3,
        notes: "Set API_KEY=your-api-key in the integration settings.",
      });
      expect(repo.create).toHaveBeenCalled();
    });
  });

  // ── importFromServer ────────────────────────────────────────────────────

  describe("importFromServer", () => {
    it("calls repo.importFromServer and then auto-creates domain + monitor", async () => {
      const project = makeProject(BigInt(1));
      const environment = makeEnvironment(BigInt(10));
      repo.importFromServer.mockResolvedValue({ project, environment });

      const result = await svc.importFromServer({
        name: "My Site",
        client_id: 2,
        server_id: 5,
        url: "https://mysite.com",
        root_path: "/var/www/html",
      } as any);

      expect(repo.importFromServer).toHaveBeenCalled();
      expect(monitorsService.create).toHaveBeenCalledWith(
        expect.objectContaining({ environment_id: 10, enabled: true }),
      );
      expect(domainsService.findOrCreate).toHaveBeenCalledWith("mysite.com");
      expect(result).toEqual({ project, environment });
    });

    it("still returns result when domain auto-creation fails", async () => {
      const project = makeProject(BigInt(1));
      const environment = makeEnvironment(BigInt(10));
      repo.importFromServer.mockResolvedValue({ project, environment });
      domainsService.findOrCreate.mockRejectedValue(
        new Error("Domain conflict"),
      );

      // Should not throw
      await expect(
        svc.importFromServer({
          name: "My Site",
          client_id: 2,
          server_id: 5,
          url: "https://mysite.com",
          root_path: "/var/www/html",
        } as any),
      ).resolves.toEqual({ project, environment });
    });
  });

  // ── importBulk ──────────────────────────────────────────────────────────

  describe("importBulk", () => {
    it("creates monitors and domains for each imported environment", async () => {
      const results = [
        {
          project: makeProject(BigInt(1)),
          environment: makeEnvironment(BigInt(10)),
        },
        {
          project: makeProject(BigInt(2)),
          environment: {
            ...makeEnvironment(BigInt(11)),
            url: "https://site2.com",
            id: BigInt(11),
          },
        },
      ];
      repo.importBulk.mockResolvedValue(results);

      await svc.importBulk({
        projects: [
          {
            name: "Site 1",
            client_id: 1,
            server_id: 5,
            url: "https://mysite.com",
            root_path: "/a",
          },
          {
            name: "Site 2",
            client_id: 1,
            server_id: 5,
            url: "https://site2.com",
            root_path: "/b",
          },
        ],
      } as any);

      expect(monitorsService.create).toHaveBeenCalledTimes(2);
      expect(domainsService.findOrCreate).toHaveBeenCalledTimes(2);
    });

    it("creates main domain entry when mainDomain is provided", async () => {
      const results = [
        {
          project: makeProject(BigInt(1)),
          // environment URL matches the subdomain from input
          environment: {
            ...makeEnvironment(BigInt(10)),
            url: "https://sub.mysite.com",
          },
        },
      ];
      repo.importBulk.mockResolvedValue(results);

      await svc.importBulk({
        projects: [
          {
            name: "Site 1",
            client_id: 1,
            server_id: 5,
            url: "https://sub.mysite.com",
            root_path: "/a",
            main_domain: "mysite.com",
          },
        ],
      } as any);

      // domain.findOrCreate called once with mainDomain (subdomain is skipped in favour of apex)
      expect(domainsService.findOrCreate).toHaveBeenCalledTimes(1);
      expect(domainsService.findOrCreate).toHaveBeenCalledWith("mysite.com");
    });

    it("still completes when monitor/domain creation fails for one entry", async () => {
      const results = [
        {
          project: makeProject(BigInt(1)),
          environment: makeEnvironment(BigInt(10)),
        },
      ];
      repo.importBulk.mockResolvedValue(results);
      monitorsService.create.mockRejectedValue(new Error("Monitor quota"));
      domainsService.findOrCreate.mockRejectedValue(
        new Error("Domain conflict"),
      );

      // Should not throw
      await expect(
        svc.importBulk({
          projects: [
            {
              name: "x",
              client_id: 1,
              server_id: 5,
              url: "https://x.com",
              root_path: "/x",
            },
          ],
        } as any),
      ).resolves.toBeDefined();
    });
  });

  // ── remove ──────────────────────────────────────────────────────────────
  describe("remove", () => {
    it("deletes project directly from repository when it has no environments", async () => {
      const project = { ...makeProject(), environments: [] };
      repo.findById.mockResolvedValue(project);
      repo.remove.mockResolvedValue(project);

      await svc.remove(1);

      expect(repo.findById).toHaveBeenCalledWith(BigInt(1));
      expect(repo.remove).toHaveBeenCalledWith(BigInt(1));
      expect(queue.add).not.toHaveBeenCalled();
    });

    it("queues a decommissioning job when it has environments", async () => {
      const env = { ...makeEnvironment(), server: { id: BigInt(5), name: "Server 1", ip_address: "1.1.1.1", status: "active" } };
      const project = { ...makeProject(), environments: [env] };
      repo.findById.mockResolvedValue(project);
      repo.update.mockResolvedValue(project);

      const result = await svc.remove(1) as any;

      expect(repo.findById).toHaveBeenCalledWith(BigInt(1));
      expect(repo.update).toHaveBeenCalledWith(BigInt(1), { status: "archived" });
      expect(queue.add).toHaveBeenCalledWith(
        "project:archive",
        expect.objectContaining({
          projectId: 1,
          createBackup: false,
          deleteFromCyberpanel: true,
          deleteProject: true,
          jobExecutionId: 99,
        }),
        expect.any(Object),
      );
      expect(result).toHaveProperty("message");
      expect(result.message).toContain("Decommissioning job queued");
    });
  });

  describe("createFull credential hygiene (#108)", () => {
    it("persists encrypted DB credentials inside createFull and omits dbPassword from BullMQ payload", async () => {
      const project = makeProject(BigInt(12));
      const environment = makeEnvironment(BigInt(34));
      (repo as any).createFull.mockResolvedValue({
        project,
        environment,
        jobExecution: { id: BigInt(77) },
      });

      const syntheticPass = "proj-Secr3t-Pass-4321!";
      await svc.createFull({
        name: "Secure Site",
        client_id: 2,
        server_id: 5,
        domain: "secure-proj.example.test",
        admin_email: "admin@example.test",
        db_name: "wp_proj",
        db_user: "u_proj",
        db_password: syntheticPass,
        db_host: "localhost",
      } as any);

      expect((repo as any).createFull).toHaveBeenCalledWith(
        expect.objectContaining({
          dbCredentials: {
            dbName: "wp_proj",
            dbUser: "u_proj",
            dbPassword: syntheticPass,
            dbHost: "localhost",
          },
        }),
      );

      const queuePayload = queue.add.mock.calls[0][1];
      expect(JSON.stringify(queuePayload)).not.toContain(syntheticPass);
      expect(JSON.stringify(queuePayload)).not.toContain("dbPassword");
    });

    it("forwards custom db_host to both repository credentials and BullMQ clone payload (#110)", async () => {
      const project = makeProject(BigInt(15));
      const environment = makeEnvironment(BigInt(39));
      (repo as any).createFull.mockResolvedValue({
        project,
        environment,
        jobExecution: { id: BigInt(88) },
      });

      await svc.createFull({
        name: "Clone Custom Host",
        client_id: 2,
        server_id: 5,
        domain: "clone-custom.example.test",
        admin_email: "admin@example.test",
        source_environment_id: 10,
        db_name: "wp_clone",
        db_user: "u_clone",
        db_password: "clone-Pass-123!",
        db_host: " 127.0.0.1 ",
      } as any);

      expect((repo as any).createFull).toHaveBeenCalledWith(
        expect.objectContaining({
          dbCredentials: expect.objectContaining({
            dbHost: "127.0.0.1",
          }),
        }),
      );
      expect(queue.add).toHaveBeenCalledWith(
        "project:create-bedrock",
        expect.objectContaining({
          sourceEnvironmentId: 10,
          cyberpanel: expect.objectContaining({
            dbHost: "127.0.0.1",
          }),
        }),
        expect.any(Object),
      );
    });

    it("rejects malformed db_host before creating project or queueing job (#110)", async () => {
      await expect(
        svc.createFull({
          name: "Bad Host",
          client_id: 2,
          server_id: 5,
          domain: "bad-host.example.test",
          admin_email: "admin@example.test",
          source_environment_id: 10,
          db_host: "localhost; rm -rf /",
        } as any),
      ).rejects.toThrow(BadRequestException);

      expect((repo as any).createFull).not.toHaveBeenCalled();
      expect(queue.add).not.toHaveBeenCalled();
    });
  });

  describe("createFull enqueue failure and job-ID linking (#109)", () => {
    it("pre-allocates bull_job_id UUID, stores safe payload, and marks JobExecution failed when Redis add rejects", async () => {
      const project = makeProject(BigInt(12));
      const environment = makeEnvironment(BigInt(34));
      (repo as any).createFull.mockResolvedValue({
        project,
        environment,
        jobExecution: { id: BigInt(77), bull_job_id: "pre-uuid-1" },
      });
      (repo as any).markJobExecutionFailed = jest.fn().mockResolvedValue({});
      queue.add.mockRejectedValueOnce(new Error("Redis unavailable"));

      await expect(
        svc.createFull({
          name: "Resilient Site",
          client_id: 2,
          server_id: 5,
          domain: "resilient.example.test",
          admin_email: "admin@example.test",
        } as any),
      ).rejects.toThrow("Redis unavailable");

      expect((repo as any).createFull).toHaveBeenCalledWith(
        expect.objectContaining({
          bullJobId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
          payload: expect.objectContaining({
            cyberpanel: expect.objectContaining({
              domain: "resilient.example.test",
            }),
          }),
        }),
      );
      expect(queue.add).toHaveBeenCalledWith(
        "project:create-bedrock",
        expect.objectContaining({ jobExecutionId: 77 }),
        expect.objectContaining({ jobId: expect.stringMatching(/^[0-9a-f-]{36}$/i) }),
      );
      expect((repo as any).markJobExecutionFailed).toHaveBeenCalledWith(
        BigInt(77),
        expect.stringContaining("Redis unavailable"),
      );
    });

    it("keeps pre-allocated bull_job_id traceable without marking failed if post-enqueue updateBullJobId throws", async () => {
      const project = makeProject(BigInt(12));
      const environment = makeEnvironment(BigInt(34));
      (repo as any).createFull.mockImplementation(async (input: { bullJobId: string }) => ({
        project,
        environment,
        jobExecution: { id: BigInt(77), bull_job_id: input.bullJobId },
      }));
      (repo as any).markJobExecutionFailed = jest.fn().mockResolvedValue({});
      queue.add.mockResolvedValueOnce({ id: "external-diff-id" });
      repo.updateBullJobId.mockRejectedValueOnce(new Error("Transient DB error"));

      const result = await svc.createFull({
        name: "Link Failure Site",
        client_id: 2,
        server_id: 5,
        domain: "linkfail.example.test",
        admin_email: "admin@example.test",
      } as any);

      expect(result.jobExecutionId).toBe(77);
      expect((repo as any).markJobExecutionFailed).not.toHaveBeenCalled();
    });
  });

  describe("update status archiving (#140)", () => {
    it("disables and unregisters all environment schedules when update sets status to archived", async () => {
      const env = makeEnvironment(BigInt(10));
      const project = { ...makeProject(BigInt(1)), status: "active", environments: [env] };
      const archivedProject = { ...project, status: "archived" };
      repo.findById.mockResolvedValue(project);
      repo.update.mockResolvedValue(archivedProject);
      (repo as any).getSchedulesForEnvironments = jest.fn().mockResolvedValue({
        monitors: [{ id: BigInt(3) }],
        backupSchedules: [{ id: BigInt(4) }],
        pluginUpdateSchedules: [{ id: BigInt(5) }],
      });
      (repo as any).disableEnvironmentSchedules = jest.fn().mockResolvedValue(undefined);

      const res = await svc.update(1, { status: "archived" } as any);

      expect(res.status).toBe("archived");
      expect((repo as any).disableEnvironmentSchedules).toHaveBeenCalledWith([BigInt(10)]);
      expect(monitorsService.unregisterRepeatable).toHaveBeenCalledWith({ id: BigInt(3) });
      expect(backupSchedulesService.removeRepeatableJob).toHaveBeenCalledWith(4);
      expect(pluginUpdateSchedulesService.removeRepeatableJob).toHaveBeenCalledWith(5);
    });

    it("does not disable schedules when update does not archive the project", async () => {
      const env = makeEnvironment(BigInt(10));
      const project = { ...makeProject(BigInt(1)), status: "active", environments: [env] };
      repo.findById.mockResolvedValue(project);
      repo.update.mockResolvedValue({ ...project, name: "Renamed" });
      (repo as any).disableEnvironmentSchedules = jest.fn();

      await svc.update(1, { name: "Renamed" } as any);

      expect((repo as any).disableEnvironmentSchedules).not.toHaveBeenCalled();
      expect(monitorsService.unregisterRepeatable).not.toHaveBeenCalled();
    });
  });
});
