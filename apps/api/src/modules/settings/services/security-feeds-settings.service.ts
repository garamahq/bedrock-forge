import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  checkWpScanTokenStatus,
  queryWpVulnerabilityFeed,
  type SecurityFeedsConfigResponse,
} from "@bedrock-forge/shared";
import { SettingsRepository } from "../settings.repository";
import { EncryptionService } from "../../../common/encryption/encryption.service";
import { SetSecurityFeedsSettingsDto } from "../dto/security-feeds-settings.dto";

interface StoredWpscanStatusSnapshot {
  status: "active" | "quota_exhausted" | "invalid";
  plan: string | null;
  requestsRemaining: number | null;
  requestsLimit: number | null;
  lastCheckedAt: string;
  lastError: string | null;
}

const EXPIRING_SOON_DAYS = 7;

@Injectable()
export class SecurityFeedsSettingsService {
  private readonly logger = new Logger(SecurityFeedsSettingsService.name);

  constructor(
    private readonly repo: SettingsRepository,
    private readonly enc: EncryptionService,
    private readonly config: ConfigService,
  ) {}

  private maskToken(raw: string): string {
    const trimmed = raw.trim();
    if (trimmed.length <= 8) return "••••••••";
    return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
  }

  private computeDaysRemaining(isoDate: string | null): number | null {
    if (!isoDate) return null;
    const target = new Date(isoDate);
    if (Number.isNaN(target.getTime())) return null;
    return Math.ceil((target.getTime() - Date.now()) / (24 * 3600_000));
  }

  async getSecurityFeedsConfig(): Promise<SecurityFeedsConfigResponse> {
    const [
      tokenRow,
      expiresRow,
      wpvulnRow,
      osvRow,
      snapshotRow,
    ] = await Promise.all([
      this.repo.findByKey("wpscan_api_token"),
      this.repo.findByKey("wpscan_key_expires_at"),
      this.repo.findByKey("wpvuln_enabled"),
      this.repo.findByKey("osv_composer_enabled"),
      this.repo.findByKey("wpscan_status_snapshot"),
    ]);

    const envToken = this.config.get<string>("WPSCAN_API_TOKEN")?.trim() || "";
    const hasStoredToken = Boolean(tokenRow?.value);
    const hasEnvToken = Boolean(envToken);
    const hasWpscanKey = hasStoredToken || hasEnvToken;

    let wpscanKeyPreview: string | null = null;
    if (hasStoredToken) {
      try {
        wpscanKeyPreview = this.maskToken(this.enc.decrypt(tokenRow!.value));
      } catch {
        wpscanKeyPreview = "••••••••";
      }
    } else if (hasEnvToken) {
      wpscanKeyPreview = this.maskToken(envToken);
    }

    const wpscanKeyExpiresAt = expiresRow?.value?.trim() || null;
    const wpscanKeyDaysRemaining = this.computeDaysRemaining(wpscanKeyExpiresAt);

    let snapshot: StoredWpscanStatusSnapshot | null = null;
    if (snapshotRow?.value) {
      try {
        snapshot = JSON.parse(snapshotRow.value) as StoredWpscanStatusSnapshot;
      } catch {
        snapshot = null;
      }
    }

    let wpscanStatus: SecurityFeedsConfigResponse["wpscanStatus"] =
      "unconfigured";
    if (hasWpscanKey) {
      if (wpscanKeyDaysRemaining !== null && wpscanKeyDaysRemaining <= 0) {
        wpscanStatus = "expired";
      } else if (snapshot?.status === "invalid") {
        wpscanStatus = "invalid";
      } else if (snapshot?.status === "quota_exhausted") {
        wpscanStatus = "quota_exhausted";
      } else if (
        wpscanKeyDaysRemaining !== null &&
        wpscanKeyDaysRemaining <= EXPIRING_SOON_DAYS
      ) {
        wpscanStatus = "expiring_soon";
      } else {
        wpscanStatus = "active";
      }
    }

    return {
      wpvulnEnabled: wpvulnRow?.value ? wpvulnRow.value !== "false" : true,
      osvComposerEnabled: osvRow?.value ? osvRow.value !== "false" : true,
      hasWpscanKey,
      wpscanKeySource: hasStoredToken
        ? "database"
        : hasEnvToken
          ? "env"
          : "none",
      wpscanKeyPreview,
      wpscanKeyExpiresAt,
      wpscanKeyDaysRemaining,
      wpscanStatus,
      wpscanPlan: snapshot?.plan ?? null,
      wpscanRequestsRemaining: snapshot?.requestsRemaining ?? null,
      wpscanRequestsLimit: snapshot?.requestsLimit ?? null,
      wpscanLastCheckedAt: snapshot?.lastCheckedAt ?? null,
      wpscanLastError: snapshot?.lastError ?? null,
    };
  }

  async setSecurityFeedsConfig(
    dto: SetSecurityFeedsSettingsDto,
  ): Promise<SecurityFeedsConfigResponse> {
    if (dto.wpscanApiToken !== undefined && dto.wpscanApiToken.trim() !== "") {
      const cleanToken = dto.wpscanApiToken.trim();
      const probe = await checkWpScanTokenStatus(cleanToken);
      if (probe.status === "invalid") {
        throw new BadRequestException(
          `WPScan API token was rejected (${probe.error ?? "401/403 Unauthorized"}). Your previous configuration was kept intact.`,
        );
      }
      const encrypted = this.enc.encrypt(cleanToken);
      await this.repo.upsert("wpscan_api_token", encrypted);
      // Clear previous warning/status snapshot after verified token rotation
      await this.repo.delete("wpscan_warning_last_sent_at").catch(() => {});
      const snapshot: StoredWpscanStatusSnapshot = {
        status: probe.status,
        plan: probe.plan,
        requestsRemaining: probe.requestsRemaining,
        requestsLimit: probe.requestsLimit,
        lastCheckedAt: new Date().toISOString(),
        lastError: probe.error,
      };
      await this.repo.upsert(
        "wpscan_status_snapshot",
        JSON.stringify(snapshot),
      );
      this.logger.log("WPScan API token rotated/updated");
    }

    if (dto.clearWpscanKeyExpiresAt) {
      await this.repo.delete("wpscan_key_expires_at").catch(() => {});
    } else if (dto.wpscanKeyExpiresAt !== undefined) {
      await this.repo.upsert(
        "wpscan_key_expires_at",
        new Date(dto.wpscanKeyExpiresAt).toISOString(),
      );
    }

    if (dto.wpvulnEnabled !== undefined) {
      await this.repo.upsert("wpvuln_enabled", String(dto.wpvulnEnabled));
    }

    if (dto.osvComposerEnabled !== undefined) {
      await this.repo.upsert(
        "osv_composer_enabled",
        String(dto.osvComposerEnabled),
      );
    }

    return this.getSecurityFeedsConfig();
  }

  async deleteWpscanKey(): Promise<void> {
    await Promise.all([
      this.repo.delete("wpscan_api_token").catch(() => {}),
      this.repo.delete("wpscan_key_expires_at").catch(() => {}),
      this.repo.delete("wpscan_status_snapshot").catch(() => {}),
      this.repo.delete("wpscan_warning_last_sent_at").catch(() => {}),
    ]);
    this.logger.log("Stored WPScan API token removed");
  }

  async testSecurityFeeds(): Promise<{
    success: boolean;
    message: string;
    wpvulnReachable: boolean;
    config: SecurityFeedsConfigResponse;
  }> {
    // 1. Test WPVulnerability public feed reachability
    let wpvulnReachable = false;
    try {
      await queryWpVulnerabilityFeed("core", "6.7", "6.7", 5_000);
      wpvulnReachable = true;
    } catch {
      wpvulnReachable = false;
    }

    // 2. Test WPScan token if configured
    const tokenRow = await this.repo.findByKey("wpscan_api_token");
    let activeToken = this.config.get<string>("WPSCAN_API_TOKEN")?.trim() || "";
    if (tokenRow?.value) {
      try {
        activeToken = this.enc.decrypt(tokenRow.value);
      } catch {
        activeToken = "";
      }
    }

    if (!activeToken) {
      const config = await this.getSecurityFeedsConfig();
      return {
        success: wpvulnReachable,
        wpvulnReachable,
        message: wpvulnReachable
          ? "WPVulnerability free feed is online. Add a WPScan API key anytime for enriched commercial plugin telemetry."
          : "Could not reach WPVulnerability feed.",
        config,
      };
    }

    const probe = await checkWpScanTokenStatus(activeToken);
    const snapshot: StoredWpscanStatusSnapshot = {
      status: probe.status,
      plan: probe.plan,
      requestsRemaining: probe.requestsRemaining,
      requestsLimit: probe.requestsLimit,
      lastCheckedAt: new Date().toISOString(),
      lastError: probe.error,
    };
    await this.repo.upsert("wpscan_status_snapshot", JSON.stringify(snapshot));

    const config = await this.getSecurityFeedsConfig();
    const quotaText =
      probe.requestsRemaining !== null
        ? probe.requestsRemaining < 0
          ? "Unlimited quota"
          : `${probe.requestsRemaining}${probe.requestsLimit ? `/${probe.requestsLimit}` : ""} requests remaining today`
        : "Quota verified";

    return {
      success: probe.valid,
      wpvulnReachable,
      message: probe.valid
        ? `WPScan key verified (${probe.plan ?? "standard"} plan · ${quotaText}). WPVulnerability baseline feed is also active.`
        : `WPScan verification failed: ${probe.error ?? "Invalid token"}. WPVulnerability fallback remains active.`,
      config,
    };
  }
}
