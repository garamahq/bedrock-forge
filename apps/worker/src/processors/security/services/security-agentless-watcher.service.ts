import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../../../prisma/prisma.service";
import { SshKeyService } from "../../../services/ssh-key.service";
import { createRemoteExecutor } from "@bedrock-forge/remote-executor";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import { QUEUES, JOB_TYPES, SecurityFinding } from "@bedrock-forge/shared";
import { makeFinding } from "../scoring";
import { FindingDeduplicationService } from "./finding-deduplication.service";
import { SecurityAlertRuleEngineService } from "./security-alert-rule-engine.service";
import { SecurityIncidentCorrelationService } from "./security-incident-correlation.service";
import type { Server } from "@prisma/client";

const CROSS_SERVER_SPRAY_WINDOW_MS = 15 * 60_000;

@Injectable()
export class SecurityAgentlessWatcherService {
  private readonly logger = new Logger(SecurityAgentlessWatcherService.name);
  /** Tracks recent external attacker IPs across servers: ip -> Map<serverId, { serverName, count, seenAt }> */
  private readonly recentAttackerSightings = new Map<
    string,
    Map<number, { serverName: string; count: number; seenAt: number }>
  >();
  /** Tracks previous 10m failure baseline per server for velocity surge prediction */
  private readonly previousFailedCounts = new Map<number, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly sshKey: SshKeyService,
    private readonly findingDedup: FindingDeduplicationService,
    private readonly alertRuleEngine: SecurityAlertRuleEngineService,
    private readonly incidentCorrelation: SecurityIncidentCorrelationService,
    @InjectQueue(QUEUES.NOTIFICATIONS) private readonly notifQueue: Queue,
  ) {}

  /**
   * Evaluates all servers for watcher health or executes agentless polling.
   */
  async checkServersWatcherHealth() {
    this.logger.debug("Checking server security watcher health and agentless polling...");

    // Detect stale agent-mode watchers and emit watcher_offline transition alerts
    if (typeof this.prisma.securityWatcher?.findMany === "function") {
      try {
        const staleCutoff = new Date(Date.now() - 15 * 60 * 1_000);
        const staleAgents = await this.prisma.securityWatcher.findMany({
          where: {
            enabled: true,
            mode: "agent",
            status: { in: ["online", "degraded"] },
            last_heartbeat: { lt: staleCutoff },
          },
          include: { server: true },
        });
        for (const watcher of staleAgents) {
          await this.prisma.securityWatcher.update({
            where: { id: watcher.id },
            data: { status: "offline" },
          });
          await this.notifQueue.add(
            JOB_TYPES.NOTIFICATION_SEND,
            {
              eventType: "security.watcher_offline",
              payload: {
                serverId: Number(watcher.server_id),
                serverName: watcher.server?.name,
                serverIp: watcher.server?.ip_address,
                lastHeartbeat: watcher.last_heartbeat?.toISOString() ?? null,
              },
            },
            { removeOnComplete: 100, removeOnFail: 100 },
          );
        }
      } catch (err) {
        this.logger.warn(
          `Stale watcher heartbeat evaluation failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    const servers = await this.prisma.server.findMany({
      where: { status: "online" },
    });

    for (const server of servers) {
      try {
        await this.pollServer(server);
      } catch (err) {
        this.logger.warn(
          `Failed watcher check on server ${server.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    await this.evaluateCrossServerAttackCampaigns();
  }

  private recordAttackerIp(
    ip: string,
    serverId: number,
    serverName: string,
    count: number,
  ): void {
    const now = Date.now();
    const byServer = this.recentAttackerSightings.get(ip) ?? new Map();
    byServer.set(serverId, { serverName, count, seenAt: now });
    this.recentAttackerSightings.set(ip, byServer);
  }

  /**
   * Proactive Attack Prediction Layer: detects external IPs simultaneously
   * spraying SSH/web probes across >= 2 managed servers within 15 minutes.
   */
  private async evaluateCrossServerAttackCampaigns(): Promise<void> {
    const now = Date.now();
    const cutoff = now - CROSS_SERVER_SPRAY_WINDOW_MS;
    const coordinatedAttackers: Array<{
      ip: string;
      targets: Array<{ serverId: number; serverName: string; count: number }>;
    }> = [];

    for (const [ip, byServer] of this.recentAttackerSightings.entries()) {
      for (const [sid, entry] of byServer.entries()) {
        if (entry.seenAt < cutoff) {
          byServer.delete(sid);
        }
      }
      if (byServer.size === 0) {
        this.recentAttackerSightings.delete(ip);
        continue;
      }
      if (byServer.size >= 2) {
        coordinatedAttackers.push({
          ip,
          targets: Array.from(byServer.entries()).map(([serverId, e]) => ({
            serverId,
            serverName: e.serverName,
            count: e.count,
          })),
        });
      }
    }

    for (const campaign of coordinatedAttackers) {
      const targetNames = campaign.targets.map((t) => t.serverName);
      for (const t of campaign.targets) {
        const predictiveFinding = makeFinding(
          "critical",
          "FAILED_LOGINS",
          `Predictive alert: Cross-server attack spray from ${campaign.ip} across ${campaign.targets.length} servers`,
          `Attacker IP ${campaign.ip} is actively probing multiple managed servers simultaneously (${targetNames.join(", ")}). Block across all fleet firewalls before lateral compromise.`,
          {
            resource: campaign.ip,
            remediation: `Block ${campaign.ip} across all managed servers via Fail2Ban / firewalld / UFW immediately.`,
            metadata: {
              predictive: true,
              attacker_ip: campaign.ip,
              targeted_servers: targetNames,
            },
          },
        );
        await this.findingDedup.upsertFindings({
          serverId: t.serverId,
          findings: [predictiveFinding],
          scannerVersion: "watcher-predictive-2.0",
        });
        await this.incidentCorrelation.correlateServerIncidents(t.serverId);
      }

      await this.notifQueue
        .add(
          JOB_TYPES.NOTIFICATION_SEND,
          {
            eventType: "security.attack_detected",
            payload: {
              attackerIp: campaign.ip,
              cooldownMinutes: 30,
              timestamp: new Date(now).toISOString(),
              attacks: [
                {
                  type: "batch_pattern",
                  title: `Cross-Server Attack Spray (${campaign.ip})`,
                  count: campaign.targets.length,
                  targets: targetNames,
                },
              ],
            },
          },
          { removeOnComplete: 100, removeOnFail: 100 },
        )
        .catch(() => {});
    }
  }

  private async pollServer(server: Server) {
    const serverId = Number(server.id);

    // Rapid agentless check
    const sshConfig = await this.sshKey.getSshConfig(server);
    const exec = createRemoteExecutor(sshConfig);

    const findings: SecurityFinding[] = [];

    // 1. Rapid check: Failed SSH logins in last 10m
    const { stdout: authLog } = await exec.execute(
      `journalctl -u ssh -u sshd --since "10 min ago" 2>/dev/null | grep -i "Failed password" | wc -l || true`,
      { timeout: 10_000 },
    );
    const failedLogins = parseInt(authLog.trim(), 10) || 0;
    const prevFailed = this.previousFailedCounts.get(serverId) ?? 0;
    this.previousFailedCounts.set(serverId, failedLogins);
    const isVelocitySurge =
      prevFailed >= 5 && failedLogins >= prevFailed * 3 && failedLogins >= 15;

    if (failedLogins >= 20 || isVelocitySurge) {
      findings.push(
        makeFinding(
          isVelocitySurge && failedLogins >= 30 ? "critical" : "high",
          "FAILED_LOGINS",
          isVelocitySurge
            ? `Predictive brute-force velocity surge on ${server.name} (${prevFailed} → ${failedLogins} failed logins/10m)`
            : `High volume of failed SSH logins detected (${failedLogins} in last 10m)`,
          `Possible active brute-force attack underway on ${server.name}.`,
          {
            metadata: {
              count: failedLogins,
              previous_count: prevFailed,
              velocity_surge: isVelocitySurge,
            },
          },
        ),
      );
    }

    // 1b. Proactive Web Reconnaissance & Attacker IP Correlation (SSH + Web access logs)
    const { stdout: reconRaw } = await exec.execute(
      [
        "echo '===SSH_IPS==='",
        `journalctl -u ssh -u sshd --since "10 min ago" 2>/dev/null | grep -E 'Failed password|Invalid user|maximum authentication attempts|Disconnected from authenticating user' | grep -oE 'from ([0-9]{1,3}\\.){3}[0-9]{1,3}' | awk '{print $2}' | sort | uniq -c | sort -nr | head -5 || true`,
        "echo '===WEB_RECON==='",
        `LOGS=$(ls /usr/local/lsws/logs/*access.log /home/*/logs/*.access_log /var/log/nginx/*access.log 2>/dev/null | head -20); ` +
          `if [ -n "$LOGS" ]; then ` +
          `RECENT_RE=$(for m in $(seq 0 10); do date -d "$m min ago" "+%d/%b/%Y:%H:%M" 2>/dev/null; done | paste -sd'|' -); ` +
          `SAMPLE=$(tail -n 300 $LOGS 2>/dev/null || true); ` +
          `if [ -n "$RECENT_RE" ]; then SAMPLE=$(printf '%s\\n' "$SAMPLE" | grep -E "$RECENT_RE" || true); fi; ` +
          `PROBE_RE='(GET|POST|HEAD) /[^ ]*(\\.env|\\.git/config|\\.sql\\b|uploads/.*\\.php|php2shell|wso\\.php|alfa\\.php|b374k|wp-config\\.php~)'; ` +
          `WP_BF=$(printf '%s\\n' "$SAMPLE" | grep -cE 'POST /(wp-login\\.php|xmlrpc\\.php)' || true); ` +
          `EXP_PR=$(printf '%s\\n' "$SAMPLE" | grep -ciE "$PROBE_RE" || true); ` +
          `TOP_WEB_IP=$(printf '%s\\n' "$SAMPLE" | grep -iE "(POST /(wp-login\\.php|xmlrpc\\.php)|$PROBE_RE)" | grep -oE '^([0-9]{1,3}\\.){3}[0-9]{1,3}' | sort | uniq -c | sort -nr | head -3 || true); ` +
          `printf 'COUNTS:%s:%s\\n%s\\n' "$WP_BF" "$EXP_PR" "$TOP_WEB_IP"; ` +
          `fi`,
      ].join("; "),
      { timeout: 10_000 },
    );

    if (reconRaw.trim()) {
      const ipMatches = reconRaw.matchAll(/(\d+)\s+((?:\d{1,3}\.){3}\d{1,3})/g);
      for (const m of ipMatches) {
        const cnt = parseInt(m[1], 10);
        const ip = m[2];
        const isPrivate =
          ip.startsWith("127.") ||
          ip.startsWith("10.") ||
          ip.startsWith("192.168.") ||
          /^172\.(1[6-9]|2\d|3[01])\./.test(ip);
        if (cnt >= 5 && !isPrivate) {
          this.recordAttackerIp(ip, serverId, server.name, cnt);
        }
      }

      const countsMatch = reconRaw.match(/COUNTS:(\d+):(\d+)/);
      if (countsMatch) {
        const wpBruteHits = parseInt(countsMatch[1], 10) || 0;
        const exploitProbes = parseInt(countsMatch[2], 10) || 0;
        if (exploitProbes >= 25 || wpBruteHits >= 40) {
          findings.push(
            makeFinding(
              exploitProbes >= 50 ? "high" : "medium",
              "FAILED_LOGINS",
              "Predictive web exploit reconnaissance wave detected",
              `Elevated pre-exploit scanning detected in the last 10 minutes on ${server.name} (wp-login/xmlrpc: ${wpBruteHits}, exploit probes: ${exploitProbes}).`,
              {
                remediation:
                  "Verify vulnerable plugins are patched immediately and review top probing IPs in Fail2Ban / Cloudflare WAF.",
                metadata: {
                  predictive: true,
                  window_minutes: 10,
                  wp_login_hits: wpBruteHits,
                  exploit_probe_hits: exploitProbes,
                },
              },
            ),
          );
        }
      }
    }

    // 2. Rapid check: Rogue processes running in /tmp
    const { stdout: tmpProcs } = await exec.execute(
      `ls -l /proc/[0-9]*/exe 2>/dev/null | grep -E "/tmp|/var/tmp|/dev/shm" | awk '{print $NF}' || true`,
      { timeout: 10_000 },
    );
    const tmpExecutables = tmpProcs
      .trim()
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);

    if (tmpExecutables.length > 0) {
      findings.push(
        makeFinding(
          "critical",
          "PROCESS_ANOMALY",
          `Suspicious process running from temporary directory: ${tmpExecutables[0]}`,
          `Processes executing out of /tmp or /dev/shm are standard indicators of dropped malware or botnet miners.`,
          {
            remediation: `Inspect and terminate PID executing from /tmp`,
            resource: tmpExecutables[0],
            remediation_available: true,
            remediation_type: "QUARANTINE_FILE",
          },
        ),
      );
    }

    // Upsert any findings detected during rapid watcher poll
    if (findings.length > 0) {
      await this.findingDedup.upsertFindings({
        serverId,
        findings,
        scannerVersion: "watcher-1.0",
      });

      await this.alertRuleEngine.evaluateFindings(serverId, undefined, findings);
      await this.incidentCorrelation.correlateServerIncidents(serverId);
    }
  }
}
