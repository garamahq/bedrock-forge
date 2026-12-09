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
});
