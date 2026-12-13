import { Module } from "@nestjs/common";
import { BullModule } from "@nestjs/bullmq";
import { QUEUES } from "@bedrock-forge/shared";
import { SyncController } from "./sync.controller";
import { SyncService } from "./sync.service";
import { SyncRepository } from "./sync.repository";
import { PreflightService } from "./preflight.service";
import { SyncUpdatesService } from "./sync-updates.service";
import { JobExecutionsModule } from "../job-executions/job-executions.module";
import { ServersModule } from "../servers/servers.module";
import { MaintenanceWindowsModule } from "../maintenance-windows/maintenance-windows.module";

@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUES.SYNC }),
    JobExecutionsModule,
    ServersModule,
    MaintenanceWindowsModule,
  ],
  controllers: [SyncController],
  providers: [
    SyncService,
    SyncRepository,
    PreflightService,
    SyncUpdatesService,
  ],
  exports: [SyncService, PreflightService, SyncUpdatesService],
})
export class SyncModule {}
