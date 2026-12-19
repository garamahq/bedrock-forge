import { SecurityRemediationsService } from "./security-remediations.service";
import { SecurityRepository } from "./security.repository";
import { JobOrchestratorService } from "../job-executions/job-orchestrator.service";

describe("SecurityRemediationsService", () => {
  let service: SecurityRemediationsService;
  let repoMock: Record<string, jest.Mock>;
  let securityQueueMock: Record<string, jest.Mock>;
  let jobOrchestratorMock: Record<string, jest.Mock>;

  beforeEach(() => {
    repoMock = {
      findServerById: jest.fn().mockResolvedValue({ id: BigInt(1) }),
      findEnvironmentById: jest
        .fn()
        .mockResolvedValue({ id: BigInt(2), server_id: BigInt(1) }),
    };
    securityQueueMock = {
      add: jest.fn().mockResolvedValue({ id: "job-123" }),
    };
    jobOrchestratorMock = {
      enqueue: jest.fn().mockResolvedValue({
        jobExecutionId: 77,
        bullJobId: "job-123",
      }),
    };

    service = new SecurityRemediationsService(
      repoMock as unknown as SecurityRepository,
      securityQueueMock as unknown as any,
      jobOrchestratorMock as unknown as JobOrchestratorService,
    );
  });

  it("returns preview dry-run plan with commands and safety backup path", async () => {
    const plan = await service.previewRemediation({
      targetType: "server",
      targetId: 1,
      actionType: "ENABLE_UFW_FIREWALL",
    });

    expect(plan.actionType).toBe("ENABLE_UFW_FIREWALL");
    expect(plan.riskLevel).toBe("high");
    expect(plan.safetyBackupPath).toContain("/root/.bedrock-forge-backups/");
    expect(plan.commandsToExecute).toEqual(
      expect.arrayContaining([
        expect.stringContaining("ufw allow 22/tcp"),
        expect.stringContaining("ufw --force enable"),
      ]),
    );
  });

  it("enqueues remediation job via JobOrchestratorService with actions and jobExecutionId", async () => {
    const result = await service.applyRemediation(
      {
        targetType: "server",
        targetId: 1,
        actionType: "DISABLE_PASSWORD_AUTH",
        findingId: 99,
      },
      42,
    );

    expect(result.queued).toBe(true);
    expect(result.jobId).toBe("job-123");
    expect(result.jobExecutionId).toBe(77);
    expect(jobOrchestratorMock.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        serverId: 1,
        payload: expect.objectContaining({
          serverId: 1,
          actions: ["DISABLE_PASSWORD_AUTH"],
          findingId: 99,
          userId: 42,
        }),
      }),
    );
  });

  it("maps environment HARDEN_WP_CONFIG to DISABLE_FILE_EDITOR", async () => {
    const result = await service.applyRemediation(
      {
        targetType: "environment",
        targetId: 2,
        actionType: "HARDEN_WP_CONFIG",
      },
      42,
    );

    expect(result.mappedAction).toBe("DISABLE_FILE_EDITOR");
    expect(jobOrchestratorMock.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId: 2,
        serverId: 1,
        payload: expect.objectContaining({
          environmentId: 2,
          actions: ["DISABLE_FILE_EDITOR"],
        }),
      }),
    );
  });
});
