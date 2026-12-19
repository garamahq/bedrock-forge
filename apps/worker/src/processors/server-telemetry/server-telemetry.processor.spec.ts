import {
  buildServerTelemetryProbeCommand,
  JOB_TYPES,
  normalizeCyberPanelVersionString,
  parseRaidMdstat,
  parseServerTelemetryOutput,
  quoteMysqlCnfValue,
  buildMysqlClientCnfLines,
} from "@bedrock-forge/shared";
import { ServerTelemetryProcessor } from "./server-telemetry.processor";

jest.mock("@bedrock-forge/remote-executor", () => ({
  createRemoteExecutor: jest.fn(),
}));

import { createRemoteExecutor } from "@bedrock-forge/remote-executor";

describe("Phase 1 & 2: Shared MySQL .cnf quoting & Server Telemetry Parser", () => {
  it("quotes MariaDB/MySQL .my.cnf passwords containing #, ;, spaces, quotes, and backslashes", () => {
    expect(quoteMysqlCnfValue('s3cr3t#pass;word"with\\slash')).toBe(
      '"s3cr3t#pass;word\\"with\\\\slash"',
    );
    const lines = buildMysqlClientCnfLines({
      dbUser: "elegant_usr",
      dbPassword: "My#Complex;Pass\"123",
      dbHost: "127.0.0.1:3306",
      dbName: "elegant_db",
    });
    expect(lines).toContain('password="My#Complex;Pass\\"123"');
    expect(lines).toContain("port=3306");
  });

  it("normalizes CyberPanel version formats cleanly", () => {
    expect(normalizeCyberPanelVersionString("3.0\n22\n")).toBe("3.0.22");
    expect(normalizeCyberPanelVersionString('"3.0.22"')).toBe("3.0.22");
    expect(normalizeCyberPanelVersionString('{"version":"2.3.8"}')).toBe("2.3.8");
  });

  it("detects degraded and healthy RAID1 arrays from /proc/mdstat", () => {
    const degradedMdstat = [
      "Personalities : [raid1]",
      "md2 : active raid1 nvme1n1p3[1]",
      "      485432192 blocks super 1.2 [2/1] [U_]",
      "md1 : active raid1 nvme1n1p2[1]",
      "      1047552 blocks super 1.2 [2/1] [U_]",
    ].join("\n");
    const parsed = parseRaidMdstat(degradedMdstat);
    expect(parsed.status).toBe("degraded");
    expect(parsed.detail).toContain("md2 [2/1] [U_]");

    const healthyMdstat = [
      "Personalities : [raid1]",
      "md0 : active raid1 nvme0n1p1[0] nvme1n1p1[1]",
      "      33521664 blocks super 1.2 [2/2] [UU]",
    ].join("\n");
    expect(parseRaidMdstat(healthyMdstat)).toEqual({
      status: "healthy",
      detail: "md0 [2/2] [UU]",
    });
  });

  it("parses full SSH telemetry output even when preceded by an interactive MOTD banner", () => {
    const nowMs = Date.UTC(2026, 11, 18, 10, 0, 0);
    const sample = [
      "Welcome to CyberPanel Ubuntu Server!",
      "===CPU===",
      "%Cpu(s): 12.4 us,  3.1 sy,  0.0 ni, 84.5 id,  0.0 wa",
      "===CORES===",
      "12",
      "===MEM===",
      "               total        used        free      shared  buff/cache   available",
      "Mem:           64120       24500       12000         410       27620       38500",
      "Swap:           8192         256        7936",
      "===DISK===",
      "450560 172032 255000 41%",
      "===UPTIME===",
      "3600.45 41000.10",
      "===LOAD===",
      "1.15 0.92 0.78 2/540 12345",
      "===OS===",
      'PRETTY_NAME="Ubuntu 22.04.5 LTS"',
      "===KERNEL===",
      "5.15.0-208-generic",
      "===REBOOT_REQ===",
      "no",
      "===PANEL===",
      "3.0\n22",
      "===OLS===",
      "2.5.7",
      "===RAID===",
      "Personalities : [raid1]\nmd2 : active raid1 nvme1n1p3[1]\n      485432192 blocks super 1.2 [2/1] [U_]",
      "===FAILED_UNITS===",
      "",
      "===UPDATES===",
      "APT_COUNTS:4:1",
      "===SMART===",
      "passed",
      "===END===",
    ].join("\n");

    const telemetry = parseServerTelemetryOutput(sample, nowMs);
    expect(telemetry.cpu_cores).toBe(12);
    expect(telemetry.cpu_usage).toBe(15.5);
    expect(telemetry.memory_total_mb).toBe(64120);
    expect(telemetry.memory_used_mb).toBe(24500);
    expect(telemetry.swap_total_mb).toBe(8192);
    expect(telemetry.swap_used_mb).toBe(256);
    expect(telemetry.disk_total_gb).toBe(440);
    expect(telemetry.disk_used_gb).toBe(168);
    expect(telemetry.uptime_seconds).toBe(3600);
    expect(telemetry.last_reboot_at?.toISOString()).toBe("2026-12-18T09:00:00.000Z");
    expect(telemetry.os_name).toBe("Ubuntu 22.04.5 LTS");
    expect(telemetry.kernel_version).toBe("5.15.0-208-generic");
    expect(telemetry.cyberpanel_version).toBe("3.0.22");
    expect(telemetry.ols_version).toBe("2.5.7");
    expect(telemetry.raid_status).toBe("degraded");
    expect(telemetry.pending_updates).toBe(4);
    expect(telemetry.pending_security_updates).toBe(1);
    expect(telemetry.smart_status).toBe("passed");
    expect(telemetry.failed_services_count).toBe(0);
    expect(telemetry.alerts.some((a) => a.type === "raid" && a.level === "critical")).toBe(true);
  });
});

describe("ServerTelemetryProcessor", () => {
  it("detects unexpected reboot, RAID degradation, and completed maintenance windows", async () => {
    const executeMock = jest.fn().mockResolvedValue({
      code: 0,
      stdout: [
        "===CPU===",
        "%Cpu(s): 10.0 us, 2.0 sy, 0.0 ni, 88.0 id",
        "===CORES===",
        "8",
        "===MEM===",
        "Mem: 32000 12000 20000",
        "Swap: 4096 0 4096",
        "===DISK===",
        "204800 51200 153600 25%",
        "===UPTIME===",
        "120.00 900.00",
        "===LOAD===",
        "0.40 0.30 0.25",
        "===OS===",
        'PRETTY_NAME="Ubuntu 24.04.1 LTS"',
        "===KERNEL===",
        "6.8.0-51-generic",
        "===REBOOT_REQ===",
        "no",
        "===PANEL===",
        "3.0.22",
        "===OLS===",
        "2.5.7",
        "===RAID===",
        "Personalities : [raid1]\nmd0 : active raid1 nvme1n1p1[1]\n      1048576 blocks [2/1] [U_]",
        "===FAILED_UNITS===",
        "",
        "===UPDATES===",
        "APT_COUNTS:0:0",
        "===SMART===",
        "passed",
        "===END===",
      ].join("\n"),
      stderr: "",
    });
    (createRemoteExecutor as jest.Mock).mockReturnValue({ execute: executeMock });

    const prismaMock = {
      server: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: BigInt(4),
            name: "Lamah Clients",
            ip_address: "78.46.41.81",
            ssh_port: 22,
            ssh_user: "root",
            ssh_private_key_encrypted: null,
            host_key_fingerprint: null,
            os_name: "Ubuntu 24.04.1 LTS",
            uptime_seconds: 86_400, // Was up 1 day, now 120s -> rebooted!
            raid_status: "healthy",
            smart_status: "passed",
            pending_updates: 0,
            pending_security_updates: 0,
            reboot_required: false,
          },
        ]),
        update: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn(),
      },
      serverMetric: {
        create: jest.fn().mockResolvedValue({}),
      },
      maintenanceWindow: {
        count: jest.fn().mockResolvedValue(0), // No maintenance window -> unexpected reboot
        findMany: jest.fn().mockResolvedValue([
          {
            id: BigInt(11),
            resource_type: "server",
            resource_id: BigInt(4),
            reason: "CyberPanel v3.0.22 upgrade",
            server: {
              id: BigInt(4),
              name: "Lamah Clients",
              ip_address: "78.46.41.81",
              status: "online",
              kernel_version: "6.8.0-51-generic",
              cyberpanel_version: "3.0.22",
              failed_services_count: 0,
            },
            environment: null,
          },
        ]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };

    const sshKeyMock = {
      getSshConfig: jest.fn().mockResolvedValue({
        host: "78.46.41.81",
        port: 22,
        username: "root",
        privateKey: "test",
      }),
    };
    const serversQueueMock = { add: jest.fn().mockResolvedValue({}) };
    const notifQueueMock = { add: jest.fn().mockResolvedValue({}) };

    const processor = new ServerTelemetryProcessor(
      prismaMock as never,
      sshKeyMock as never,
      serversQueueMock as never,
      notifQueueMock as never,
    );

    const res = await processor.process({
      name: JOB_TYPES.SERVER_TELEMETRY_POLL,
      data: { includeSlowChecks: true },
    } as never);

    expect(res.polled).toBe(1);
    expect(prismaMock.server.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: BigInt(4) },
        data: expect.objectContaining({
          status: "online",
          raid_status: "degraded",
          uptime_seconds: 120,
        }),
      }),
    );

    const dispatchedEvents = notifQueueMock.add.mock.calls.map(
      (call: unknown[]) => (call[1] as { eventType: string }).eventType,
    );
    expect(dispatchedEvents).toContain("server.rebooted");
    expect(dispatchedEvents).toContain("server.hardware_degraded");
    expect(dispatchedEvents).toContain("maintenance.completed");
  });

  it("guards SMART disk check against permission-denied errors and zero Critical Warning", () => {
    const cmd = buildServerTelemetryProbeCommand({ includeSlowChecks: true });
    expect(cmd).toContain("Permission denied|Operation not permitted");
    expect(cmd).toContain("sudo -n smartctl -H");
    expect(cmd).toContain("Critical Warning:[[:space:]]*0x0*[1-9a-fA-F]");
    expect(cmd).not.toContain("grep -qiE 'FAILED|CRITICAL'");
  });
});
