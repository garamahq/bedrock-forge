import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { SettingsRepository } from "../settings.repository";
import { EncryptionService } from "../../../common/encryption/encryption.service";

const GITHUB_TOKEN_KEY = "GITHUB_API_TOKEN";

export interface GithubConfigResponse {
  configured: boolean;
  hasToken: boolean;
  tokenPreview: string | null;
}

@Injectable()
export class GithubSettingsService {
  private readonly logger = new Logger(GithubSettingsService.name);

  constructor(
    private readonly repo: SettingsRepository,
    private readonly enc: EncryptionService,
    private readonly config: ConfigService,
  ) {}

  async getGithubConfig(): Promise<GithubConfigResponse> {
    const setting = await this.repo.findByKey(GITHUB_TOKEN_KEY);
    const envToken = this.config.get<string>(GITHUB_TOKEN_KEY);

    const hasStored = !!setting?.value;
    const hasEnv = !!envToken;
    const hasToken = hasStored || hasEnv;

    let tokenPreview: string | null = null;
    if (hasStored) {
      try {
        const decrypted = this.enc.decrypt(setting!.value);
        tokenPreview = maskTokenPreview(decrypted);
      } catch {
        tokenPreview = maskTokenPreview(setting!.value);
      }
    } else if (hasEnv) {
      tokenPreview = maskTokenPreview(envToken!);
    }

    return {
      configured: hasToken,
      hasToken,
      tokenPreview,
    };
  }

  async getGithubReadiness(): Promise<{ configured: boolean }> {
    const setting = await this.repo.findByKey(GITHUB_TOKEN_KEY);
    const envToken = this.config.get<string>(GITHUB_TOKEN_KEY);
    return {
      configured: Boolean(setting?.value || envToken),
    };
  }

  async setGithubToken(token: string): Promise<void> {
    const encrypted = this.enc.encrypt(token.trim());
    await this.repo.upsert(GITHUB_TOKEN_KEY, encrypted);
    this.logger.log("GitHub API token updated");
  }

  async deleteGithubToken(): Promise<void> {
    await this.repo.delete(GITHUB_TOKEN_KEY);
    this.logger.log("GitHub API token removed");
  }

  async testGithubConnection(): Promise<{
    success: boolean;
    message: string;
    data?: { login?: string; name?: string | null };
  }> {
    const setting = await this.repo.findByKey(GITHUB_TOKEN_KEY);
    let token = this.config.get<string>(GITHUB_TOKEN_KEY) ?? null;

    if (setting?.value) {
      try {
        token = this.enc.decrypt(setting.value);
      } catch {
        token = setting.value;
      }
    }

    if (!token) {
      return {
        success: false,
        message: "No GitHub personal access token is configured.",
      };
    }

    try {
      const res = await fetch("https://api.github.com/user", {
        headers: {
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "bedrock-forge",
          Authorization: `Bearer ${token}`,
        },
        signal: AbortSignal.timeout(15_000),
      });
      const json = (await res.json().catch(() => null)) as {
        login?: string;
        name?: string | null;
        message?: string;
      } | null;

      if (!res.ok) {
        return {
          success: false,
          message: `GitHub authentication failed (HTTP ${res.status}): ${json?.message ?? res.statusText}`,
        };
      }

      return {
        success: true,
        message: `Connected to GitHub as @${json?.login ?? "unknown"}`,
        data: { login: json?.login, name: json?.name ?? null },
      };
    } catch (err) {
      return {
        success: false,
        message: `GitHub connection test failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}

function maskTokenPreview(token: string): string {
  const clean = token.trim();
  if (clean.length <= 8) return "****";
  return `${clean.slice(0, 4)}...${clean.slice(-4)}`;
}
