import { Test } from "@nestjs/testing";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { getQueueToken } from "@nestjs/bullmq";
import { QUEUES, JOB_TYPES, ROLES } from "@bedrock-forge/shared";
import { SyncService } from "./sync.service";
import { SyncRepository } from "./sync.repository";
import {
  SyncUpdatesService,
  type RemoteUpdatesProbe,
} from "./sync-updates.service";
import { JobOrchestratorService } from "../job-executions/job-orchestrator.service";
import { ServersService } from "../servers/servers.service";

function makeRepo() {
  return {
    findEnvironmentById: jest.fn(),
    hasActiveJob: jest.fn().mockResolvedValue(false),
    createJobExecutionIfIdle: jest.fn().mockResolvedValue({ id: BigInt(101) }),
    updateJobExecution: jest.fn(),
    findJobExecutionById: jest.fn(),
    cancelJobExecutionIfActive: jest.fn(),
  };
}

function makeEnv(
  id: number,
  type: string,
  opts: { gdrive?: string | null; archived?: boolean } = {},
) {
  return {
    id: BigInt(id),
    type,
    url: `https://${type}.example.com`,
    root_path: `/home/${type}.example.com/public_html`,
    google_drive_folder_id:
      opts.gdrive !== undefined ? opts.gdrive : "gdrive-folder-1",
    protected_tables: [],
    protected_post_types: [],
    sql_protection_queries: [],
    server: {
      id: BigInt(id),
      name: `${type}-server`,
      ip_address: `10.0.0.${id}`,
      ssh_port: 22,
      ssh_user: "root",
    },
    project: {
      id: BigInt(1),
      name: "Bedrock Site",
      status: opts.archived ? "archived" : "active",
    },
  };
}

describe("SyncUpdatesService & SyncService.enqueueUpdatesSync", () => {
  let updatesSvc: SyncUpdatesService;
  let syncSvc: SyncService;
  let repo: ReturnType<typeof makeRepo>;
  let queue: { add: jest.Mock; client: Promise<{ set: jest.Mock }> };

  beforeEach(async () => {
    repo = makeRepo();
    queue = {
      add: jest.fn().mockResolvedValue({ id: "bull-101" }),
      client: Promise.resolve({ set: jest.fn() }),
    };

    const module = await Test.createTestingModule({
      providers: [
        SyncUpdatesService,
        SyncService,
        { provide: SyncRepository, useValue: repo },
        { provide: ServersService, useValue: { getServerSshConfig: jest.fn() } },
        { provide: JobOrchestratorService, useValue: { enqueue: jest.fn() } },
        { provide: getQueueToken(QUEUES.SYNC), useValue: queue },
      ],
    }).compile();

    updatesSvc = module.get(SyncUpdatesService);
    syncSvc = module.get(SyncService);
  });

  it("rejects compare when source and target are identical", async () => {
    await expect(
      updatesSvc.compareEnvironments({
        sourceEnvironmentId: 1,
        targetEnvironmentId: 1,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it("diffs Core, Plugins (Composer/Monorepo/Custom), and Themes accurately", async () => {
    repo.findEnvironmentById
      .mockResolvedValueOnce(makeEnv(1, "staging"))
      .mockResolvedValueOnce(makeEnv(2, "production"));

    const sourceProbe: RemoteUpdatesProbe = {
      is_bedrock: true,
      composer_lock_hash: "hash-new",
      core: {
        package_name: "roots/wordpress",
        management: "composer",
        version: "6.7.2",
        constraint: "^6.7",
        locked_version: "6.7.2",
        locked_ref: null,
      },
      plugins: [
        {
          slug: "woocommerce",
          name: "WooCommerce",
          package_name: "wpackagist-plugin/woocommerce",
          management: "composer",
          version: "9.4.2",
          constraint: "^9.4",
          locked_version: "9.4.2",
          locked_ref: null,
        },
        {
          slug: "github-addon",
          name: "GitHub Addon",
          package_name: null,
          management: "custom",
          version: "2.0.0",
          constraint: null,
          locked_version: null,
          locked_ref: null,
        },
      ],
      themes: [
        {
          slug: "twentytwentyfive",
          name: "Twenty Twenty-Five",
          package_name: "wpackagist-theme/twentytwentyfive",
          management: "composer",
          version: "1.1",
          constraint: "^1.1",
          locked_version: "1.1.0",
          locked_ref: null,
        },
      ],
    };

    const targetProbe: RemoteUpdatesProbe = {
      is_bedrock: true,
      composer_lock_hash: "hash-old",
      core: {
        package_name: "roots/wordpress",
        management: "composer",
        version: "6.7.1",
        constraint: "^6.7",
        locked_version: "6.7.1",
        locked_ref: null,
      },
      plugins: [
        {
          slug: "woocommerce",
          name: "WooCommerce",
          package_name: "wpackagist-plugin/woocommerce",
          management: "composer",
          version: "9.3.0",
          constraint: "^9.3",
          locked_version: "9.3.0",
          locked_ref: null,
        },
        {
          slug: "target-only-plugin",
          name: "Target Only",
          package_name: "wpackagist-plugin/target-only-plugin",
          management: "composer",
          version: "1.0.0",
          constraint: "^1.0",
          locked_version: "1.0.0",
          locked_ref: null,
        },
      ],
      themes: [
        {
          slug: "twentytwentyfive",
          name: "Twenty Twenty-Five",
          package_name: "wpackagist-theme/twentytwentyfive",
          management: "composer",
          version: "1.1",
          constraint: "^1.1",
          locked_version: "1.1.0",
          locked_ref: null,
        },
      ],
    };

    jest
      .spyOn(
        updatesSvc as unknown as {
          probeEnvironmentUpdates: (
            serverId: number,
            rootPath: string,
          ) => Promise<RemoteUpdatesProbe>;
        },
        "probeEnvironmentUpdates",
      )
      .mockResolvedValueOnce(sourceProbe)
      .mockResolvedValueOnce(targetProbe);

    const diff = await updatesSvc.compareEnvironments({
      sourceEnvironmentId: 1,
      targetEnvironmentId: 2,
    });

    expect(diff.composerLockInSync).toBe(false);
    expect(diff.core.status).toBe("source_newer");
    expect(diff.core.sourceLockedVersion).toBe("6.7.2");
    expect(diff.core.targetLockedVersion).toBe("6.7.1");

    const woo = diff.plugins.find((p) => p.slug === "woocommerce");
    expect(woo?.status).toBe("source_newer");
    expect(woo?.selectable).toBe(true);

    const gh = diff.plugins.find((p) => p.slug === "github-addon");
    expect(gh?.status).toBe("source_only");
    expect(gh?.management).toBe("custom");
    expect(gh?.selectable).toBe(true);

    const targetOnly = diff.plugins.find(
      (p) => p.slug === "target-only-plugin",
    );
    expect(targetOnly?.status).toBe("target_only");
    expect(targetOnly?.selectable).toBe(false);

    expect(diff.themes[0]?.status).toBe("match");
  });

  describe("enqueueUpdatesSync", () => {
    it("rejects selective updates with empty selection", async () => {
      await expect(
        syncSvc.enqueueUpdatesSync({
          sourceEnvironmentId: 1,
          targetEnvironmentId: 2,
          mode: "selective",
          includeCore: false,
          pluginSlugs: [],
          themeSlugs: [],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("requires Google Drive backup when Core may change unless admin skips", async () => {
      repo.findEnvironmentById.mockResolvedValueOnce(
        makeEnv(2, "production", { gdrive: null }),
      );

      await expect(
        syncSvc.enqueueUpdatesSync({
          sourceEnvironmentId: 1,
          targetEnvironmentId: 2,
          mode: "selective",
          includeCore: true,
          pluginSlugs: [],
          themeSlugs: [],
          skipSafetyBackup: false,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("blocks non-admin from skipping safety backup", async () => {
      await expect(
        syncSvc.enqueueUpdatesSync(
          {
            sourceEnvironmentId: 1,
            targetEnvironmentId: 2,
            mode: "lockfile",
            skipSafetyBackup: true,
          },
          [ROLES.MANAGER],
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it("allows plugin/theme-only selective sync without Google Drive folder and enqueues SYNC_UPDATES", async () => {
      repo.findEnvironmentById.mockResolvedValueOnce(
        makeEnv(2, "production", { gdrive: null }),
      );

      const res = await syncSvc.enqueueUpdatesSync(
        {
          sourceEnvironmentId: 1,
          targetEnvironmentId: 2,
          mode: "selective",
          includeCore: false,
          pluginSlugs: ["woocommerce"],
          themeSlugs: ["lamah-custom"],
        },
        [ROLES.MANAGER],
      );

      expect(res.jobExecutionId).toBe(101);
      expect(queue.add).toHaveBeenCalledWith(
        JOB_TYPES.SYNC_UPDATES,
        expect.objectContaining({
          sourceEnvironmentId: 1,
          targetEnvironmentId: 2,
          mode: "selective",
          includeCore: false,
          pluginSlugs: ["woocommerce"],
          themeSlugs: ["lamah-custom"],
          jobExecutionId: 101,
        }),
        expect.any(Object),
      );
    });
  });

  describe("composer.json pre-validation error surfacing", () => {
    it("throws structured BadRequestException when target composer.json has invalid JSON syntax", async () => {
      repo.findEnvironmentById
        .mockResolvedValueOnce(makeEnv(1, "staging"))
        .mockResolvedValueOnce(makeEnv(2, "production"));

      const sourceProbe: RemoteUpdatesProbe = {
        is_bedrock: true,
        composer_lock_hash: "hash-ok",
        core: {
          package_name: "roots/wordpress",
          management: "composer",
          version: "6.7.1",
          constraint: "^6.7",
          locked_version: "6.7.1",
        },
        plugins: [],
        themes: [],
      };

      const targetProbe: RemoteUpdatesProbe & {
        validation: {
          composer_json_found: boolean;
          json_valid: boolean;
          json_error: string | null;
          composer_valid: boolean | null;
          errors: string[];
          warnings: string[];
        };
      } = {
        is_bedrock: false,
        composer_lock_hash: null,
        core: {
          package_name: null,
          management: "custom",
          version: null,
          constraint: null,
          locked_version: null,
        },
        plugins: [],
        themes: [],
        validation: {
          composer_json_found: true,
          json_valid: false,
          json_error: "Syntax error",
          composer_valid: false,
          errors: ["composer.json contains invalid JSON: Syntax error"],
          warnings: [],
        },
      };

      jest
        .spyOn(updatesSvc as never, "probeEnvironmentUpdates" as never)
        .mockResolvedValueOnce(sourceProbe as never)
        .mockResolvedValueOnce(targetProbe as never);

      try {
        await updatesSvc.compareEnvironments({
          sourceEnvironmentId: 1,
          targetEnvironmentId: 2,
        });
        throw new Error("Expected compareEnvironments to throw");
      } catch (err) {
        expect(err).toBeInstanceOf(BadRequestException);
        const body = (err as BadRequestException).getResponse() as Record<
          string,
          unknown
        >;
        expect(body.code).toBe("COMPOSER_INVALID_JSON");
        expect(body.details).toEqual(
          expect.objectContaining({
            environment: "production",
            file: "composer.json",
            jsonError: "Syntax error",
          }),
        );
      }
    });
  });
});
