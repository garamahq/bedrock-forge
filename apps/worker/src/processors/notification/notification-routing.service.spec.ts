import { NotificationRoutingService } from "./notification-routing.service";
import { NotificationProcessor } from "./notification.processor";
import { PrismaService } from "../../prisma/prisma.service";
import { EncryptionService } from "../../encryption/encryption.service";
import { JOB_TYPES } from "@bedrock-forge/shared";
import * as ssrf from "@bedrock-forge/shared/ssrf";

function makePrisma() {
  return {
    notificationChannel: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    notificationLog: {
      create: jest.fn().mockResolvedValue({}),
    },
    user: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    userNotification: {
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    environment: {
      findUnique: jest.fn().mockResolvedValue({ project_id: BigInt(10) }),
    },
    maintenanceWindow: {
      count: jest.fn().mockResolvedValue(0),
    },
  };
}

describe("NotificationRoutingService & NotificationProcessor", () => {
  let prisma: ReturnType<typeof makePrisma>;
  let routing: NotificationRoutingService;
  let encryption: { decrypt: jest.Mock };
  let processor: NotificationProcessor;

  beforeEach(() => {
    prisma = makePrisma();
    routing = new NotificationRoutingService(prisma as unknown as PrismaService);
    encryption = {
      decrypt: jest.fn().mockReturnValue("https://discord.com/api/webhooks/123/abc"),
    };
    processor = new NotificationProcessor(
      prisma as unknown as PrismaService,
      encryption as unknown as EncryptionService,
      routing,
    );
  });

  it("suppresses alerts during an active MaintenanceWindow", async () => {
    prisma.maintenanceWindow.count.mockResolvedValue(1);

    const decision = await routing.evaluate("backup.failed", {
      environmentId: 5,
      error: "timeout",
    });

    expect(decision.deliver).toBe(false);
    expect(decision.suppressedReason).toBe("maintenance_window");
  });

  it("throttles repeated failures within cooldown and emits a single OPEN -> RESOLVED recovery notice", async () => {
    const t0 = 1_700_000_000_000;

    const first = await routing.evaluate(
      "backup.failed",
      { environmentId: 12, cooldownMinutes: 15 },
      t0,
    );
    expect(first.deliver).toBe(true);
    expect(first.isRecovery).toBe(false);

    const repeated = await routing.evaluate(
      "backup.failed",
      { environmentId: 12, cooldownMinutes: 15 },
      t0 + 5 * 60_000,
    );
    expect(repeated.deliver).toBe(false);
    expect(repeated.suppressedReason).toBe("cooldown");

    const resolved = await routing.evaluate(
      "backup.completed",
      { environmentId: 12 },
      t0 + 6 * 60_000,
    );
    expect(resolved.deliver).toBe(true);
    expect(resolved.isRecovery).toBe(true);

    const secondCompleted = await routing.evaluate(
      "backup.completed",
      { environmentId: 12 },
      t0 + 7 * 60_000,
    );
    expect(secondCompleted.deliver).toBe(true);
    expect(secondCompleted.isRecovery).toBe(false);
  });

  it("routes medium/low events to Daily Digest when digest mode is enabled and flushes via NOTIFICATION_DIGEST", async () => {
    const spy = jest
      .spyOn(ssrf, "postSafeWebhook")
      .mockResolvedValue({ ok: true, status: 204, text: async () => "" } as Response);

    prisma.notificationChannel.findMany.mockResolvedValue([
      {
        id: BigInt(9),
        name: "ops-discord",
        type: "discord",
        slack_bot_token_enc: null,
        slack_channel_id: null,
        google_chat_webhook_url_enc: null,
        webhook_url_enc: "enc-discord-url",
        active: true,
        events: ["plugin-scan.completed", "report.weekly"],
      },
    ]);

    await processor.process({
      name: JOB_TYPES.NOTIFICATION_SEND,
      data: {
        eventType: "plugin-scan.completed",
        payload: { environmentId: 3, pluginCount: 14, routingMode: "digest" },
      },
    } as never);

    expect(spy).not.toHaveBeenCalled();

    await processor.process({
      name: JOB_TYPES.NOTIFICATION_DIGEST,
      data: { eventType: "report.weekly", payload: {} },
    } as never);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(
      "https://discord.com/api/webhooks/123/abc",
      expect.objectContaining({
        body: expect.stringContaining("Daily Digest (1 event)"),
      }),
    );

    spy.mockRestore();
  });

  it("delivers strictly to targetChannelIds when specified", async () => {
    const spy = jest
      .spyOn(ssrf, "postSafeWebhook")
      .mockResolvedValue({ ok: true, status: 204, text: async () => "" } as Response);

    prisma.notificationChannel.findMany.mockResolvedValue([
      {
        id: BigInt(4),
        name: "sec-discord",
        type: "discord",
        slack_bot_token_enc: null,
        slack_channel_id: null,
        google_chat_webhook_url_enc: null,
        webhook_url_enc: "enc-discord-url",
        active: true,
        events: [],
      },
    ]);

    await processor.process({
      name: JOB_TYPES.NOTIFICATION_SEND,
      data: {
        eventType: "security.critical_found",
        targetChannelIds: [4, 7],
        payload: { serverId: 1, score: 35, summary: { critical: 2 } },
      },
    } as never);

    expect(prisma.notificationChannel.findMany).toHaveBeenCalledWith({
      where: {
        active: true,
        id: { in: [BigInt(4), BigInt(7)] },
      },
    });
    expect(spy).toHaveBeenCalledTimes(1);

    spy.mockRestore();
  });

  it("deduplicates repeated cross-server security.attack_detected alerts by attackerIp within cooldown", async () => {
    const t0 = 1_700_000_000_000;

    const first = await routing.evaluate(
      "security.attack_detected",
      { attackerIp: "203.0.113.55", cooldownMinutes: 30 },
      t0,
    );
    expect(first.deliver).toBe(true);
    expect(first.resourceKey).toBe("security-attack:ip:203.0.113.55");

    const repeated = await routing.evaluate(
      "security.attack_detected",
      { attackerIp: "203.0.113.55", cooldownMinutes: 30 },
      t0 + 5 * 60_000,
    );
    expect(repeated.deliver).toBe(false);
    expect(repeated.suppressedReason).toBe("cooldown");

    const otherIp = await routing.evaluate(
      "security.attack_detected",
      { attackerIp: "198.51.100.77", cooldownMinutes: 30 },
      t0 + 5 * 60_000,
    );
    expect(otherIp.deliver).toBe(true);
  });
});
