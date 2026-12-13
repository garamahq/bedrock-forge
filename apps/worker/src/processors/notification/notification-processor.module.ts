import { Module } from "@nestjs/common";
import { BullModule } from "@nestjs/bullmq";
import { QUEUES } from "@bedrock-forge/shared";
import { NotificationProcessor } from "./notification.processor";
import { NotificationRoutingService } from "./notification-routing.service";

@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.NOTIFICATIONS })],
  providers: [NotificationProcessor, NotificationRoutingService],
})
export class NotificationProcessorModule {}
