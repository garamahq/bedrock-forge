import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../../../prisma/prisma.service";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import {
  JOB_TYPES,
  QUEUES,
  type SecurityFindingCategory,
} from "@bedrock-forge/shared";

interface IncidentPattern {
  name: string;
  title: string;
  summary: string;
  severity: "critical" | "high" | "medium";
  confidence: "high" | "medium";
  requiredCategories: SecurityFindingCategory[];
  minMatches: number;
}

const CORRELATION_PATTERNS: IncidentPattern[] = [
  {
    name: "WEBSHELL_AND_RCE",
    title: "Webshell Backdoor & Remote Command Execution Threat",
    summary:
      "Multiple correlated signals indicate an active webshell or reverse shell backdoor coupled with anomalous process execution.",
    severity: "critical",
    confidence: "high",
    requiredCategories: [
      "MALWARE",
      "REVERSE_SHELL",
      "PROCESS_ANOMALY",
      "DELETED_EXECUTABLE",
      "SUSPICIOUS_FILES",
    ],
    minMatches: 2,
  },
  {
    name: "ROOT_PERSISTENCE_ESCALATION",
    title: "Privilege Escalation & Unauthorized Persistence Threat",
    summary:
      "Detected suspicious account modifications or rogue UID 0 / passwordless sudo combined with backdoor cron tasks or SSH keys.",
    severity: "critical",
    confidence: "high",
    requiredCategories: [
      "USERS",
      "CRON_JOBS",
      "AUTHORIZED_KEYS",
      "SUID_BINARIES",
      "WORLD_WRITABLE",
    ],
    minMatches: 2,
  },
  {
    name: "EXPOSED_DB_NO_FIREWALL",
    title: "Unprotected Database Service & Host Firewall Exposure",
    summary:
      "A sensitive database or cache service (MySQL, PostgreSQL, Redis) is listening on public interfaces while the host firewall is inactive or allowing open traffic.",
    severity: "high",
    confidence: "high",
    requiredCategories: ["LISTENING_PORTS", "FIREWALL"],
    minMatches: 2,
  },
  {
    name: "BRUTE_FORCE_INFILTRATION",
    title: "Brute Force Attack Storm & Authentication Exposure",
    summary:
      "Large spike in failed SSH logins detected while Fail2Ban is inactive or no defensive jails are operating.",
    severity: "high",
    confidence: "medium",
    requiredCategories: ["FAILED_LOGINS", "FAIL2BAN", "SSH_CONFIG"],
    minMatches: 2,
  },
  {
    name: "WP_COMPROMISE_AND_ADMIN_TAKEOVER",
    title: "WordPress Site Compromise & Administrative Takeover",
    summary:
      "Correlated WordPress malware, tampered files, or database manipulation detected alongside unauthorized admin accounts or exposed secrets.",
    severity: "critical",
    confidence: "high",
    requiredCategories: [
      "MALWARE",
      "SUSPICIOUS_FILES",
      "HTACCESS",
      "WP_USERS",
      "WP_DATABASE",
    ],
    minMatches: 2,
  },
  {
    name: "WP_EXPLOITABLE_CVE_AND_EXPOSURE",
    title: "Exploitable WordPress CVE Combined with Public Secret/Config Exposure",
    summary:
      "Active known CVEs in WordPress extensions/Composer coexist with publicly exposed sensitive files or weak administrative posture.",
    severity: "high",
    confidence: "high",
    requiredCategories: [
      "VULNERABLE_PLUGINS",
      "VULNERABLE_THEMES",
      "WORDPRESS_CORE",
      "COMPOSER_VULNERABILITIES",
      "VERSION_DISCLOSURE",
      "EXPOSED_BACKUPS",
    ],
    minMatches: 2,
  },
  {
    name: "PREDICTIVE_EXPLOIT_RECON_ON_VULNERABLE_HOST",
    title: "Predictive Alert: Active Reconnaissance / Brute-Force Targeting Vulnerable Host",
    summary:
      "Active SSH/web reconnaissance or brute-force probing is underway on a target with unpatched CVE vulnerabilities — patch or block immediately before exploitation.",
    severity: "critical",
    confidence: "high",
    requiredCategories: [
      "FAILED_LOGINS",
      "VULNERABLE_PLUGINS",
      "VULNERABLE_THEMES",
      "WORDPRESS_CORE",
      "CYBERPANEL",
    ],
    minMatches: 2,
  },
];

@Injectable()
export class SecurityIncidentCorrelationService {
  private readonly logger = new Logger(SecurityIncidentCorrelationService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(QUEUES.NOTIFICATIONS) private readonly notifQueue: Queue,
  ) {}

  async correlateServerIncidents(serverId: number) {
    this.logger.log(`Running incident correlation for server ${serverId}`);
    return this.correlateScope({ serverId });
  }

  async correlateEnvironmentIncidents(
    environmentId: number,
    serverId?: number,
    targetLabel?: string,
  ) {
    this.logger.log(
      `Running incident correlation for environment ${environmentId}`,
    );
    return this.correlateScope({ environmentId, serverId, targetLabel });
  }

  private async correlateScope(scope: {
    serverId?: number;
    environmentId?: number;
    targetLabel?: string;
  }) {
    const whereClause = scope.environmentId
      ? {
          environment_id: BigInt(scope.environmentId),
          status: { in: ["new", "investigating", "acknowledged"] as const },
          severity: { in: ["critical", "high", "medium"] as const },
        }
      : {
          server_id: BigInt(scope.serverId!),
          status: { in: ["new", "investigating", "acknowledged"] as const },
          severity: { in: ["critical", "high", "medium"] as const },
        };

    const rawFindings = await this.prisma.securityFinding.findMany({
      where: whereClause as Parameters<
        typeof this.prisma.securityFinding.findMany
      >[0] extends { where?: infer W }
        ? W
        : never,
    });

    const findings = rawFindings.filter(
      (f) => f.severity !== "info" && f.severity !== "low",
    );

    if (findings.length < 2) {
      return { incidentsCreated: 0, incidentsUpdated: 0 };
    }

    let createdCount = 0;
    let updatedCount = 0;
    const resolvedServerId = scope.serverId ? BigInt(scope.serverId) : null;

    for (const pattern of CORRELATION_PATTERNS) {
      const matchingFindings = findings.filter((f) =>
        pattern.requiredCategories.includes(
          f.category as SecurityFindingCategory,
        ),
      );

      const matchedCategories = new Set(matchingFindings.map((f) => f.category));
      if (matchedCategories.size < pattern.minMatches) continue;

      const scopedTitle = scope.targetLabel
        ? `${pattern.title} (${scope.targetLabel})`
        : pattern.title;

      const existingIncident = await this.prisma.securityIncident.findFirst({
        where: {
          ...(resolvedServerId ? { server_id: resolvedServerId } : {}),
          title: scopedTitle,
          status: { in: ["open", "investigating"] },
        },
      });

      if (existingIncident) {
        const unlinkedFindingIds = matchingFindings
          .filter(
            (f) => f.incident_id === null || f.incident_id !== existingIncident.id,
          )
          .map((f) => f.id);

        if (unlinkedFindingIds.length > 0) {
          await this.prisma.securityFinding.updateMany({
            where: { id: { in: unlinkedFindingIds } },
            data: { incident_id: existingIncident.id },
          });
          updatedCount++;
        }
      } else {
        const incident = await this.prisma.securityIncident.create({
          data: {
            server_id: resolvedServerId,
            title: scopedTitle,
            summary: `${pattern.summary} (Correlated from ${matchingFindings.length} distinct findings across ${matchedCategories.size} categories: ${Array.from(matchedCategories).join(", ")})`,
            severity: pattern.severity,
            confidence: pattern.confidence,
            status: "open",
          },
        });

        await this.prisma.securityFinding.updateMany({
          where: { id: { in: matchingFindings.map((f) => f.id) } },
          data: { incident_id: incident.id },
        });

        // Dispatch notification via canonical NOTIFICATION_SEND job contract
        try {
          await this.notifQueue.add(
            JOB_TYPES.NOTIFICATION_SEND,
            {
              eventType: "security.incident_detected",
              payload: {
                incidentId: Number(incident.id),
                ...(scope.serverId ? { serverId: scope.serverId } : {}),
                ...(scope.environmentId
                  ? { environmentId: scope.environmentId }
                  : {}),
                ...(scope.targetLabel ? { targetName: scope.targetLabel } : {}),
                title: scopedTitle,
                severity: pattern.severity,
                summary: incident.summary,
              },
            },
            { removeOnComplete: 100, removeOnFail: 100 },
          );
        } catch (err) {
          this.logger.warn(
            `Failed to dispatch notification for incident ${incident.id}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }

        createdCount++;
      }
    }

    return { incidentsCreated: createdCount, incidentsUpdated: updatedCount };
  }
}
