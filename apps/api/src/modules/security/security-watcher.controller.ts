import { Body, Controller, Headers, HttpCode, HttpStatus, Post } from "@nestjs/common";
import { SecurityWatcherService } from "./security-watcher.service";
import { WatcherHeartbeatDto } from "./dto/watcher-heartbeat.dto";

/**
 * Dedicated unauthenticated-JWT controller for server-side Security Watcher
 * heartbeats. Authenticates each server via per-server HMAC token
 * (`X-Forge-Watcher-Token`).
 */
@Controller("security/watcher")
export class SecurityWatcherController {
  constructor(private readonly watcherSvc: SecurityWatcherService) {}

  /** POST /security/watcher/heartbeat — ingest agent telemetry */
  @Post("heartbeat")
  @HttpCode(HttpStatus.OK)
  recordHeartbeat(
    @Body() dto: WatcherHeartbeatDto,
    @Headers("x-forge-watcher-token") watcherToken?: string,
  ) {
    return this.watcherSvc.recordHeartbeat(dto, watcherToken, false);
  }
}
