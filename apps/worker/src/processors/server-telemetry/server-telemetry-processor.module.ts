import { Module } from "@nestjs/common";
import { BullModule } from "@nestjs/bullmq";
import { QUEUES } from "@bedrock-forge/shared";
import { ServerTelemetryProcessor } from "./server-telemetry.processor";
import { SshKeyModule } from "../../services/ssh-key.module";

@Module({
  imports: [
    BullModule.registerQueue(
      { name: QUEUES.SERVERS },
      { name: QUEUES.NOTIFICATIONS },
    ),
    SshKeyModule,
  ],
  providers: [ServerTelemetryProcessor],
})
export class ServerTelemetryProcessorModule {}
