import { Module } from "@nestjs/common";
import { JobExecutionsController } from "./job-executions.controller";
import { JobExecutionsService } from "./job-executions.service";
import { JobExecutionsRepository } from "./job-executions.repository";
import { JobOrchestratorService } from "./job-orchestrator.service";
import { BackupsModule } from "../backups/backups.module";
import { SystemBackupsModule } from "../system-backups/system-backups.module";
import { LighthouseModule } from "../lighthouse/lighthouse.module";

@Module({
  imports: [BackupsModule, SystemBackupsModule, LighthouseModule],
  controllers: [JobExecutionsController],
  providers: [
    JobExecutionsService,
    JobExecutionsRepository,
    JobOrchestratorService,
  ],
  exports: [JobExecutionsService, JobOrchestratorService],
})
export class JobExecutionsModule {}
