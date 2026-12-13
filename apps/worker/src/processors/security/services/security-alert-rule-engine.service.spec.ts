import { SecurityAlertRuleEngineService } from "./security-alert-rule-engine.service";
import { PrismaService } from "../../../prisma/prisma.service";
import { JOB_TYPES, SecurityFinding } from "@bedrock-forge/shared";

describe("SecurityAlertRuleEngineService", () => {
  let service: SecurityAlertRuleEngineService;
  let prisma: Partial<PrismaService>;
  let notifQueue: { add: jest.Mock };

  beforeEach(() => {
    prisma = {
      securityAlertRule: {
        findMany: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
      } as unknown as PrismaService["securityAlertRule"],
      securityIncident: {
        create: jest.fn().mockResolvedValue({ id: BigInt(1) }),
      } as unknown as PrismaService["securityIncident"],
      environment: {
        findUnique: jest.fn().mockResolvedValue({ server_id: BigInt(99) }),
      } as unknown as PrismaService["environment"],
    };
    notifQueue = {
      add: jest.fn().mockResolvedValue({}),
    };
    service = new SecurityAlertRuleEngineService(
      prisma as PrismaService,
      notifQueue as never,
    );
  });

  it("enqueues JOB_TYPES.NOTIFICATION_SEND with normalized eventType and targetChannelIds", async () => {
    (prisma.securityAlertRule!.findMany as jest.Mock).mockResolvedValue([
      {
        id: BigInt(1),
        name: "Critical Threats Alert",
        enabled: true,
        min_severity: "high",
        categories: [],
        server_ids: [],
        channel_ids: [BigInt(4), BigInt(7)],
        cooldown_minutes: 30,
        last_fired_at: null,
        create_incident: true,
      },
    ]);

    const findings: SecurityFinding[] = [
      {
        id: "1",
        severity: "critical",
        category: "MALWARE",
        title: "Malware detected",
        description: "Backdoor file found",
      },
    ];

    const result = await service.evaluateFindings(1, undefined, findings);
    expect(result.rulesTriggered).toBe(1);
    expect(prisma.securityAlertRule!.update).toHaveBeenCalled();
    expect(prisma.securityIncident!.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ server_id: BigInt(1) }),
      }),
    );
    expect(notifQueue.add).toHaveBeenCalledWith(
      JOB_TYPES.NOTIFICATION_SEND,
      expect.objectContaining({
        eventType: "security.critical_found",
        targetChannelIds: [4, 7],
        payload: expect.objectContaining({
          ruleName: "Critical Threats Alert",
          serverId: 1,
          matchCount: 1,
        }),
      }),
      expect.any(Object),
    );
  });

  it("creates SecurityIncident when serverId is omitted on environment scans", async () => {
    (prisma.securityAlertRule!.findMany as jest.Mock).mockResolvedValue([
      {
        id: BigInt(2),
        name: "Env High Alert",
        enabled: true,
        min_severity: "high",
        categories: [],
        server_ids: [],
        channel_ids: [],
        cooldown_minutes: 30,
        last_fired_at: null,
        create_incident: true,
      },
    ]);

    const findings: SecurityFinding[] = [
      {
        id: "2",
        severity: "high",
        category: "MALWARE",
        title: "Vulnerable plugin",
        description: "Outdated plugin",
      },
    ];

    const result = await service.evaluateFindings(undefined, 15, findings);
    expect(result.rulesTriggered).toBe(1);
    expect(prisma.securityIncident!.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          server_id: BigInt(99),
          summary: expect.stringContaining("environment #15"),
        }),
      }),
    );
    expect(notifQueue.add).toHaveBeenCalledWith(
      JOB_TYPES.NOTIFICATION_SEND,
      expect.objectContaining({
        eventType: "security.high_found",
        payload: expect.objectContaining({ environmentId: 15 }),
      }),
      expect.any(Object),
    );
  });
});
