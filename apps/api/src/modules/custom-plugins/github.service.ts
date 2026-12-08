import { Injectable, Logger } from "@nestjs/common";
import { SettingsService } from "../settings/settings.service";

const GITHUB_TOKEN_KEY = "GITHUB_API_TOKEN";

export function normalizeGithubRepoUrlInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed)) {
    return `https://github.com/${trimmed.replace(/\.git$/i, "")}.git`;
  }
  const httpsMatch = trimmed.match(
    /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i,
  );
  if (httpsMatch) {
    return `https://github.com/${httpsMatch[1]}.git`;
  }
  return trimmed;
}

export interface RepoReleaseInspection {
  latestVersion: string | null;
  hasToken: boolean;
  error: string | null;
}

@Injectable()
export class GithubService {
  private readonly logger = new Logger(GithubService.name);

  constructor(private readonly settings: SettingsService) {}

  /**
   * Inspects a GitHub repository for its latest release tag / tag / plugin header
   * and returns structured status including whether auth failed on a private repo.
   */
  async inspectRepoRelease(
    repoUrl: string,
    repoPath: string = ".",
    type: string = "plugin",
    slug?: string,
  ): Promise<RepoReleaseInspection> {
    const normalized = normalizeGithubRepoUrlInput(repoUrl);
    const parsed = this.parseGithubRepo(normalized);
    const token = await this.getToken();
    const hasToken = Boolean(token);
    if (!parsed) {
      return {
        latestVersion: null,
        hasToken,
        error: "Invalid GitHub repository URL or owner/repo format.",
      };
    }

    const { owner, repo } = parsed;
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "bedrock-forge",
    };
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }

    try {
      const releaseRes = await fetch(
        `https://api.github.com/repos/${owner}/${repo}/releases/latest`,
        { headers, signal: AbortSignal.timeout(15_000) },
      );
      if (releaseRes.ok) {
        const data = (await releaseRes.json()) as { tag_name?: string };
        if (data.tag_name) {
          return { latestVersion: data.tag_name, hasToken, error: null };
        }
      } else if (releaseRes.status === 401 || releaseRes.status === 403) {
        return {
          latestVersion: null,
          hasToken,
          error: hasToken
            ? `GitHub authentication failed (HTTP ${releaseRes.status}). Check your token permissions.`
            : "GitHub rate limit or private repository access denied. Configure a GitHub Token.",
        };
      }

      const tagsRes = await fetch(
        `https://api.github.com/repos/${owner}/${repo}/tags?per_page=1`,
        { headers, signal: AbortSignal.timeout(15_000) },
      );
      if (tagsRes.ok) {
        const tags = (await tagsRes.json()) as { name?: string }[];
        if (Array.isArray(tags) && tags.length > 0 && tags[0].name) {
          return { latestVersion: tags[0].name, hasToken, error: null };
        }
      } else if (tagsRes.status === 404 && !hasToken) {
        return {
          latestVersion: null,
          hasToken,
          error:
            "Repository not found publicly. If this is a private repository, add a GitHub Token in Settings → Integrations → GitHub.",
        };
      } else if (tagsRes.status === 404) {
        return {
          latestVersion: null,
          hasToken,
          error: "Repository not found or token lacks Contents access.",
        };
      }

      const fallbackVersion = await this.scanRepoVersionHeader(
        owner,
        repo,
        repoPath,
        type,
        slug,
        headers,
      );
      if (fallbackVersion) {
        return { latestVersion: fallbackVersion, hasToken, error: null };
      }

      return {
        latestVersion: null,
        hasToken,
        error: "No published GitHub Releases or tags found yet.",
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`GitHub API call failed for ${owner}/${repo}: ${msg}`);
      return {
        latestVersion: null,
        hasToken,
        error: `GitHub API error: ${msg}`,
      };
    }
  }

  /**
   * Returns the latest release tag for a GitHub repository.
   * Tries /releases/latest first; falls back to /tags if no releases exist.
   * If no releases/tags exist, scans repo files for a version comment header.
   * Returns null if the repo is unreachable, rate-limited, or has no tags/version.
   */
  async getLatestTag(
    repoUrl: string,
    repoPath: string = ".",
    type: string = "plugin",
    slug?: string,
  ): Promise<string | null> {
    const result = await this.inspectRepoRelease(
      repoUrl,
      repoPath,
      type,
      slug,
    );
    return result.latestVersion;
  }

  private async scanRepoVersionHeader(
    owner: string,
    repo: string,
    repoPath: string,
    type: string,
    slug: string | undefined,
    headers: Record<string, string>,
  ): Promise<string | null> {
    try {
      const cleanPath =
        repoPath === "." || repoPath === "./"
          ? ""
          : repoPath.replace(/^\/|\/$/g, "");
      const contentsUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${cleanPath}`;
      const contentsRes = await fetch(contentsUrl, { headers });
      if (!contentsRes.ok) return null;
      const items = (await contentsRes.json()) as {
        name: string;
        type: string;
        path: string;
      }[];
      if (!Array.isArray(items)) return null;

      let fileCandidates: string[] = [];
      if (type === "theme") {
        const styleCss = items.find(
          (item) =>
            item.name.toLowerCase() === "style.css" && item.type === "file",
        );
        if (styleCss) fileCandidates.push(styleCss.path);
      } else {
        if (slug) {
          const mainPhp = items.find(
            (item) =>
              item.type === "file" &&
              (item.name.toLowerCase() === `${slug.toLowerCase()}.php` ||
                item.name.toLowerCase() ===
                  `${slug.toLowerCase()}-plugin.php`),
          );
          if (mainPhp) fileCandidates.push(mainPhp.path);
        }
        const phpFiles = items
          .filter(
            (item) =>
              item.type === "file" &&
              item.name.toLowerCase().endsWith(".php") &&
              !fileCandidates.includes(item.path),
          )
          .map((item) => item.path);
        fileCandidates = fileCandidates.concat(phpFiles);
      }

      for (const filePath of fileCandidates.slice(0, 3)) {
        try {
          const fileRes = await fetch(
            `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}`,
            { headers },
          );
          if (fileRes.ok) {
            const fileData = (await fileRes.json()) as {
              content?: string;
              encoding?: string;
            };
            if (fileData.content && fileData.encoding === "base64") {
              const fileContent = Buffer.from(
                fileData.content,
                "base64",
              ).toString("utf-8");
              const versionMatch = fileContent.match(
                /Version\s*:\s*([0-9a-zA-Z.-]+)/i,
              );
              if (versionMatch && versionMatch[1]) {
                return versionMatch[1].trim();
              }
            }
          }
        } catch (fileErr) {
          this.logger.warn(
            `Failed to fetch file content for ${filePath}: ${fileErr instanceof Error ? fileErr.message : String(fileErr)}`,
          );
        }
      }
    } catch {
      // Ignore fallback scan failure
    }
    return null;
  }

  private parseGithubRepo(url: string): { owner: string; repo: string } | null {
    // SSH: git@github.com:owner/repo.git
    const sshMatch = url.match(/^git@github\.com:([^/]+)\/([^/]+?)(?:\.git)?$/);
    if (sshMatch) return { owner: sshMatch[1], repo: sshMatch[2] };

    // HTTPS: https://github.com/owner/repo[.git]
    const httpsMatch = url.match(
      /^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?$/,
    );
    if (httpsMatch) return { owner: httpsMatch[1], repo: httpsMatch[2] };

    return null;
  }

  private async getToken(): Promise<string | null> {
    try {
      return await this.settings.getDecrypted(GITHUB_TOKEN_KEY);
    } catch {
      return null;
    }
  }
}
