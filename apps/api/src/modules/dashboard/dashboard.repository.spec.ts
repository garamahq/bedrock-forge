import { DashboardRepository } from "./dashboard.repository";
import { PrismaService } from "../../prisma/prisma.service";

describe("DashboardRepository", () => {
  it("flags HTTP 200 monitors with last_is_up=false in attention items and includes last_error", async () => {
    const monitorFindMany = jest.fn().mockResolvedValue([
      {
        id: BigInt(10),
        last_status: 200,
        last_is_up: false,
        last_error: 'Fatal error marker found: "<b>Fatal error</b>:"',
        environment: {
          id: BigInt(5),
          type: "staging",
          url: "https://misaha.staging.ly",
          project: { id: BigInt(2), name: "Misaha" },
        },
      },
      {
        id: BigInt(11),
        last_status: 200,
        last_is_up: true,
        last_error: null,
        environment: {
          id: BigInt(6),
          type: "production",
          url: "https://misaha.ly",
          project: { id: BigInt(2), name: "Misaha" },
        },
      },
      {
        id: BigInt(12),
        last_status: 500,
        last_is_up: null,
        last_error: null,
        environment: {
          id: BigInt(7),
          type: "production",
          url: "https://down.example.test",
          project: { id: BigInt(3), name: "DownSite" },
        },
      },
    ]);

    const prisma = {
      jobExecution: { findMany: jest.fn().mockResolvedValue([]) },
      monitor: { findMany: monitorFindMany },
      domain: { findMany: jest.fn().mockResolvedValue([]) },
      environment: { findMany: jest.fn().mockResolvedValue([]) },
    };

    const repo = new DashboardRepository(prisma as unknown as PrismaService);
    const items = await repo.getAttentionItems();

    expect(monitorFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          last_status: true,
          last_is_up: true,
          last_error: true,
        }),
      }),
    );

    const monitorItems = items.filter((i) => i.type === "monitor_down");
    expect(monitorItems).toHaveLength(2);
    expect(monitorItems[0].actionPayload).toEqual({
      monitorId: 10,
      environmentId: 5,
    });
    expect(monitorItems[0].description).toBe(
      'https://misaha.staging.ly — Fatal error marker found: "<b>Fatal error</b>:"',
    );
    expect(monitorItems[1].description).toBe(
      "https://down.example.test — HTTP 500",
    );
  });

  it("includes a 7-day dailyTrend series in get24hSummary alongside 24h counters", async () => {
    const now = new Date();
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const prisma = {
      backup: {
        count: jest.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(1),
        findMany: jest.fn().mockResolvedValue([
          { status: "completed", created_at: now },
          { status: "completed", created_at: yesterday },
          { status: "failed", created_at: yesterday },
        ]),
      },
      monitorLog: {
        count: jest.fn().mockResolvedValue(1),
        findMany: jest
          .fn()
          .mockResolvedValueOnce([{ duration_seconds: 120 }])
          .mockResolvedValueOnce([{ occurred_at: now }]),
      },
      jobExecution: {
        count: jest.fn().mockResolvedValueOnce(3).mockResolvedValueOnce(4),
        findMany: jest.fn().mockResolvedValue([
          { queue_name: "sync", created_at: now },
          { queue_name: "plugin-updates", created_at: yesterday },
        ]),
      },
    };

    const repo = new DashboardRepository(prisma as unknown as PrismaService);
    const result = await repo.get24hSummary();

    expect(result.backupsSucceeded).toBe(2);
    expect(result.backupsFailed).toBe(1);
    expect(result.monitorDownEvents).toBe(1);
    expect(result.monitorDownMinutesTotal).toBe(2);
    expect(result.syncOperations).toBe(3);
    expect(result.pluginUpdates).toBe(4);
    expect(result.dailyTrend).toHaveLength(7);

    const todayKey = now.toISOString().slice(0, 10);
    const yesterdayKey = yesterday.toISOString().slice(0, 10);
    const todayPoint = result.dailyTrend.find((d) => d.date === todayKey);
    const yesterdayPoint = result.dailyTrend.find(
      (d) => d.date === yesterdayKey,
    );

    expect(todayPoint).toMatchObject({
      date: todayKey,
      backupsOk: 1,
      syncOps: 1,
      downEvents: 1,
    });
    expect(yesterdayPoint).toMatchObject({
      date: yesterdayKey,
      backupsOk: 1,
      backupsFailed: 1,
      pluginUpdates: 1,
    });
  });
});
