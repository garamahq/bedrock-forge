import {
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { createHmac, timingSafeEqual } from "crypto";
import { SecurityRepository } from "./security.repository";
import { WatcherHeartbeatDto } from "./dto/watcher-heartbeat.dto";

const HEARTBEAT_STALE_MS = 15 * 60 * 1_000;

@Injectable()
export class SecurityWatcherService {
  constructor(private readonly repo: SecurityRepository) {}

  private getWatcherSecret(): string {
    return (
      process.env.ENCRYPTION_KEY ||
      process.env.JWT_SECRET ||
      "bedrock-forge-watcher-dev-secret"
    );
  }

  generateWatcherToken(serverId: number): string {
    return createHmac("sha256", this.getWatcherSecret())
      .update(`watcher:${serverId}`)
      .digest("hex");
  }

  verifyWatcherToken(serverId: number, token?: string): boolean {
    if (!token || typeof token !== "string") return false;
    const expected = this.generateWatcherToken(serverId);
    const actualBuf = Buffer.from(token.trim(), "utf8");
    const expectedBuf = Buffer.from(expected, "utf8");
    if (actualBuf.length !== expectedBuf.length) return false;
    return timingSafeEqual(actualBuf, expectedBuf);
  }

  async getWatcherOverview() {
    const [servers, watchers] = await Promise.all([
      this.repo.listServers(),
      this.repo.listSecurityWatchers(),
    ]);

    const watcherByServer = new Map<
      string,
      {
        enabled: boolean;
        mode: string;
        status: string;
        last_heartbeat: Date | null;
        last_event_at: Date | null;
        collector_version: string | null;
        watcher_errors: string[];
      }
    >();
    for (const w of watchers) {
      watcherByServer.set(w.server_id.toString(), w);
    }

    const now = Date.now();
    return servers.map(
      (s: {
        id: bigint;
        name: string;
        ip_address: string;
        status: string;
      }) => {
        const w = watcherByServer.get(s.id.toString());
        const lastHb = w?.last_heartbeat ?? null;
        const isStale =
          w?.mode === "agent" &&
          lastHb !== null &&
          now - new Date(lastHb).getTime() > HEARTBEAT_STALE_MS;

        let effectiveStatus = w?.status ?? "offline";
        if (w && !w.enabled) {
          effectiveStatus = "disabled";
        } else if (isStale) {
          effectiveStatus = "offline";
        }

        return {
          id: Number(s.id),
          name: s.name,
          ip_address: s.ip_address,
          status: s.status,
          enabled: w?.enabled ?? false,
          watcher_mode:
            w?.mode === "agent" ? "agent" : "agentless_polling",
          watcher_status: effectiveStatus,
          last_heartbeat: lastHb,
          last_event_at: w?.last_event_at ?? null,
          collector_version: w?.collector_version ?? null,
          watcher_errors: w?.watcher_errors ?? [],
        };
      },
    );
  }

  async recordHeartbeat(
    dto: WatcherHeartbeatDto,
    watcherToken?: string,
    hasAuthenticatedUser = false,
  ) {
    if (
      !hasAuthenticatedUser &&
      !this.verifyWatcherToken(dto.server_id, watcherToken)
    ) {
      throw new UnauthorizedException("Invalid or missing watcher token");
    }

    const server = await this.repo.findServerById(BigInt(dto.server_id));
    if (!server) {
      throw new NotFoundException(`Server ${dto.server_id} not found`);
    }

    const hasSuspiciousActivity =
      (dto.failed_logins_10m ?? 0) > 0 ||
      (dto.wp_login_hits_5m ?? 0) >= 30 ||
      (dto.exploit_probe_hits_5m ?? 0) >= 20 ||
      (dto.active_connections ?? 0) > 500;
    const saved = await this.repo.upsertSecurityWatcherHeartbeat(
      BigInt(dto.server_id),
      { hasSuspiciousActivity },
    );

    return {
      received: true,
      server_id: dto.server_id,
      status: saved.status,
      timestamp: saved.last_heartbeat ?? new Date(),
    };
  }

  getInstallScript(serverId: number, hostUrl?: string) {
    const baseUrl = hostUrl || "https://bedrock-forge.local";
    const token = this.generateWatcherToken(serverId);
    return `#!/usr/bin/env bash
# Bedrock Forge — Lightweight Security Watcher Installer
set -euo pipefail

SERVER_ID="${serverId}"
API_URL="${baseUrl}/api/security/watcher/heartbeat"
WATCHER_TOKEN="${token}"

echo "[*] Installing Bedrock Forge Security Watcher for Server ID: \${SERVER_ID}"

cat << 'EOF' > /usr/local/bin/bedrock-security-watcher
#!/usr/bin/env bash
while true; do
  FAILED_LOGINS=$(journalctl -u ssh -u sshd --since "10 min ago" 2>/dev/null | grep -i "Failed password" | wc -l || echo 0)
  CONNS=$(ss -t -a state established 2>/dev/null | wc -l || echo 0)
  WEB_LOGS=$(tail -n 400 /usr/local/lsws/logs/*access.log /home/*/logs/*.access_log /var/log/nginx/*access.log 2>/dev/null || true)
  WP_HITS=$(printf '%s\n' "$WEB_LOGS" | grep -cE 'POST /(wp-login\.php|xmlrpc\.php)' || echo 0)
  PROBES=$(printf '%s\n' "$WEB_LOGS" | grep -ciE '(\.env|\.git/config|\.sql|uploads/.*\.php|php2shell|wso\.php|alfa\.php|b374k)' || echo 0)

  curl -sf -X POST "${baseUrl}/api/security/watcher/heartbeat" \\
    -H "Content-Type: application/json" \\
    -H "X-Forge-Watcher-Token: ${token}" \\
    -d "{\\"server_id\\": ${serverId}, \\"failed_logins_10m\\": \${FAILED_LOGINS}, \\"active_connections\\": \${CONNS}, \\"wp_login_hits_5m\\": \${WP_HITS}, \\"exploit_probe_hits_5m\\": \${PROBES}}" || true

  sleep 60
done
EOF

chmod 700 /usr/local/bin/bedrock-security-watcher

cat << 'EOF' > /etc/systemd/system/bedrock-security-watcher.service
[Unit]
Description=Bedrock Forge Lightweight Security Watcher
After=network.target

[Service]
Type=simple
ExecStart=/usr/local/bin/bedrock-security-watcher
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now bedrock-security-watcher.service

echo "[+] Bedrock Forge Security Watcher installed and active."
`;
  }
}
