import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { WorkerModule } from "./worker.module";
import { Logger } from "@nestjs/common";
import { sshPoolManager } from "@bedrock-forge/remote-executor";
import { getQueueToken } from "@nestjs/bullmq";
import { QUEUES } from "@bedrock-forge/shared";
import type { Queue } from "bullmq";
import { PrismaService } from "./prisma/prisma.service";
import { createServer, type Server } from "http";

// Prisma returns BigInt IDs; ensure they serialize properly in any JSON context.
(BigInt.prototype as unknown as { toJSON: () => number }).toJSON = function () {
  return Number(this);
};

const isProd = process.env.NODE_ENV === "production";
if (isProd) {
  const required: [string, string][] = [
    ["DATABASE_URL", process.env.DATABASE_URL ?? ""],
    ["REDIS_URL", process.env.REDIS_URL ?? ""],
    ["ENCRYPTION_KEY", process.env.ENCRYPTION_KEY ?? ""],
  ];
  const missing = required.filter(([, v]) => !v).map(([k]) => k);
  if (missing.length > 0) {
    console.error(
      `[Worker] FATAL: Missing required environment variables in production: ${missing.join(", ")}`,
    );
    process.exit(1);
  }

  const placeholders = required
    .filter(([, v]) => /change_me|forge_password|dev-|test-/i.test(v))
    .map(([k]) => k);
  if (placeholders.length > 0) {
    console.error(
      `[Worker] FATAL: Placeholder or development secrets are not allowed in production: ${placeholders.join(", ")}`,
    );
    process.exit(1);
  }

  if (!/^[a-f0-9]{64}$/i.test(process.env.ENCRYPTION_KEY ?? "")) {
    console.error(
      "[Worker] FATAL: ENCRYPTION_KEY must be exactly 64 hex characters in production.",
    );
    process.exit(1);
  }
}

process.on("unhandledRejection", (reason: unknown) => {
  Logger.error("Unhandled promise rejection", String(reason), "Worker");
});

process.on("uncaughtException", (err: Error) => {
  Logger.error("Uncaught exception", err.stack, "Worker");
  process.exit(1);
});

// Drain the SSH connection pool on shutdown so all managed-server connections
// are cleanly closed before the process exits. NestJS's app.close() handles
// BullMQ / Prisma drain; we combine both into one explicit shutdown handler
// so the process awaits full cleanup before exiting.
async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  const logger = new Logger("Worker");
  const startedAt = new Date();
  let healthServer: Server | null = null;

  const healthPort = parseInt(process.env.WORKER_HEALTH_PORT ?? "3001", 10);
  if (!Number.isNaN(healthPort) && healthPort > 0) {
    const prisma = app.get(PrismaService);
    const backupsQueue = app.get<Queue>(getQueueToken(QUEUES.BACKUPS));

    healthServer = createServer((req, res) => {
      if (req.url !== "/health" && req.url !== "/worker/health") {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "not_found" }));
        return;
      }

      void (async () => {
        let dbOk = false;
        let redisOk = false;
        try {
          await prisma.$queryRawUnsafe("SELECT 1");
          dbOk = true;
        } catch {
          dbOk = false;
        }
        try {
          const client = (await backupsQueue.client) as unknown as {
            ping?: () => Promise<string>;
          };
          const pong =
            typeof client.ping === "function" ? await client.ping() : "PONG";
          redisOk = pong === "PONG";
        } catch {
          redisOk = false;
        }

        const healthy = dbOk && redisOk;
        res.writeHead(healthy ? 200 : 503, {
          "Content-Type": "application/json",
        });
        res.end(
          JSON.stringify({
            status: healthy ? "ok" : "degraded",
            service: "worker",
            db: dbOk ? "ok" : "error",
            redis: redisOk ? "ok" : "error",
            startedAt: startedAt.toISOString(),
            uptimeSeconds: Math.round(process.uptime()),
          }),
        );
      })();
    });
    healthServer.listen(healthPort, () => {
      logger.log(`Worker health endpoint listening on port ${healthPort}`);
    });
  }

  let shuttingDown = false;
  const handleShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.log(`Received ${signal}, draining active jobs before closing SSH pool…`);

    const drainTimeoutMs = Number(process.env.FORGE_DRAIN_TIMEOUT ?? 30_000);
    const timeoutCap =
      Number.isFinite(drainTimeoutMs) && drainTimeoutMs > 0
        ? drainTimeoutMs
        : 30_000;

    await Promise.race([
      app.close(),
      new Promise<void>((resolve) =>
        setTimeout(() => {
          logger.warn(
            `Worker drain timed out after ${timeoutCap}ms; forcing SSH pool teardown`,
          );
          resolve();
        }, timeoutCap),
      ),
    ]);

    if (healthServer) {
      await new Promise<void>((resolve) =>
        healthServer?.close(() => resolve()),
      );
    }
    sshPoolManager.destroy();
    process.exit(0);
  };

  process.on("SIGTERM", () => void handleShutdown("SIGTERM"));
  process.on("SIGINT", () => void handleShutdown("SIGINT"));

  logger.log("Bedrock Forge Worker started");
}

bootstrap().catch((err) => {
  console.error("Worker failed to start", err);
  process.exit(1);
});
