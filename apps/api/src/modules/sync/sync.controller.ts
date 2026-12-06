import {
  Controller,
  Post,
  Body,
  Param,
  UseGuards,
  HttpCode,
  HttpStatus,
  ParseIntPipe,
} from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { Throttle } from "@nestjs/throttler";
import { RolesGuard } from "../../common/guards/roles.guard";
import { Roles } from "../../common/decorators/roles.decorator";
import {
  AuthenticatedUser,
  CurrentUser,
} from "../../common/decorators/current-user.decorator";
import { ROLES } from "@bedrock-forge/shared";
import { SyncService } from "./sync.service";
import { PreflightService } from "./preflight.service";
import {
  PreflightCheckDto,
  SyncCloneDto,
  SyncPushDto,
} from "./dto/sync.dto";

@Controller("sync")
@UseGuards(AuthGuard("jwt"), RolesGuard)
@Roles(ROLES.MANAGER)
export class SyncController {
  constructor(
    private readonly svc: SyncService,
    private readonly preflight: PreflightService,
  ) {}

  @Post("preflight")
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  runPreflight(
    @Body() dto: PreflightCheckDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.preflight.runPreflight(dto, user.roles);
  }

  @Post("clone")
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  enqueueClone(
    @Body() dto: SyncCloneDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.svc.enqueueClone(dto, user.roles);
  }

  @Post("push")
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  enqueuePush(
    @Body() dto: SyncPushDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.svc.enqueuePush(dto, user.roles);
  }

  @Post("execution/:id/cancel")
  @HttpCode(HttpStatus.OK)
  cancelJobExecution(@Param("id", ParseIntPipe) id: number) {
    return this.svc.cancelJobExecution(id);
  }
}
