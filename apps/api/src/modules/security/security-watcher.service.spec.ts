import { UnauthorizedException } from "@nestjs/common";
import { SecurityWatcherService } from "./security-watcher.service";
import { SecurityRepository } from "./security.repository";

describe("SecurityWatcherService", () => {
  let service: SecurityWatcherService;
  let repoMock: Record<string, jest.Mock>;

  beforeEach(() => {
    repoMock = {
      listServers: jest.fn().mockResolvedValue([
        {
          id: BigInt(1),
          name: "Prod-Server-1",
          ip_address: "10.0.0.1",
          status: "online",
        },
      ]),
      listSecurityWatchers: jest.fn().mockResolvedValue([
        {
          server_id: BigInt(1),
          enabled: true,
          mode: "agent",
          status: "online",
          last_heartbeat: new Date(),
          last_event_at: null,
          collector_version: "1.0.0",
          watcher_errors: [],
        },
      ]),
      findServerById: jest.fn().mockResolvedValue({ id: BigInt(1) }),
      upsertSecurityWatcherHeartbeat: jest.fn().mockResolvedValue({
        server_id: BigInt(1),
        status: "online",
        last_heartbeat: new Date(),
      }),
    };

    service = new SecurityWatcherService(
      repoMock as unknown as SecurityRepository,
    );
  });

  it("returns persisted watcher overview across active servers", async () => {
    const list = await service.getWatcherOverview();
    expect(list.length).toBe(1);
    expect(list[0].name).toBe("Prod-Server-1");
    expect(list[0].watcher_mode).toBe("agent");
    expect(list[0].watcher_status).toBe("online");
  });

  it("marks stale agent heartbeats as offline", async () => {
    repoMock.listSecurityWatchers.mockResolvedValueOnce([
      {
        server_id: BigInt(1),
        enabled: true,
        mode: "agent",
        status: "online",
        last_heartbeat: new Date(Date.now() - 20 * 60 * 1_000),
        last_event_at: null,
        collector_version: null,
        watcher_errors: [],
      },
    ]);

    const list = await service.getWatcherOverview();
    expect(list[0].watcher_status).toBe("offline");
  });

  it("records heartbeat telemetry when valid watcher token is provided", async () => {
    const token = service.generateWatcherToken(1);
    const res = await service.recordHeartbeat(
      {
        server_id: 1,
        failed_logins_10m: 4,
        active_connections: 12,
      },
      token,
    );
    expect(res.received).toBe(true);
    expect(res.server_id).toBe(1);
    expect(repoMock.upsertSecurityWatcherHeartbeat).toHaveBeenCalledWith(
      BigInt(1),
      { hasSuspiciousActivity: true },
    );
  });

  it("rejects heartbeat with invalid watcher token when unauthenticated", async () => {
    await expect(
      service.recordHeartbeat(
        {
          server_id: 1,
          failed_logins_10m: 0,
          active_connections: 1,
        },
        "invalid-token",
      ),
    ).rejects.toThrow(UnauthorizedException);
  });

  it("generates lightweight shell installation script with X-Forge-Watcher-Token", () => {
    const script = service.getInstallScript(1, "https://api.forge.local");
    expect(script).toContain('SERVER_ID="1"');
    expect(script).toContain("X-Forge-Watcher-Token:");
    expect(script).toContain("/usr/local/bin/bedrock-security-watcher");
    expect(script).toContain(
      "systemctl enable --now bedrock-security-watcher.service",
    );
  });
});
