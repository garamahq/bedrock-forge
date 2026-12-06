import { EventEmitter } from "node:events";
import { wrapPgPoolSequentialClientQueries } from "@bedrock-forge/shared";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { PrismaService } from "./prisma.service";

const RealPgPool = pg.Pool;

describe("PrismaService pg.Pool client query serialization (#144)", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("serializes concurrent client.query() calls on the same leased PoolClient while allowing independent clients to run concurrently", async () => {
    let activeOnClientA = 0;
    let maxActiveOnClientA = 0;
    let activeOnClientB = 0;
    let overlapBetweenClients = false;

    const makeFakeClient = (onQuery: (sql: string) => Promise<unknown>) =>
      Object.assign(new EventEmitter(), {
        query: jest.fn((arg: unknown, cb?: (err: unknown, res?: unknown) => void) => {
          const sql =
            typeof arg === "string"
              ? arg
              : String((arg as { text?: string })?.text ?? "");
          if (typeof cb === "function") {
            onQuery(sql).then(
              (res) => cb(null, res),
              (err) => cb(err),
            );
            return;
          }
          return onQuery(sql);
        }),
        release: jest.fn(),
      });

    const clientA = makeFakeClient(async (sql) => {
      activeOnClientA += 1;
      maxActiveOnClientA = Math.max(maxActiveOnClientA, activeOnClientA);
      if (activeOnClientB > 0) overlapBetweenClients = true;
      await new Promise((r) => setTimeout(r, 15));
      activeOnClientA -= 1;
      if (sql.includes("FAIL")) throw new Error("boom");
      return { rows: [{ sql }], fields: [], rowCount: 1 };
    });

    const clientB = makeFakeClient(async (sql) => {
      activeOnClientB += 1;
      if (activeOnClientA > 0) overlapBetweenClients = true;
      await new Promise((r) => setTimeout(r, 15));
      activeOnClientB -= 1;
      return { rows: [{ sql }], fields: [], rowCount: 1 };
    });

    let toggle = 0;
    const fakePool = {
      connect: jest.fn(async () => {
        toggle += 1;
        return toggle === 1 || toggle === 3 ? clientA : clientB;
      }),
    };

    wrapPgPoolSequentialClientQueries(fakePool);

    const leasedA = await fakePool.connect();
    const leasedB = await fakePool.connect();

    const results = await Promise.all([
      (leasedA.query("SELECT 1") as Promise<unknown>).catch((e) => e),
      (leasedA.query("SELECT FAIL") as Promise<unknown>).catch((e) => e),
      (leasedA.query("SELECT 3") as Promise<unknown>).catch((e) => e),
      leasedB.query("SELECT B"),
    ]);

    const leasedAReused = await fakePool.connect();
    const cbResult = await new Promise((resolve, reject) => {
      leasedAReused.query("SELECT CB", (err: unknown, res: unknown) => {
        if (err) reject(err);
        else resolve(res);
      });
    });

    expect(maxActiveOnClientA).toBe(1);
    expect(overlapBetweenClients).toBe(true);
    expect(results[0]).toMatchObject({ rows: [{ sql: "SELECT 1" }] });
    expect(results[1]).toBeInstanceOf(Error);
    expect(results[2]).toMatchObject({ rows: [{ sql: "SELECT 3" }] });
    expect(cbResult).toMatchObject({ rows: [{ sql: "SELECT CB" }] });
  });

  it("wires wrapPgPoolSequentialClientQueries onto PrismaService pg.Pool used by PrismaPg", async () => {
    const originalProtoConnect = RealPgPool.prototype.connect;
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
    expect(capturedPool!.connect).not.toBe(originalProtoConnect);
    await capturedPool!.end();
  });

  it("prevents concurrent client.query() dispatch inside @prisma/adapter-pg startTransaction", async () => {
    let activeQueries = 0;
    let maxActiveQueries = 0;

    const rawQuerySpy = jest.fn(async () => {
      activeQueries += 1;
      maxActiveQueries = Math.max(maxActiveQueries, activeQueries);
      await new Promise((r) => setTimeout(r, 10));
      activeQueries -= 1;
      return { rows: [], fields: [], rowCount: 0 };
    });
    const fakeConn = Object.assign(new EventEmitter(), {
      query: rawQuerySpy,
      release: jest.fn(),
    });

    const pool = new RealPgPool({
      connectionString: "postgresql://user:pass@localhost:5432/testdb",
    });
    pool.connect = jest.fn().mockResolvedValue(fakeConn) as never;
    wrapPgPoolSequentialClientQueries(pool);

    const adapter = new PrismaPg(pool);
    const connected = await adapter.connect();
    const tx = await connected.startTransaction("READ COMMITTED");

    await Promise.all([
      tx.queryRaw({ sql: "SELECT 1", args: [], argTypes: [] }),
      tx.queryRaw({ sql: "SELECT 2", args: [], argTypes: [] }),
    ]);

    expect(maxActiveQueries).toBe(1);
    expect(rawQuerySpy).toHaveBeenCalledTimes(4); // BEGIN + SET TRANSACTION ISOLATION LEVEL + SELECT 1 + SELECT 2
    await pool.end();
  });
});
