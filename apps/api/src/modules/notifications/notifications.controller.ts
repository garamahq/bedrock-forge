import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  ParseIntPipe,
  HttpCode,
  HttpStatus,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { NotificationsService } from "./notifications.service";
import {
  CreateChannelDto,
  UpdateChannelDto,
  TestTelegramInlineDto,
  VerifyTelegramBotDto,
} from "./dto/notification.dto";
import { RolesGuard } from "../../common/guards/roles.guard";
import { Roles } from "../../common/decorators/roles.decorator";
import {
  CurrentUser,
  AuthenticatedUser,
} from "../../common/decorators/current-user.decorator";
import { ROLES } from "@bedrock-forge/shared";
import { normalizePage, normalizePageSize } from "../../common/pagination";

@Controller("notifications")
@UseGuards(AuthGuard("jwt"), RolesGuard)
@Roles(ROLES.ADMIN)
export class NotificationsController {
  constructor(private readonly notifService: NotificationsService) {}

  /* ── Channels ──────────────────────────────────────────────────────── */
  @Get("channels")
  @Roles(ROLES.MANAGER)
  findAllChannels() {
    return this.notifService.findAllChannels();
  }

  @Get("channels/:id")
  findOneChannel(@Param("id", ParseIntPipe) id: number) {
    return this.notifService.findChannelById(id);
  }

  @Post("channels")
  createChannel(@Body() dto: CreateChannelDto) {
    return this.notifService.createChannel(dto);
  }

  @Put("channels/:id")
  updateChannel(
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: UpdateChannelDto,
  ) {
    return this.notifService.updateChannel(id, dto);
  }

  @Delete("channels/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  removeChannel(@Param("id", ParseIntPipe) id: number) {
    return this.notifService.removeChannel(id);
  }

  @Post("channels/verify-telegram")
  verifyTelegramBot(@Body() dto: VerifyTelegramBotDto) {
    return this.notifService.verifyTelegramBot(dto);
  }

  @Post("channels/test-telegram")
  testTelegramInline(@Body() dto: TestTelegramInlineDto) {
    return this.notifService.testTelegramInline(dto);
  }

  @Post("channels/:id/test")
  testChannel(@Param("id", ParseIntPipe) id: number) {
    return this.notifService.testChannel(id);
  }

  @Post("channels/sync-recommended")
  syncAllRecommendedEvents() {
    return this.notifService.syncAllRecommendedEvents();
  }

  @Post("channels/:id/sync-recommended")
  syncChannelRecommendedEvents(@Param("id", ParseIntPipe) id: number) {
    return this.notifService.syncRecommendedEvents(id);
  }

  /* ── Logs ──────────────────────────────────────────────────────────── */
  @Get("logs")
  findRecentLogs(@Query("limit") limit?: string) {
    return this.notifService.findRecentLogs(normalizePageSize(limit, 50));
  }

  /* ── Inbox (all authenticated users) ───────────────────────────────── */
  @Get("inbox/unread-count")
  @Roles(ROLES.CLIENT)
  getUnreadCount(@CurrentUser() user: AuthenticatedUser) {
    return this.notifService.getUnreadCount(user.id);
  }

  @Get("inbox")
  @Roles(ROLES.CLIENT)
  findInbox(
    @CurrentUser() user: AuthenticatedUser,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
    @Query("unread") unread?: string,
  ) {
    return this.notifService.findInbox(user.id, {
      page: normalizePage(page),
      limit: normalizePageSize(limit),
      unread: unread === "true",
    });
  }

  @Post("inbox/read-all")
  @Roles(ROLES.CLIENT)
  markAllRead(@CurrentUser() user: AuthenticatedUser) {
    return this.notifService.markAllRead(user.id);
  }

  @Post("inbox/:id/read")
  @Roles(ROLES.CLIENT)
  markRead(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseIntPipe) id: number,
  ) {
    return this.notifService.markRead(id, user.id);
  }
}
