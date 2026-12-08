import { BadRequestException } from "@nestjs/common";
import { PreflightService } from "./preflight.service";
import { SyncRepository } from "./sync.repository";
import { ServersService } from "../servers/servers.service";
import { MaintenanceWindowsService } from "../maintenance-windows/maintenance-windows.service";

class TestPreflightService extends PreflightService {
  probes = new Map<
    number,
    {
      reachable: boolean;
      error?: string;
      dirExists: boolean;
      dirWritable: boolean;
      freeBytes: number;
      usedBytes: number;
      phpVersion: string;
      wpVersion: string;
      gitDirtyCount: number | null;
    }
  >();
  httpHealthy = true;

  protected async probeEnvironment(serverId: number) {
    return (
      this.probes.get(serverId) ?? {
        reachable: true,
        dirExists: true,
        dirWritable: true,
        freeBytes: 20 * 1024 * 1024 * 1024,
        usedBytes: 512 * 1024 * 1024,
        phpVersion: "8.2.15",
        wpVersion: "6.7.1",
        gitDirtyCount: 0,
      }
    );
  }

  protected async probeHttpHealth() {
    return this.httpHealthy
      ? { healthy: true, summary: "HTTP 200 in 45ms." }
      : {
          healthy: false,
          summary: "HTTP 500",
          detail: "Server error",
        };
  }
}

function makeEnv(id: number, type: string, serverId: number, gdrive: string | null = "folder-1") {
  return {
    id: BigInt(id),
    type,
    url: `https://${type}.example.com`,
    root_path: `/home/${type}/public_html`,
    google_drive_folder_id: gdrive,
    protected_tables: [],
    protected_post_types: [],
    sql_protection_queries: [],
    server: {
      id: BigInt(serverId),
      name: `srv-${serverId}`,
      ip_address: `10.0.0.${serverId}`,
      ssh_port: 22,
      ssh_user: "root",
    },
    project: { id: BigInt(1), name: "Site", status: "active" },
  };
}

describe("PreflightService", () => {
  function setup(overrides: {
    hasActive?: boolean;
    lockHeld?: boolean;
    sourceGdrive?: string | null;
    targetGdrive?: string | null;
  } = {}) {
    const repo = {
      findEnvironmentById: jest.fn((id: number) =>
        Promise.resolve(
          id === 1
            ? makeEnv(1, "staging", 11, overrides.sourceGdrive ?? "g1")
            : makeEnv(2, "production", 22, overrides.targetGdrive !== undefined ? overrides.targetGdrive : "g2"),
        ),
      ),
      hasActiveJob: jest.fn().mockResolvedValue(overrides.hasActive ?? false),
      findLatestCompletedBackup: jest.fn().mockResolvedValue({
        id: BigInt(9),
        type: "full",
        size_bytes: BigInt(1000),
        completed_at: new Date(Date.now() - 2 * 3_600_000),
      }),
    };
    const maintenance = {
      isEnvironmentUnderMaintenance: jest.fn().mockResolvedValue(false),
    };
    const queue = {
      client: Promise.resolve({
        get: jest.fn().mockResolvedValue(overrides.lockHeld ? "tok" : null),
      }),
    };

    const svc = new TestPreflightService(
      repo as unknown as SyncRepository,
      {} as unknown as ServersService,
      maintenance as unknown as MaintenanceWindowsService,
      queue as never,
    );
    return { svc, repo };
  }

  it("rejects identical source and target environments", async () => {
    const { svc } = setup();
    await expect(
      svc.runPreflight({
        operation: "sync:push",
        sourceEnvironmentId: 1,
        targetEnvironmentId: 1,
        scope: "database",
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it("returns warn overall when pushing to production with all technical checks green", async () => {
    const { svc } = setup();
    const report = await svc.runPreflight({
      operation: "sync:push",
      sourceEnvironmentId: 1,
      targetEnvironmentId: 2,
      scope: "both",
    });

    expect(report.overall).toBe("warn");
    expect(report.checks.find((c) => c.id === "concurrency")?.status).toBe("pass");
    expect(report.checks.find((c) => c.id === "backup")?.status).toBe("pass");
    expect(report.checks.find((c) => c.id === "impact")?.status).toBe("warn");
  });

  it("blocks when Redis environment lock is held or active job exists", async () => {
    const { svc } = setup({ lockHeld: true });
    const report = await svc.runPreflight({
      operation: "sync:push",
      sourceEnvironmentId: 1,
      targetEnvironmentId: 2,
      scope: "files",
    });

    expect(report.overall).toBe("block");
    expect(report.checks.find((c) => c.id === "concurrency")?.status).toBe("block");
  });

  it("blocks database push when target lacks Google Drive and skipSafetyBackup is false", async () => {
    const { svc } = setup({ targetGdrive: null });
    const report = await svc.runPreflight({
      operation: "sync:push",
      sourceEnvironmentId: 1,
      targetEnvironmentId: 2,
      scope: "database",
    });

    expect(report.overall).toBe("block");
    expect(report.checks.find((c) => c.id === "backup")?.status).toBe("block");
  });

  it("blocks when target disk space is insufficient for source size", async () => {
    const { svc } = setup();
    svc.probes.set(11, {
      reachable: true,
      dirExists: true,
      dirWritable: true,
      freeBytes: 10 * 1024 * 1024 * 1024,
      usedBytes: 4 * 1024 * 1024 * 1024, // 4 GB source -> needs 6 GB
      phpVersion: "8.2.0",
      wpVersion: "6.7.1",
      gitDirtyCount: 0,
    });
    svc.probes.set(22, {
      reachable: true,
      dirExists: true,
      dirWritable: true,
      freeBytes: 2 * 1024 * 1024 * 1024, // only 2 GB free
      usedBytes: 1 * 1024 * 1024 * 1024,
      phpVersion: "8.2.0",
      wpVersion: "6.7.1",
      gitDirtyCount: 0,
    });

    const report = await svc.runPreflight({
      operation: "sync:push",
      sourceEnvironmentId: 1,
      targetEnvironmentId: 2,
      scope: "both",
    });

    expect(report.overall).toBe("block");
    expect(report.checks.find((c) => c.id === "disk")?.status).toBe("block");
  });

  it("warns on PHP minor version mismatch between source and target", async () => {
    const { svc } = setup();
    svc.probes.set(11, {
      reachable: true,
      dirExists: true,
      dirWritable: true,
      freeBytes: 20 * 1024 * 1024 * 1024,
      usedBytes: 200 * 1024 * 1024,
      phpVersion: "8.3.4",
      wpVersion: "6.7.1",
      gitDirtyCount: 0,
    });
    svc.probes.set(22, {
      reachable: true,
      dirExists: true,
      dirWritable: true,
      freeBytes: 20 * 1024 * 1024 * 1024,
      usedBytes: 200 * 1024 * 1024,
      phpVersion: "8.1.29",
      wpVersion: "6.7.1",
      gitDirtyCount: 2,
    });

    const report = await svc.runPreflight({
      operation: "sync:push",
      sourceEnvironmentId: 1,
      targetEnvironmentId: 2,
      scope: "files",
    });

    expect(report.checks.find((c) => c.id === "compatibility")?.status).toBe("warn");
    expect(report.checks.find((c) => c.id === "git-tree")?.status).toBe("warn");
  });

  it("supports sync:updates preflight checks cleanly and preserves plugin-only updates without Drive", async () => {
    const { svc, repo } = setup();
    repo.findEnvironmentById
      .mockResolvedValueOnce(makeEnv(2, "staging", 22, null))
      .mockResolvedValueOnce(makeEnv(1, "development", 11));

    svc.probes.set(11, {
      reachable: true,
      dirExists: true,
      dirWritable: true,
      freeBytes: 20 * 1024 * 1024 * 1024,
      usedBytes: 200 * 1024 * 1024,
      phpVersion: "8.2.0",
      wpVersion: "6.7.1",
      gitDirtyCount: 0,
      hasComposer: true,
      hasComposerJson: true,
    } as never);
    svc.probes.set(22, {
      reachable: true,
      dirExists: true,
      dirWritable: true,
      freeBytes: 20 * 1024 * 1024 * 1024,
      usedBytes: 200 * 1024 * 1024,
      phpVersion: "8.2.0",
      wpVersion: "6.7.1",
      gitDirtyCount: 0,
      hasComposer: true,
      hasComposerJson: true,
    } as never);

    const report = await svc.runPreflight({
      operation: "sync:updates" as never,
      sourceEnvironmentId: 1,
      targetEnvironmentId: 2,
      updatesMode: "selective",
      includeCore: false,
    } as never);

    expect(report.overall).toBe("pass");
    expect(report.checks.find((c) => c.id === "backup")?.status).toBe("pass");
    expect(report.checks.find((c) => c.id === "composer")?.status).toBe("pass");
  });

  it("surfaces warnings on sync:updates preflight for unreachable Composer repositories and disk drifts", async () => {
    const { svc, repo } = setup();
    repo.findEnvironmentById
      .mockResolvedValueOnce(makeEnv(2, "staging", 22, null))
      .mockResolvedValueOnce(makeEnv(1, "development", 11));

    svc.probes.set(11, {
      reachable: true,
      dirExists: true,
      dirWritable: true,
      freeBytes: 20 * 1024 * 1024 * 1024,
      usedBytes: 200 * 1024 * 1024,
      phpVersion: "8.2.0",
      wpVersion: "6.9",
      gitDirtyCount: 0,
      hasComposer: true,
      hasComposerJson: true,
      unreachableRepos: ["packeton.lamah.ly"],
      diskDrifts: [],
    } as never);
    svc.probes.set(22, {
      reachable: true,
      dirExists: true,
      dirWritable: true,
      freeBytes: 20 * 1024 * 1024 * 1024,
      usedBytes: 200 * 1024 * 1024,
      phpVersion: "8.2.0",
      wpVersion: "6.7.1",
      gitDirtyCount: 0,
      hasComposer: true,
      hasComposerJson: true,
      unreachableRepos: ["packeton.lamah.ly"],
      diskDrifts: ["roots/wordpress:6.7.1!=6.9"],
    } as never);

    const report = await svc.runPreflight({
      operation: "sync:updates" as never,
      sourceEnvironmentId: 1,
      targetEnvironmentId: 2,
      updatesMode: "selective",
      includeCore: false,
    } as never);

    expect(report.overall).toBe("warn");
    const repoCheck = report.checks.find((c) => c.id === "composer-repos");
    expect(repoCheck?.status).toBe("warn");
    expect(repoCheck?.summary).toContain("packeton.lamah.ly");
    const driftCheck = report.checks.find((c) => c.id === "disk-drift");
    expect(driftCheck?.status).toBe("warn");
    expect(driftCheck?.summary).toContain("roots/wordpress:6.7.1!=6.9");
  });
});
