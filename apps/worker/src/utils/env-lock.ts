import { DelayedError, type Job, type Queue } from "bullmq";
import type { Logger } from "@nestjs/common";

const DEFAULT_ENV_LOCK_TTL_MS = 120_000;
const DEFAULT_ENV_LOCK_DEFER_MS = 30_000;

const RELEASE_LOCK_LUA =
  "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) else return 0 end";

const RENEW_LOCK_LUA =
  "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('pexpire',KEYS[1],ARGV[2]) else return 0 end";

export interface RedisLockClient {
  get?(key: string): Promise<string | null>;
  set(key: string, value: string, ...args: unknown[]): Promise<string | null>;
  eval(script: string, numKeys: number, ...args: unknown[]): Promise<unknown>;
  pexpire?(key: string, ttlMs: number): Promise<unknown>;
}

export interface EnvLockHandle {
  key: string;
  release: () => Promise<void>;
}

/**
 * Acquire a per-environment mutual exclusion lock backed by Redis (`NX PX`)
 * with periodic lease renewal while the job is running and CAS release.
 *
 * Returns `null` when another worker currently holds the lock so the caller
 * can defer execution (e.g. via `job.moveToDelayed(...)`).
 */
export async function acquireEnvLock(
  queue: Pick<Queue, "client">,
  environmentId: number,
  ownerToken: string,
  ttlMs: number = DEFAULT_ENV_LOCK_TTL_MS,
): Promise<EnvLockHandle | null> {
  const redis = (await queue.client) as unknown as RedisLockClient;
  const key = `forge:env-lock:${environmentId}`;
  const acquired = await redis.set(key, ownerToken, "NX", "PX", ttlMs);
  if (!acquired) {
    return null;
  }

  const renewIntervalMs = Math.max(5_000, Math.floor(ttlMs / 3));
  const renewTimer = setInterval(() => {
    void redis.eval(RENEW_LOCK_LUA, 1, key, ownerToken, ttlMs).catch(() => {});
  }, renewIntervalMs);
  renewTimer.unref?.();

  let released = false;
  return {
    key,
    release: async () => {
      if (released) return;
      released = true;
      clearInterval(renewTimer);
      await redis
        .eval(RELEASE_LOCK_LUA, 1, key, ownerToken)
        .catch(() => {});
    },
  };
}

/**
 * Check whether an environment lock key is currently held in Redis.
 */
export async function isEnvLockHeld(
  queue: Pick<Queue, "client">,
  environmentId: number,
): Promise<boolean> {
  const redis = (await queue.client) as unknown as RedisLockClient;
  if (typeof redis?.get !== "function") {
    return false;
  }
  const value = await redis.get(`forge:env-lock:${environmentId}`);
  return value !== null;
}

export interface AcquireOrDeferOptions {
  queue?: Pick<Queue, "client">;
  job: Pick<Job, "id" | "name" | "token" | "moveToDelayed">;
  environmentId: number;
  ownerToken?: string;
  logger?: Pick<Logger, "warn">;
  ttlMs?: number;
  deferMs?: number;
}

/**
 * Acquire the per-environment lock when a Redis client is available, or defer
 * the BullMQ job (`moveToDelayed` + `DelayedError`) when another worker holds
 * the lock. Returns `null` when locking is unavailable (e.g. unit tests with
 * partial queue mocks) so callers can continue cleanly.
 */
export async function acquireEnvLockOrDefer(
  opts: AcquireOrDeferOptions,
): Promise<EnvLockHandle | null> {
  const {
    queue,
    job,
    environmentId,
    ownerToken = `${job.name}:${String(job.id ?? "unknown")}`,
    logger,
    ttlMs = DEFAULT_ENV_LOCK_TTL_MS,
    deferMs = DEFAULT_ENV_LOCK_DEFER_MS,
  } = opts;

  if (!queue?.client) return null;
  const client = (await queue.client) as unknown as { set?: unknown } | null;
  if (typeof client?.set !== "function") return null;

  const handle = await acquireEnvLock(queue, environmentId, ownerToken, ttlMs);
  if (handle) return handle;

  logger?.warn(
    `[${String(job.id)}] Deferring ${job.name} — env lock already held (env=${environmentId})`,
  );
  if (typeof job.moveToDelayed === "function") {
    await job.moveToDelayed(Date.now() + deferMs, job.token);
    throw new DelayedError();
  }
  throw new Error(
    `Environment ${environmentId} is currently locked by another active operation`,
  );
}

export interface AcquireServerScanLockOptions {
  queue?: Pick<Queue, "client">;
  job: Pick<Job, "id" | "name" | "token" | "moveToDelayed">;
  serverId: number;
  ownerToken?: string;
  logger?: Pick<Logger, "warn">;
  ttlMs?: number;
  deferMs?: number;
}

/**
 * Serializes heavy SSH security scans per physical server (`forge:sec-server-lock:<serverId>`)
 * so multiple WordPress environments on the same host never saturate CPU or disk I/O concurrently.
 */
export async function acquireServerScanLockOrDefer(
  opts: AcquireServerScanLockOptions,
): Promise<EnvLockHandle | null> {
  const {
    queue,
    job,
    serverId,
    ownerToken = `${job.name}:${String(job.id ?? "unknown")}`,
    logger,
    ttlMs = 180_000,
    deferMs = 20_000 + Math.floor(Math.random() * 15_000),
  } = opts;

  if (!queue?.client) return null;
  const redis = (await queue.client) as unknown as RedisLockClient | null;
  if (typeof redis?.set !== "function") return null;

  const key = `forge:sec-server-lock:${serverId}`;
  const acquired = await redis.set(key, ownerToken, "NX", "PX", ttlMs);
  if (acquired) {
    const renewIntervalMs = Math.max(5_000, Math.floor(ttlMs / 3));
    const renewTimer = setInterval(() => {
      void redis.eval(RENEW_LOCK_LUA, 1, key, ownerToken, ttlMs).catch(() => {});
    }, renewIntervalMs);
    renewTimer.unref?.();

    let released = false;
    return {
      key,
      release: async () => {
        if (released) return;
        released = true;
        clearInterval(renewTimer);
        await redis.eval(RELEASE_LOCK_LUA, 1, key, ownerToken).catch(() => {});
      },
    };
  }

  logger?.warn(
    `[${String(job.id)}] Deferring ${job.name} by ${Math.round(deferMs / 1000)}s — another scan is active on server #${serverId}`,
  );
  if (typeof job.moveToDelayed === "function") {
    await job.moveToDelayed(Date.now() + deferMs, job.token);
    throw new DelayedError();
  }
  return null;
}
