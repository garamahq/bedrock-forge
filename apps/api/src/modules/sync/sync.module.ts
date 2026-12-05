import { Module } from "@nestjs/common";
import { BullModule } from "@nestjs/bullmq";
import { QUEUES } from "@bedrock-forge/shared";
import { SyncController } from "./sync.controller";
import { SyncService } from "./sync.service";
import { SyncRepository } from "./sync.repository";
import { JobExecutionsModule } from "../job-executions/job-executions.module";

@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUES.SYNC }),
    JobExecutionsModule,
  ],
  controllers: [SyncController],
  providers: [SyncService, SyncRepository],
  exports: [SyncService],
})
export class SyncModule {}
