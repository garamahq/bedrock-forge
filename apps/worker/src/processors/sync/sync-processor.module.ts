import { Module } from "@nestjs/common";
import { BullModule } from "@nestjs/bullmq";
import { QUEUES } from "@bedrock-forge/shared";
import { SyncProcessor } from "./sync.processor";
import { RcloneService } from "../../services/rclone.service";
import { LayoutDetectorService } from "./services/layout-detector.service";
import { ProtectedCptService } from "./services/protected-cpt.service";
import { SyncDbService } from "./services/sync-db.service";
import { SyncFilesService } from "./services/sync-files.service";
import { SyncUpdatesService } from "./services/sync-updates.service";

@Module({
  imports: [
    BullModule.registerQueue(
      { name: QUEUES.SYNC },
      { name: QUEUES.NOTIFICATIONS },
    ),
  ],
  providers: [
    SyncProcessor,
    RcloneService,
    LayoutDetectorService,
    ProtectedCptService,
    SyncDbService,
    SyncFilesService,
    SyncUpdatesService,
  ],
})
export class SyncProcessorModule {}
