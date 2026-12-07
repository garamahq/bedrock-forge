export interface SchedulerEntryLike {
  id?: string | null;
  key: string;
  name?: string | null;
}

export interface SchedulerRepeatOptionsLike {
  pattern?: string;
  every?: number;
}

export interface SchedulerTemplateOptionsLike {
  attempts?: number;
  backoff?: number | { type: string; delay: number };
  removeOnComplete?: boolean | number | { age: number; count?: number };
  removeOnFail?: boolean | number | { age: number; count?: number };
}

export interface RepeatableQueueLike {
  getJobSchedulers?: () => Promise<SchedulerEntryLike[]>;
  removeJobScheduler?: (schedulerId: string) => Promise<boolean | void>;
  upsertJobScheduler?: (
    jobSchedulerId: string,
    repeatOpts: SchedulerRepeatOptionsLike,
    jobTemplate?: {
      name?: string;
      data?: Record<string, unknown>;
      opts?: SchedulerTemplateOptionsLike;
    },
  ) => Promise<unknown>;
  getRepeatableJobs?: () => Promise<SchedulerEntryLike[]>;
  removeRepeatableByKey?: (key: string) => Promise<boolean | void>;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Matches either a direct BullMQ scheduler/repeatable `id` or a colon-delimited
 * token inside `key` (preventing prefix collisions like `monitor-2` matching
 * `monitor-23`).
 */
export function matchesSchedulerId(
  entry: Pick<SchedulerEntryLike, "id" | "key">,
  schedulerId: string,
): boolean {
  if (!schedulerId) return false;
  if (entry.id === schedulerId) return true;
  if (!entry.key) return false;
  const re = new RegExp(`(?:^|:)${escapeRegExp(schedulerId)}(?::|$)`);
  return re.test(entry.key);
}

/**
 * Extracts a numeric resource ID from a BullMQ scheduler/repeatable entry
 * whose `id` or colon-delimited `key` segment matches `<prefix><digits>`.
 */
export function extractSchedulerNumericId(
  entry: Pick<SchedulerEntryLike, "id" | "key">,
  prefix: string,
): bigint | null {
  const re = new RegExp(`^${escapeRegExp(prefix)}(\\d+)$`);
  if (typeof entry.id === "string") {
    const idMatch = entry.id.match(re);
    if (idMatch) return BigInt(idMatch[1]);
  }
  if (typeof entry.key === "string" && entry.key.length > 0) {
    for (const segment of entry.key.split(":")) {
      const segMatch = segment.match(re);
      if (segMatch) return BigInt(segMatch[1]);
    }
  }
  return null;
}

/**
 * Collects both BullMQ v5 job schedulers (`getJobSchedulers`) and legacy
 * repeatable jobs (`getRepeatableJobs`), deduplicated by `key`.
 */
export async function collectSchedulerEntries(
  queue: RepeatableQueueLike,
): Promise<SchedulerEntryLike[]> {
  const byKey = new Map<string, SchedulerEntryLike>();

  if (typeof queue.getJobSchedulers === "function") {
    const schedulers = await queue.getJobSchedulers();
    for (const sched of schedulers) {
      if (!sched) continue;
      const mapKey = sched.key ?? sched.id ?? "";
      if (mapKey) {
        byKey.set(mapKey, { ...sched, key: mapKey });
      }
    }
  }

  if (typeof queue.getRepeatableJobs === "function") {
    const repeatables = await queue.getRepeatableJobs();
    for (const rj of repeatables) {
      if (!rj) continue;
      const mapKey = rj.key ?? rj.id ?? "";
      if (mapKey && !byKey.has(mapKey)) {
        byKey.set(mapKey, { ...rj, key: mapKey });
      }
    }
  }

  return Array.from(byKey.values());
}

/**
 * Removes a BullMQ job scheduler and any legacy repeatable registrations
 * matching `schedulerId` (handling BullMQ v5 entries where `id` is omitted).
 * Returns the number of matching legacy/scheduler entries explicitly deleted.
 */
export async function removeBullScheduler(
  queue: RepeatableQueueLike,
  schedulerId: string,
): Promise<number> {
  let removed = 0;

  if (typeof queue.removeJobScheduler === "function") {
    const ok = await queue.removeJobScheduler(schedulerId);
    if (ok === true) {
      removed += 1;
    }
  }

  if (typeof queue.getJobSchedulers === "function") {
    const schedulers = await queue.getJobSchedulers();
    for (const sched of schedulers) {
      if (sched && matchesSchedulerId(sched, schedulerId)) {
        const keyToRemove = sched.key ?? sched.id;
        if (
          keyToRemove &&
          keyToRemove !== schedulerId &&
          typeof queue.removeJobScheduler === "function"
        ) {
          await queue.removeJobScheduler(keyToRemove);
          removed += 1;
        }
      }
    }
  }

  if (typeof queue.getRepeatableJobs === "function") {
    const repeatableJobs = await queue.getRepeatableJobs();
    for (const rj of repeatableJobs) {
      if (
        rj &&
        matchesSchedulerId(rj, schedulerId) &&
        typeof queue.removeRepeatableByKey === "function"
      ) {
        await queue.removeRepeatableByKey(rj.key);
        removed += 1;
      }
    }
  }

  return removed;
}

export type SyncBullSchedulerOptions<T extends Record<string, unknown>> = {
  queue: RepeatableQueueLike;
  schedulerId: string;
  enabled: boolean;
  pattern?: string;
  every?: number;
  jobName: string;
  data: T;
  jobOpts?: SchedulerTemplateOptionsLike;
};

/**
 * Removes any prior scheduler/legacy repeatable registration and, when
 * `enabled` is true, registers a BullMQ v5 Job Scheduler.
 */
export async function syncBullScheduler<T extends Record<string, unknown>>(
  opts: SyncBullSchedulerOptions<T>,
): Promise<void> {
  const { queue, schedulerId, enabled, pattern, every, jobName, data, jobOpts } =
    opts;
  await removeBullScheduler(queue, schedulerId);
  if (!enabled) return;

  if (pattern === undefined && every === undefined) {
    throw new Error(
      `syncBullScheduler(${schedulerId}): either 'pattern' or 'every' must be provided`,
    );
  }

  const repeatOpts: SchedulerRepeatOptionsLike = {
    ...(pattern !== undefined ? { pattern } : {}),
    ...(every !== undefined ? { every } : {}),
  };

  if (typeof queue.upsertJobScheduler !== "function") {
    throw new Error(
      `syncBullScheduler(${schedulerId}): queue.upsertJobScheduler is unavailable`,
    );
  }

  await queue.upsertJobScheduler(schedulerId, repeatOpts, {
    name: jobName,
    data,
    opts: jobOpts,
  });
}
