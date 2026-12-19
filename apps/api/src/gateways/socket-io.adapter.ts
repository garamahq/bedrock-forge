import { IoAdapter } from "@nestjs/platform-socket.io";
import { ServerOptions } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import Redis from "ioredis";
import { ConfigService } from "@nestjs/config";
import { INestApplication, Logger } from "@nestjs/common";

/**
 * Custom Socket.IO adapter that reads CORS_ORIGIN from the validated
 * ConfigService, rather than from process.env at module-load time, and
 * attaches @socket.io/redis-adapter when Redis is configured.
 */
export class SocketIoAdapter extends IoAdapter {
  private readonly logger = new Logger(SocketIoAdapter.name);
  private readonly corsOrigin: string;
  private readonly redisUrl: string | undefined;
  private adapterConstructor: ReturnType<typeof createAdapter> | null = null;
  private pubClient: Redis | null = null;
  private subClient: Redis | null = null;

  constructor(app: INestApplication, config: ConfigService) {
    super(app);
    this.corsOrigin =
      config.get<string>("app.corsOrigin") ?? "http://localhost:8080";
    this.redisUrl = config.get<string>("redis.url");
  }

  async connectToRedis(): Promise<void> {
    if (!this.redisUrl) return;
    try {
      this.pubClient = new Redis(this.redisUrl, { lazyConnect: true });
      this.subClient = this.pubClient.duplicate();
      await Promise.all([this.pubClient.connect(), this.subClient.connect()]);
      this.adapterConstructor = createAdapter(this.pubClient, this.subClient);
      this.logger.log("Socket.IO Redis adapter connected");
    } catch (err) {
      this.logger.warn(
        `Socket.IO Redis adapter unavailable, using in-memory adapter: ${err instanceof Error ? err.message : String(err)}`,
      );
      await this.close().catch(() => undefined);
    }
  }

  async close(): Promise<void> {
    await Promise.allSettled([
      this.pubClient?.quit(),
      this.subClient?.quit(),
    ]);
    this.pubClient = null;
    this.subClient = null;
  }

  createIOServer(port: number, options?: ServerOptions) {
    const server = super.createIOServer(port, {
      ...options,
      cors: {
        origin: this.corsOrigin,
        credentials: true,
      },
    });
    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }
    return server;
  }
}
