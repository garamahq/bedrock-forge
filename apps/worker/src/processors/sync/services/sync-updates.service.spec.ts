import { Test } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import { JOB_TYPES } from "@bedrock-forge/shared";
import { SyncUpdatesService } from "./sync-updates.service";
import { SyncDbService } from "./sync-db.service";
import { LayoutDetectorService } from "./layout-detector.service";
import { StepTracker } from "../../../services/step-tracker";
import * as siteHealth from "../../../utils/site-health";

function makeExecutor(
  handler: (cmd: string) => { code: number; stdout: string; stderr: string },
) {
  return {
    execute: jest.fn().mockImplementation(async (cmd: string) => handler(cmd)),
    pushFile: jest.fn().mockResolvedValue(undefined),
    pullFile: jest.fn().mockResolvedValue(Buffer.from("{}")),
    pullFileToPath: jest
      .fn()
      .mockImplementation(async (_remote: string, localPath: string) => {
        require("fs").writeFileSync(localPath, "{}");
      }),
    pushFileFromStream: jest.fn().mockResolvedValue(undefined),
  };
}

function makeTracker() {
  return {
    track: jest.fn().mockResolvedValue(undefined),
    trackCommand: jest.fn().mockResolvedValue(undefined),
    updateProgress: jest.fn().mockResolvedValue(undefined),
    isCancelled: jest.fn().mockResolvedValue(false),
    complete: jest.fn().mockResolvedValue(undefined),
    fail: jest.fn().mockResolvedValue(undefined),
  } as unknown as StepTracker;
}

const sourceProbeJson = JSON.stringify({
  is_bedrock: true,
  composer_dir: "/home/staging.example.com/public_html",
  content_dir: "/home/staging.example.com/public_html/web/app",
  wp_version: "6.7.2",
  composer_lock_hash: "src-hash",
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
  repositories: [{ type: "composer", url: "https://wpackagist.org" }],
  monorepo_sources: {},
});

const targetProbeJson = JSON.stringify({
  is_bedrock: true,
  composer_dir: "/home/prod.example.com/public_html",
  content_dir: "/home/prod.example.com/public_html/web/app",
  wp_version: "6.7.1",
  composer_lock_hash: "tgt-hash",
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
  ],
  themes: [],
  repositories: [{ type: "composer", url: "https://wpackagist.org" }],
  monorepo_sources: {},
});

describe("SyncUpdatesService (Worker)", () => {
  let svc: SyncUpdatesService;
  let syncDb: {
    resolveCredentials: jest.Mock;
    createSafetyBackup: jest.Mock;
  };

  beforeEach(async () => {
    syncDb = {
      resolveCredentials: jest.fn().mockResolvedValue({
        dbName: "prod_db",
        dbUser: "prod_u",
        dbPassword: "pw",
        dbHost: "localhost",
      }),
      createSafetyBackup: jest.fn().mockResolvedValue(undefined),
    };

    const module = await Test.createTestingModule({
      providers: [
        SyncUpdatesService,
        { provide: SyncDbService, useValue: syncDb },
        {
          provide: LayoutDetectorService,
          useValue: {
            detectWpLayout: jest.fn().mockResolvedValue({
              corePath: "/home/prod.example.com/public_html/web/wp",
              contentPath: "/home/prod.example.com/public_html/web/app",
              isBedrock: true,
            }),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn().mockReturnValue(
              require("path").resolve(__dirname, "../../../../scripts"),
            ),
          },
        },
      ],
    }).compile();

    svc = module.get(SyncUpdatesService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("executes selective Composer + custom extension updates and runs wp core update-db", async () => {
    jest.spyOn(siteHealth, "checkSiteHealth").mockResolvedValue({
      healthy: true,
      url: "https://prod.example.com/",
      status: 200,
      durationMs: 50,
    });

    const srcExec = makeExecutor((cmd) => {
      if (cmd.includes("bf_upd_cmp")) {
        return { code: 0, stdout: sourceProbeJson, stderr: "" };
      }
      if (cmd.includes("test -d")) {
        return { code: 0, stdout: "ok\n", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    const tgtCommands: string[] = [];
    const tgtExec = makeExecutor((cmd) => {
      tgtCommands.push(cmd);
      if (cmd.includes("bf_upd_cmp")) {
        return { code: 0, stdout: targetProbeJson, stderr: "" };
      }
      if (cmd.includes("apply-selective")) {
        return {
          code: 0,
          stdout: JSON.stringify({ success: true, mode: "selective" }),
          stderr: "",
        };
      }
      if (cmd.includes("--action=snapshot")) {
        return {
          code: 0,
          stdout: JSON.stringify({ success: true }),
          stderr: "",
        };
      }
      return { code: 0, stdout: "ok\n", stderr: "" };
    });

    const job = {
      id: "sync-upd-1",
      name: JOB_TYPES.SYNC_UPDATES,
      data: {
        sourceEnvironmentId: 1,
        targetEnvironmentId: 2,
        jobExecutionId: 90,
        mode: "selective",
        includeCore: true,
        pluginSlugs: ["woocommerce", "github-addon"],
        themeSlugs: ["twentytwentyfive"],
        skipSafetyBackup: false,
      },
    } as never;

    const sourceEnv = {
      id: BigInt(1),
      type: "staging",
      url: "https://staging.example.com",
      root_path: "/home/staging.example.com/public_html",
      server: { name: "staging", ip_address: "10.0.0.1" },
    } as never;

    const targetEnv = {
      id: BigInt(2),
      type: "production",
      url: "https://prod.example.com",
      root_path: "/home/prod.example.com/public_html",
      google_drive_folder_id: "gdrive-1",
      server: { name: "prod", ip_address: "10.0.0.2" },
    } as never;

    const result = await svc.executeUpdatesSync(
      job,
      sourceEnv,
      targetEnv,
      srcExec as never,
      tgtExec as never,
      makeTracker(),
    );

    expect(syncDb.createSafetyBackup).toHaveBeenCalledTimes(1);
    expect(tgtCommands.some((c) => c.includes("--action=snapshot"))).toBe(true);
    expect(tgtCommands.some((c) => c.includes("--action=apply-selective"))).toBe(
      true,
    );
    expect(tgtCommands.some((c) => c.includes("core update-db"))).toBe(true);
    expect(tgtExec.pushFile).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.any(Buffer),
      }),
    );

    // Check pinned Staging versions were passed in manifest
    const manifestCall = tgtExec.pushFile.mock.calls.find(
      (call) =>
        typeof call[0]?.remotePath === "string" &&
        call[0].remotePath.includes("manifest"),
    );
    const manifest = JSON.parse(manifestCall![0].content.toString("utf8")) as {
      packages: Record<string, { constraint: string }>;
    };
    expect(manifest.packages["roots/wordpress"]?.constraint).toBe("6.7.2");
    expect(
      manifest.packages["wpackagist-plugin/woocommerce"]?.constraint,
    ).toBe("9.4.2");
    expect(
      manifest.packages["wpackagist-theme/twentytwentyfive"]?.constraint,
    ).toBe("1.1.0");

    expect(result).toMatchObject({
      mode: "selective",
      includeCore: true,
      rolledBack: false,
    });
  });

  it("propagates custom non-wpackagist repositories when syncing custom Composer packages", async () => {
    jest.spyOn(siteHealth, "checkSiteHealth").mockResolvedValue({
      healthy: true,
      url: "https://prod.example.com/",
      status: 200,
      durationMs: 25,
    });

    const vcsSourceJson = JSON.stringify({
      ...JSON.parse(sourceProbeJson),
      plugins: [
        ...JSON.parse(sourceProbeJson).plugins,
        {
          slug: "vcs-addon",
          name: "VCS Addon",
          package_name: "lamah/vcs-addon",
          management: "composer",
          version: "1.5.0",
          constraint: "1.5.0",
          locked_version: "1.5.0",
          locked_ref: null,
        },
      ],
      repositories: [
        { type: "composer", url: "https://wpackagist.org" },
        { type: "vcs", url: "https://github.com/lamah/private-repo-bundle.git" },
      ],
    });

    const srcExec = makeExecutor((cmd) =>
      cmd.includes("bf_upd_cmp")
        ? { code: 0, stdout: vcsSourceJson, stderr: "" }
        : { code: 0, stdout: "", stderr: "" },
    );
    const tgtExec = makeExecutor((cmd) =>
      cmd.includes("bf_upd_cmp")
        ? { code: 0, stdout: targetProbeJson, stderr: "" }
        : { code: 0, stdout: JSON.stringify({ success: true }), stderr: "" },
    );

    await svc.executeUpdatesSync(
      {
        id: "sync-vcs-1",
        name: JOB_TYPES.SYNC_UPDATES,
        data: {
          sourceEnvironmentId: 1,
          targetEnvironmentId: 2,
          jobExecutionId: 99,
          mode: "selective",
          includeCore: false,
          pluginSlugs: ["vcs-addon"],
          themeSlugs: [],
        },
      } as never,
      {
        id: BigInt(1),
        type: "staging",
        url: "https://staging.example.com",
        root_path: "/home/staging.example.com/public_html",
        server: { name: "staging", ip_address: "10.0.0.1" },
      } as never,
      {
        id: BigInt(2),
        type: "production",
        url: "https://prod.example.com",
        root_path: "/home/prod.example.com/public_html",
        google_drive_folder_id: "gdrive-1",
        server: { name: "prod", ip_address: "10.0.0.2" },
      } as never,
      srcExec as never,
      tgtExec as never,
      makeTracker(),
    );

    const manifestCall = tgtExec.pushFile.mock.calls.find(
      (c) => typeof c[0]?.remotePath === "string" && c[0].remotePath.includes("manifest"),
    );
    const manifest = JSON.parse(manifestCall![0].content.toString("utf8")) as {
      repositories?: Array<{ url?: string }>;
    };
    expect(manifest.repositories).toEqual([
      { type: "vcs", url: "https://github.com/lamah/private-repo-bundle.git" },
    ]);
  });

  it("rolls back Composer and custom folders automatically if post-sync health check fails", async () => {
    jest
      .spyOn(siteHealth, "checkSiteHealth")
      .mockResolvedValueOnce({
        healthy: true,
        url: "https://prod.example.com/",
        status: 200,
        durationMs: 40,
      })
      .mockResolvedValueOnce({
        healthy: false,
        url: "https://prod.example.com/",
        status: 500,
        durationMs: 40,
        reason: "HTTP 500",
      });

    const srcExec = makeExecutor((cmd) => {
      if (cmd.includes("bf_upd_cmp")) {
        return { code: 0, stdout: sourceProbeJson, stderr: "" };
      }
      if (cmd.includes("test -d")) {
        return { code: 0, stdout: "ok\n", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    const tgtCommands: string[] = [];
    const tgtExec = makeExecutor((cmd) => {
      tgtCommands.push(cmd);
      if (cmd.includes("bf_upd_cmp")) {
        return { code: 0, stdout: targetProbeJson, stderr: "" };
      }
      return {
        code: 0,
        stdout: JSON.stringify({ success: true }),
        stderr: "",
      };
    });

    const job = {
      id: "sync-upd-2",
      name: JOB_TYPES.SYNC_UPDATES,
      data: {
        sourceEnvironmentId: 1,
        targetEnvironmentId: 2,
        jobExecutionId: 91,
        mode: "lockfile",
        includeCore: true,
        pluginSlugs: [],
        themeSlugs: [],
        skipSafetyBackup: true,
      },
    } as never;

    const sourceEnv = {
      id: BigInt(1),
      type: "staging",
      url: "https://staging.example.com",
      root_path: "/home/staging.example.com/public_html",
      server: { name: "staging", ip_address: "10.0.0.1" },
    } as never;

    const targetEnv = {
      id: BigInt(2),
      type: "production",
      url: "https://prod.example.com",
      root_path: "/home/prod.example.com/public_html",
      google_drive_folder_id: "gdrive-1",
      server: { name: "prod", ip_address: "10.0.0.2" },
    } as never;

    await expect(
      svc.executeUpdatesSync(
        job,
        sourceEnv,
        targetEnv,
        srcExec as never,
        tgtExec as never,
        makeTracker(),
      ),
    ).rejects.toThrow(/rolled back/i);

    expect(tgtCommands.some((c) => c.includes("--action=apply-lockfile"))).toBe(
      true,
    );
    expect(tgtCommands.some((c) => c.includes("--action=restore"))).toBe(true);
  });

  it("falls back to SSH loopback probe when target URL is unreachable externally and rolls back on 200 -> 500", async () => {
    jest.spyOn(siteHealth, "checkSiteHealth").mockResolvedValue({
      healthy: false,
      url: "https://private.ddev.site/",
      status: null,
      durationMs: 15,
      reason: "Request failed: fetch failed",
      failureKind: "network",
    });

    const srcExec = makeExecutor((cmd) => {
      if (cmd.includes("bf_upd_cmp")) {
        return { code: 0, stdout: sourceProbeJson, stderr: "" };
      }
      if (cmd.includes("test -d")) {
        return { code: 0, stdout: "ok\n", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    const tgtCommands: string[] = [];
    let appliedLockfile = false;
    const tgtExec = makeExecutor((cmd) => {
      tgtCommands.push(cmd);
      if (cmd.includes("bf_upd_cmp")) {
        return { code: 0, stdout: targetProbeJson, stderr: "" };
      }
      if (cmd.includes("--action=apply-lockfile")) {
        appliedLockfile = true;
        return {
          code: 0,
          stdout: JSON.stringify({ success: true }),
          stderr: "",
        };
      }
      if (cmd.includes("HTTP_STATUS=")) {
        return {
          code: 0,
          stdout: appliedLockfile
            ? "AUTOLOAD_OK\nHTTP_STATUS=500\n"
            : "AUTOLOAD_OK\nHTTP_STATUS=200\n",
          stderr: "",
        };
      }
      return {
        code: 0,
        stdout: JSON.stringify({ success: true }),
        stderr: "",
      };
    });

    await expect(
      svc.executeUpdatesSync(
        {
          id: "sync-upd-ssh-1",
          name: JOB_TYPES.SYNC_UPDATES,
          data: {
            sourceEnvironmentId: 1,
            targetEnvironmentId: 2,
            jobExecutionId: 92,
            mode: "lockfile",
            includeCore: true,
            pluginSlugs: [],
            themeSlugs: [],
            skipSafetyBackup: true,
          },
        } as never,
        {
          id: BigInt(1),
          type: "staging",
          url: "https://staging.example.com",
          root_path: "/home/staging.example.com/public_html",
          server: { name: "staging", ip_address: "10.0.0.1" },
        } as never,
        {
          id: BigInt(2),
          type: "production",
          url: "https://private.ddev.site",
          root_path: "/home/prod.example.com/public_html",
          google_drive_folder_id: "gdrive-1",
          server: { name: "prod", ip_address: "10.0.0.2" },
        } as never,
        srcExec as never,
        tgtExec as never,
        makeTracker(),
      ),
    ).rejects.toThrow(/rolled back/i);

    expect(tgtCommands.some((c) => c.includes("--action=restore"))).toBe(true);
  });

  it("rolls back even when baseline was HTTP 500 if post-update breaks PHP autoloader", async () => {
    jest.spyOn(siteHealth, "checkSiteHealth").mockResolvedValue({
      healthy: false,
      url: "https://prod.example.com/",
      status: 500,
      durationMs: 25,
      reason: "HTTP 500",
      failureKind: "http_5xx",
    });

    const srcExec = makeExecutor((cmd) => {
      if (cmd.includes("bf_upd_cmp")) {
        return { code: 0, stdout: sourceProbeJson, stderr: "" };
      }
      if (cmd.includes("test -d")) {
        return { code: 0, stdout: "ok\n", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    const tgtCommands: string[] = [];
    let appliedLockfile = false;
    const tgtExec = makeExecutor((cmd) => {
      tgtCommands.push(cmd);
      if (cmd.includes("bf_upd_cmp")) {
        return { code: 0, stdout: targetProbeJson, stderr: "" };
      }
      if (cmd.includes("--action=apply-lockfile")) {
        appliedLockfile = true;
        return {
          code: 0,
          stdout: JSON.stringify({ success: true }),
          stderr: "",
        };
      }
      if (cmd.includes("AUTOLOAD_FATAL")) {
        return {
          code: 0,
          stdout: appliedLockfile
            ? "AUTOLOAD_FATAL:Class 'Missing\\Plugin' not found\nHTTP_STATUS=500\n"
            : "AUTOLOAD_OK\nHTTP_STATUS=500\n",
          stderr: "",
        };
      }
      return {
        code: 0,
        stdout: JSON.stringify({ success: true }),
        stderr: "",
      };
    });

    await expect(
      svc.executeUpdatesSync(
        {
          id: "sync-upd-500-autoload",
          name: JOB_TYPES.SYNC_UPDATES,
          data: {
            sourceEnvironmentId: 1,
            targetEnvironmentId: 2,
            jobExecutionId: 93,
            mode: "lockfile",
            includeCore: true,
            pluginSlugs: [],
            themeSlugs: [],
            skipSafetyBackup: true,
          },
        } as never,
        {
          id: BigInt(1),
          type: "staging",
          url: "https://staging.example.com",
          root_path: "/home/staging.example.com/public_html",
          server: { name: "staging", ip_address: "10.0.0.1" },
        } as never,
        {
          id: BigInt(2),
          type: "production",
          url: "https://prod.example.com",
          root_path: "/home/prod.example.com/public_html",
          google_drive_folder_id: "gdrive-1",
          server: { name: "prod", ip_address: "10.0.0.2" },
        } as never,
        srcExec as never,
        tgtExec as never,
        makeTracker(),
      ),
    ).rejects.toThrow(/rolled back/i);

    expect(tgtCommands.some((c) => c.includes("--action=restore"))).toBe(true);
  });

  it("completes without false rollback when HTTP is unreachable everywhere but autoloader bootstrap succeeds", async () => {
    jest.spyOn(siteHealth, "checkSiteHealth").mockResolvedValue({
      healthy: false,
      url: "https://private.ddev.site/",
      status: null,
      durationMs: 12,
      reason: "Request failed: fetch failed",
      failureKind: "network",
    });

    const srcExec = makeExecutor((cmd) => {
      if (cmd.includes("bf_upd_cmp")) {
        return { code: 0, stdout: sourceProbeJson, stderr: "" };
      }
      if (cmd.includes("test -d")) {
        return { code: 0, stdout: "ok\n", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    const tgtExec = makeExecutor((cmd) => {
      if (cmd.includes("bf_upd_cmp")) {
        return { code: 0, stdout: targetProbeJson, stderr: "" };
      }
      if (cmd.includes("HTTP_STATUS=")) {
        return {
          code: 0,
          stdout: "AUTOLOAD_OK\nHTTP_STATUS=000\n",
          stderr: "",
        };
      }
      return {
        code: 0,
        stdout: JSON.stringify({ success: true }),
        stderr: "",
      };
    });

    const result = await svc.executeUpdatesSync(
      {
        id: "sync-upd-wp-boot-ok",
        name: JOB_TYPES.SYNC_UPDATES,
        data: {
          sourceEnvironmentId: 1,
          targetEnvironmentId: 2,
          jobExecutionId: 94,
          mode: "lockfile",
          includeCore: true,
          pluginSlugs: [],
          themeSlugs: [],
          skipSafetyBackup: true,
        },
      } as never,
      {
        id: BigInt(1),
        type: "staging",
        url: "https://staging.example.com",
        root_path: "/home/staging.example.com/public_html",
        server: { name: "staging", ip_address: "10.0.0.1" },
      } as never,
      {
        id: BigInt(2),
        type: "production",
        url: "https://private.ddev.site",
        root_path: "/home/prod.example.com/public_html",
        google_drive_folder_id: "gdrive-1",
        server: { name: "prod", ip_address: "10.0.0.2" },
      } as never,
      srcExec as never,
      tgtExec as never,
      makeTracker(),
    );

    expect(result.rolledBack).toBe(false);
  });

  it("passes --skip-install=1 during rollback when apply-selective fails before mutating vendor/web (mutated=false)", async () => {
    jest.spyOn(siteHealth, "checkSiteHealth").mockResolvedValue({
      healthy: true,
      url: "https://prod.example.com/",
      status: 200,
      durationMs: 30,
    });

    const srcExec = makeExecutor((cmd) => {
      if (cmd.includes("bf_upd_cmp")) {
        return { code: 0, stdout: sourceProbeJson, stderr: "" };
      }
      return { code: 0, stdout: "ok\n", stderr: "" };
    });

    const tgtCommands: string[] = [];
    const tgtExec = makeExecutor((cmd) => {
      tgtCommands.push(cmd);
      if (cmd.includes("bf_upd_cmp")) {
        return { code: 0, stdout: targetProbeJson, stderr: "" };
      }
      if (cmd.includes("--action=apply-selective")) {
        return {
          code: 1,
          stdout: JSON.stringify({
            success: false,
            code: "COMPOSER_REPO_UNREACHABLE",
            host: "packeton.lamah.ly",
            mutated: false,
            error: "Composer failed (exit 100): Could not resolve host: packeton.lamah.ly",
          }),
          stderr: "ERROR: Composer failed (exit 100): Could not resolve host: packeton.lamah.ly",
        };
      }
      return { code: 0, stdout: JSON.stringify({ success: true }), stderr: "" };
    });

    await expect(
      svc.executeUpdatesSync(
        {
          id: "sync-upd-noop-rb",
          name: JOB_TYPES.SYNC_UPDATES,
          data: {
            sourceEnvironmentId: 1,
            targetEnvironmentId: 2,
            jobExecutionId: 95,
            mode: "selective",
            includeCore: true,
            pluginSlugs: ["woocommerce"],
            themeSlugs: [],
            skipSafetyBackup: true,
          },
        } as never,
        {
          id: BigInt(1),
          type: "staging",
          url: "https://staging.example.com",
          root_path: "/home/staging.example.com/public_html",
          server: { name: "staging", ip_address: "10.0.0.1" },
        } as never,
        {
          id: BigInt(2),
          type: "production",
          url: "https://prod.example.com",
          root_path: "/home/prod.example.com/public_html",
          google_drive_folder_id: "gdrive-1",
          server: { name: "prod", ip_address: "10.0.0.2" },
        } as never,
        srcExec as never,
        tgtExec as never,
        makeTracker(),
      ),
    ).rejects.toThrow(/rolled back/i);

    const restoreCmd = tgtCommands.find((c) => c.includes("--action=restore"));
    expect(restoreCmd).toBeDefined();
    expect(restoreCmd).toContain("--skip-install=1");
  });
});
