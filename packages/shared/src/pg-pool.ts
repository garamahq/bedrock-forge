export interface PgClientLike {
  query(...args: unknown[]): unknown;
}

export interface PgPoolLike<TClient extends PgClientLike = PgClientLike> {
  connect(): Promise<TClient>;
  connect(
    callback: (
      err: Error | undefined,
      client: TClient | undefined,
      done: (release?: unknown) => void,
    ) => void,
  ): void;
}

const wrappedPgClients = new WeakSet<object>();
const wrappedPgPools = new WeakSet<object>();

/**
 * Serializes `client.query()` calls dispatched concurrently onto the same leased
 * `pg.PoolClient` instance without blocking queries across distinct pool clients.
 * Eliminates node-postgres's deprecation warning when drivers such as
 * `@prisma/adapter-pg` dispatch concurrent subqueries inside a transaction.
 */
export function wrapPgClientSequentialQueries<TClient extends PgClientLike>(
  client: TClient,
): TClient {
  if (!client || typeof client !== "object" || wrappedPgClients.has(client)) {
    return client;
  }
  wrappedPgClients.add(client);

  const rawQuery = client.query;
  let pending: Promise<void> = Promise.resolve();

  function serializedQuery(...args: unknown[]): unknown {
    // Submittable stream objects (e.g. pg-query-stream) must bypass promise serialization.
    if (
      args.length === 1 &&
      typeof args[0] === "object" &&
      args[0] !== null &&
      "submit" in args[0] &&
      typeof (args[0] as { submit?: unknown }).submit === "function"
    ) {
      return rawQuery.apply(client, args);
    }

    const lastArg = args[args.length - 1];
    if (typeof lastArg === "function") {
      const cb = lastArg as (err: unknown, res?: unknown) => void;
      const forwardArgs = args.slice(0, -1);
      const next = pending.then(
        () =>
          new Promise<void>((resolve) => {
            try {
              rawQuery.apply(client, [
                ...forwardArgs,
                (err: unknown, res?: unknown) => {
                  try {
                    cb(err, res);
                  } finally {
                    resolve();
                  }
                },
              ]);
            } catch (syncErr) {
              try {
                cb(syncErr);
              } finally {
                resolve();
              }
            }
          }),
      );
      pending = next.catch(() => undefined);
      return undefined;
    }

    const run = pending.then(() =>
      Promise.resolve(rawQuery.apply(client, args)),
    );
    pending = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  Reflect.set(client, "query", serializedQuery);
  return client;
}

/**
 * Wraps `pool.connect()` so every leased `PoolClient` (including clients reused
 * across pool checkouts) serializes overlapping `client.query()` invocations.
 */
export function wrapPgPoolSequentialClientQueries<TPool extends PgPoolLike>(
  pool: TPool,
): TPool {
  if (!pool || typeof pool !== "object" || wrappedPgPools.has(pool)) {
    return pool;
  }
  wrappedPgPools.add(pool);

  const rawConnect = pool.connect;
  const rawConnectPromise: () => Promise<PgClientLike> = rawConnect.bind(pool);
  const rawConnectCallback: (
    callback: (
      err: Error | undefined,
      client: PgClientLike | undefined,
      done: (release?: unknown) => void,
    ) => void,
  ) => void = rawConnect.bind(pool);

  function wrappedConnect(
    callback?: (
      err: Error | undefined,
      client: PgClientLike | undefined,
      done: (release?: unknown) => void,
    ) => void,
  ): unknown {
    if (typeof callback === "function") {
      return rawConnectCallback((err, client, done) => {
        if (client) {
          wrapPgClientSequentialQueries(client);
        }
        callback(err, client, done);
      });
    }
    return rawConnectPromise().then((client) =>
      wrapPgClientSequentialQueries(client),
    );
  }

  Reflect.set(pool, "connect", wrappedConnect);
  return pool;
}
