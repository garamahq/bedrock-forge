import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../../../prisma/prisma.service";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import {
  JOB_TYPES,
  QUEUES,
  SecurityFinding,
  SecuritySeverity,
} from "@bedrock-forge/shared";

const SEVERITY_WEIGHTS: Record<SecuritySeverity, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

@Injectable()
export class SecurityAlertRuleEngineService {
  private readonly logger = new Logger(SecurityAlertRuleEngineService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(QUEUES.NOTIFICATIONS) private readonly notifQueue: Queue,
  ) {}

  /**
   * Evaluates new or active findings against enabled SecurityAlertRules.
   */
  async evaluateFindings(
    serverId: number | undefined,
    environmentId: number | undefined,
    findings: SecurityFinding[],
  ) {
    if (findings.length === 0) return { rulesTriggered: 0 };

    const rules = await this.prisma.securityAlertRule.findMany({
      where: { enabled: true },
    });

    if (rules.length === 0) return { rulesTriggered: 0 };

    let triggeredCount = 0;
    const now = new Date();

    for (const rule of rules) {
      // 1. Check server filter
      if (
        rule.server_ids.length > 0 &&
        serverId &&
        !rule.server_ids.includes(BigInt(serverId))
      ) {
        continue;
      }

      // 2. Check cooldown
      if (rule.last_fired_at) {
        const cooldownMs = rule.cooldown_minutes * 60 * 1000;
        if (now.getTime() - rule.last_fired_at.getTime() < cooldownMs) {
          continue;
        }
      }

      // 3. Find matching findings
      const matchingFindings = findings.filter((f) => {
        // Check minimum severity
        if (rule.min_severity) {
          const ruleWeight = SEVERITY_WEIGHTS[rule.min_severity] || 0;
          const findingWeight = SEVERITY_WEIGHTS[f.severity] || 0;
          if (findingWeight < ruleWeight) return false;
        }

        // Check categories filter (empty means all)
        if (rule.categories.length > 0 && !rule.categories.includes(f.category)) {
          return false;
        }

        return true;
      });

      if (matchingFindings.length > 0) {
        // Trigger alert rule
        await this.prisma.securityAlertRule.update({
          where: { id: rule.id },
          data: { last_fired_at: now },
        });

        // If rule configured to create incident, create one (even for env-only scans)
        if (rule.create_incident && (serverId || environmentId)) {
          let resolvedServerId: bigint | null = serverId ? BigInt(serverId) : null;
          if (
            !resolvedServerId &&
            environmentId &&
            typeof this.prisma.environment?.findUnique === "function"
          ) {
            const env = await this.prisma.environment.findUnique({
              where: { id: BigInt(environmentId) },
              select: { server_id: true },
            });
            if (env?.server_id) {
              resolvedServerId = env.server_id;
            }
          }

          const scopeLabel = serverId
            ? `server #${serverId}`
            : `environment #${environmentId}`;
          await this.prisma.securityIncident.create({
            data: {
              server_id: resolvedServerId,
              title: `Alert Rule: ${rule.name}`,
              summary: `Triggered by ${matchingFindings.length} finding(s) on ${scopeLabel} matching alert rule "${rule.name}".`,
              severity: rule.min_severity ?? "high",
              confidence: "high",
              status: "open",
            },
          });
        }

        const summary = matchingFindings.reduce(
          (acc, f) => {
            acc[f.severity] = (acc[f.severity] ?? 0) + 1;
            return acc;
          },
          { critical: 0, high: 0, medium: 0, low: 0, info: 0 } as Record<
            SecuritySeverity,
            number
          >,
        );
        const eventType =
          summary.critical > 0
            ? "security.critical_found"
            : summary.high > 0
              ? "security.high_found"
              : "security.scan_completed";
        const targetChannelIds =
          Array.isArray(rule.channel_ids) && rule.channel_ids.length > 0
            ? rule.channel_ids.map((id) => Number(id))
            : undefined;

        // Dispatch notification via standard NOTIFICATION_SEND contract
        try {
          await this.notifQueue.add(
            JOB_TYPES.NOTIFICATION_SEND,
            {
              eventType,
              ...(targetChannelIds ? { targetChannelIds } : {}),
              payload: {
                ruleId: Number(rule.id),
                ruleName: rule.name,
                serverId,
                environmentId,
                matchCount: matchingFindings.length,
                summary,
                findings: matchingFindings.slice(0, 5).map((f) => ({
                  title: f.title,
                  severity: f.severity,
                  category: f.category,
                })),
              },
            },
            { removeOnComplete: 100, removeOnFail: 100 },
          );
        } catch (err) {
          this.logger.warn(
            `Failed to enqueue notification for rule ${rule.id}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }

        triggeredCount++;
      }
    }

    return { rulesTriggered: triggeredCount };
  }
}
