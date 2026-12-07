import pg from "pg";
import { PrismaService } from "./prisma.service";

const RealPgPool = pg.Pool;

describe("Worker PrismaService pg.Pool query serialization (#144)", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("wraps pg.Pool with sequential client query execution", async () => {
    let capturedPool: pg.Pool | undefined;
    jest.spyOn(pg, "Pool").mockImplementation(((opts?: pg.PoolConfig) => {
      const realPool = new RealPgPool(opts);
      capturedPool = realPool;
      return realPool;
    }) as never);

    const svc = new PrismaService();
    expect(svc).toBeDefined();
    expect(capturedPool).toBeDefined();
    expect(Object.hasOwn(capturedPool!, "connect")).toBe(true);
    await capturedPool!.end();
  });
});
