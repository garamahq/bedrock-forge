import { DelayedError } from "bullmq";
import { acquireEnvLock, acquireEnvLockOrDefer } from "./env-lock";

describe("env-lock", () => {
  it("acquires and releases lock via CAS Lua script", async () => {
    const store = new Map<string, string>();
    const client = {
      set: jest.fn(async (key: string, val: string) => {
        if (store.has(key)) return null;
        store.set(key, val);
        return "OK";
      }),
      eval: jest.fn(async (_script: string, _numKeys: number, key: string, token: string) => {
        if (store.get(key) === token) {
          store.delete(key);
          return 1;
        }
        return 0;
      }),
    };
    const queue = { client: Promise.resolve(client) } as never;

    const first = await acquireEnvLock(queue, 42, "owner-1", 60_000);
    expect(first).not.toBeNull();

    const second = await acquireEnvLock(queue, 42, "owner-2", 60_000);
    expect(second).toBeNull();

    await first!.release();

    const third = await acquireEnvLock(queue, 42, "owner-2", 60_000);
    expect(third).not.toBeNull();
    await third!.release();
  });

  it("defers BullMQ job with DelayedError when lock is already held", async () => {
    const client = {
      set: jest.fn().mockResolvedValue(null),
      eval: jest.fn(),
    };
    const moveToDelayed = jest.fn().mockResolvedValue(undefined);

    await expect(
      acquireEnvLockOrDefer({
        queue: { client: Promise.resolve(client) } as never,
        job: {
          id: "job-9",
          name: "project:git-deploy",
          token: "tok-1",
          moveToDelayed,
        },
        environmentId: 7,
      }),
    ).rejects.toBeInstanceOf(DelayedError);

    expect(moveToDelayed).toHaveBeenCalledWith(expect.any(Number), "tok-1");
  });

  it("returns null gracefully when queue client is absent in unit tests", async () => {
    const handle = await acquireEnvLockOrDefer({
      queue: undefined,
      job: {
        id: "job-1",
        name: "wp:core-update",
        token: undefined,
        moveToDelayed: jest.fn(),
      },
      environmentId: 3,
    });
    expect(handle).toBeNull();
  });
});
