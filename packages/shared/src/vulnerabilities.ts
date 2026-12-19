export interface VulnerabilityInfo {
  fixed_in: string;
  cve: string;
  title: string;
}

export interface VulnerabilityMatch {
  id: string;
  cve: string | null;
  title: string;
  severity: "critical" | "high" | "medium" | "low";
  cvssScore: number | null;
  fixedIn: string | null;
  unfixed: boolean;
  unauthenticated: boolean;
  source: "wpvulnerability" | "wpscan" | "osv" | "local-cve-db";
  referenceUrl: string | null;
}

export interface WpScanTokenStatusResult {
  valid: boolean;
  status: "active" | "quota_exhausted" | "invalid";
  plan: string | null;
  requestsRemaining: number | null;
  requestsLimit: number | null;
  httpStatus: number | null;
  error: string | null;
}

export interface WpOrgPluginHealthResult {
  slug: string;
  existsOnWpOrg: boolean;
  closed: boolean;
  closedReason: string | null;
  closedDescription: string | null;
  lastUpdated: string | null;
  abandonedMonths: number | null;
  isAbandoned: boolean;
}

/**
 * Curated offline fallback signatures for high-impact WordPress & CyberPanel CVEs
 * when an environment has no internet connectivity.
 */
export const KNOWN_VULNERABILITIES: Record<string, VulnerabilityInfo> = {
  "wp-file-manager": {
    fixed_in: "6.9",
    cve: "CVE-2020-25213",
    title: "Unauthenticated Remote Code Execution (RCE)",
  },
  "contact-form-7": {
    fixed_in: "5.3.2",
    cve: "CVE-2020-35489",
    title: "Unrestricted File Upload Bypass",
  },
  elementor: {
    fixed_in: "3.6.0",
    cve: "CVE-2022-1329",
    title: "Authenticated Remote Code Execution",
  },
  "litespeed-cache": {
    fixed_in: "6.5.0.1",
    cve: "CVE-2024-44000",
    title: "Unauthenticated Account Takeover / Privilege Escalation",
  },
  "really-simple-ssl": {
    fixed_in: "9.1.2",
    cve: "CVE-2024-10924",
    title: "Unauthenticated Authentication Bypass",
  },
  duplicator: {
    fixed_in: "1.5.7.1",
    cve: "CVE-2023-6114",
    title: "Unauthenticated Sensitive Backup Disclosure",
  },
};

function normalizeVersionTokens(raw: string): {
  nums: number[];
  preRelease: string | null;
} {
  const cleaned = raw.trim().replace(/^[vV]/, "");
  const [numericPart, ...rest] = cleaned.split(/[-+~_]/);
  const nums = (numericPart || "0").split(".").map((seg) => {
    const match = seg.match(/^\d+/);
    return match ? Number.parseInt(match[0], 10) : 0;
  });
  const preRelease = rest.length > 0 ? rest.join("-").toLowerCase() : null;
  return { nums, preRelease };
}

/**
 * Compares two WordPress / SemVer version strings (supports 2/3/4+ segments and pre-releases).
 * Returns -1 if a < b, 0 if a === b, 1 if a > b.
 */
export function compareWpVersions(a: string, b: string): number {
  const va = normalizeVersionTokens(a);
  const vb = normalizeVersionTokens(b);
  const maxLen = Math.max(va.nums.length, vb.nums.length);

  for (let i = 0; i < maxLen; i++) {
    const na = va.nums[i] ?? 0;
    const nb = vb.nums[i] ?? 0;
    if (na < nb) return -1;
    if (na > nb) return 1;
  }

  // Same numeric core: a pre-release (e.g. 6.4.3-rc1) is older than stable 6.4.3
  if (va.preRelease && !vb.preRelease) return -1;
  if (!va.preRelease && vb.preRelease) return 1;
  if (va.preRelease && vb.preRelease && va.preRelease !== vb.preRelease) {
    return va.preRelease < vb.preRelease ? -1 : 1;
  }
  return 0;
}

export function isVulnerable(current: string, fixed: string): boolean {
  if (!current || !fixed) return false;
  return compareWpVersions(current, fixed) < 0;
}

export function checkPluginVulnerability(
  slug: string,
  version: string,
): VulnerabilityInfo | null {
  const vuln = KNOWN_VULNERABILITIES[slug];
  if (vuln && isVulnerable(version, vuln.fixed_in)) {
    return vuln;
  }
  return null;
}

export interface WpVulnOperator {
  min_version?: string | null;
  min_operator?: string | null;
  max_version?: string | null;
  max_operator?: string | null;
  unfixed?: string | number | boolean | null;
}

/**
 * Evaluates WPVulnerability version range operators accurately (`lt`, `le`, `gt`, `ge`, `eq`),
 * avoiding false positives on older branches (via `min_version`) and missed CVEs on `le` bounds.
 */
export function matchesWpvulnOperator(
  installedVersion: string,
  op?: WpVulnOperator | null,
): boolean {
  if (!installedVersion || !installedVersion.trim()) return false;
  if (!op) return false;

  if (op.min_version) {
    const cmpMin = compareWpVersions(installedVersion, op.min_version);
    const minOp = (op.min_operator ?? "ge").toLowerCase();
    if (minOp === "gt" && cmpMin <= 0) return false;
    if ((minOp === "ge" || minOp === "gte") && cmpMin < 0) return false;
    if (minOp === "eq" && cmpMin !== 0) return false;
  }

  if (op.max_version) {
    const cmpMax = compareWpVersions(installedVersion, op.max_version);
    const maxOp = (op.max_operator ?? "lt").toLowerCase();
    if (maxOp === "lt" && cmpMax >= 0) return false;
    if ((maxOp === "le" || maxOp === "lte") && cmpMax > 0) return false;
    if (maxOp === "eq" && cmpMax !== 0) return false;
    return true;
  }

  return op.unfixed === "1" || op.unfixed === 1 || op.unfixed === true;
}

export function classifyCvssSeverity(
  score: number | null | undefined,
  titleHint = "",
): "critical" | "high" | "medium" | "low" {
  if (typeof score === "number" && Number.isFinite(score)) {
    if (score >= 9.0) return "critical";
    if (score >= 7.0) return "high";
    if (score >= 4.0) return "medium";
    return "low";
  }
  const lower = titleHint.toLowerCase();
  if (
    lower.includes("remote code execution") ||
    lower.includes("rce") ||
    lower.includes("authentication bypass") ||
    lower.includes("privilege escalation") ||
    lower.includes("arbitrary file upload") ||
    lower.includes("sql injection") ||
    lower.includes("sqli")
  ) {
    return lower.includes("unauth") ? "critical" : "high";
  }
  if (lower.includes("xss") || lower.includes("ssrf") || lower.includes("csrf")) {
    return "medium";
  }
  return "medium";
}

function extractCveFromSources(
  sources?: Array<{ id?: string; name?: string; link?: string }>,
): { cve: string | null; referenceUrl: string | null } {
  if (!Array.isArray(sources)) return { cve: null, referenceUrl: null };
  let cve: string | null = null;
  let referenceUrl: string | null = null;
  for (const s of sources) {
    const candidate = `${s.id ?? ""} ${s.name ?? ""}`;
    const match = candidate.match(/CVE-\d{4}-\d{4,7}/i);
    if (match && !cve) cve = match[0].toUpperCase();
    if (!referenceUrl && typeof s.link === "string" && /^https?:\/\//i.test(s.link)) {
      referenceUrl = s.link;
    }
  }
  return { cve, referenceUrl };
}

/**
 * Queries the free WPVulnerability API (Core, Plugins, Themes, PHP) with bounded timeout.
 */
export async function queryWpVulnerabilityFeed(
  kind: "plugin" | "theme" | "core" | "php",
  target: string,
  installedVersion: string,
  timeoutMs = 5_000,
): Promise<VulnerabilityMatch[]> {
  const cleanTarget = target.trim();
  if (!cleanTarget || !installedVersion.trim()) return [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(
      `https://www.wpvulnerability.net/${kind}/${encodeURIComponent(cleanTarget)}/`,
      {
        headers: {
          Accept: "application/json",
          "User-Agent": "BedrockForge-SecurityScanner/1.0",
        },
        signal: controller.signal,
      },
    );
    if (!res.ok) return [];

    const body = (await res.json()) as {
      data?: {
        vulnerability?: Array<{
          uuid?: string;
          name?: string;
          operator?: WpVulnOperator;
          source?: Array<{ id?: string; name?: string; link?: string }>;
          impact?: {
            cvss?: { score?: string | number; severity?: string };
          };
        }>;
      };
    };

    const rawList = body.data?.vulnerability ?? [];
    const matches: VulnerabilityMatch[] = [];

    for (const v of rawList) {
      if (!matchesWpvulnOperator(installedVersion, v.operator)) continue;
      const rawScore = v.impact?.cvss?.score;
      const cvssScore =
        rawScore !== undefined && rawScore !== null && !Number.isNaN(Number(rawScore))
          ? Number(rawScore)
          : null;
      const title = v.name?.trim() || `${cleanTarget} security vulnerability`;
      const { cve, referenceUrl } = extractCveFromSources(v.source);
      const maxOp = (v.operator?.max_operator ?? "lt").toLowerCase();
      const unfixed =
        v.operator?.unfixed === "1" ||
        v.operator?.unfixed === 1 ||
        v.operator?.unfixed === true;
      const fixedIn =
        !unfixed && maxOp === "lt" && v.operator?.max_version
          ? v.operator.max_version
          : null;

      matches.push({
        id: cve ?? v.uuid ?? `wpvuln:${kind}:${cleanTarget}:${title.slice(0, 40)}`,
        cve,
        title,
        severity: classifyCvssSeverity(cvssScore, title),
        cvssScore,
        fixedIn,
        unfixed,
        unauthenticated: /unauth/i.test(title),
        source: "wpvulnerability",
        referenceUrl,
      });
    }

    return matches;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export interface WpScanQueryOutcome {
  matches: VulnerabilityMatch[];
  authInvalid: boolean;
  quotaExhausted: boolean;
  requestsRemaining: number | null;
}

/**
 * Queries WPScan API v3 (Plugins, Themes, WordPress Core) when an API key is configured.
 * Gracefully reports `authInvalid` (401/403) and `quotaExhausted` (429) without throwing.
 */
export async function queryWpScanFeed(
  kind: "plugins" | "themes" | "wordpresses",
  target: string,
  installedVersion: string,
  apiToken: string,
  timeoutMs = 5_000,
): Promise<WpScanQueryOutcome> {
  const token = apiToken.trim();
  const cleanTarget =
    kind === "wordpresses" ? target.replace(/\./g, "") : target.trim();
  if (!token || !cleanTarget || !installedVersion.trim()) {
    return {
      matches: [],
      authInvalid: false,
      quotaExhausted: false,
      requestsRemaining: null,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(
      `https://wpscan.com/api/v3/${kind}/${encodeURIComponent(cleanTarget)}`,
      {
        headers: {
          Authorization: `Token token=${token}`,
          Accept: "application/json",
          "User-Agent": "BedrockForge-SecurityScanner/1.0",
        },
        signal: controller.signal,
      },
    );

    const remainingHeader = res.headers.get("x-ratelimit-remaining");
    const requestsRemaining =
      remainingHeader !== null && /^\d+$/.test(remainingHeader)
        ? Number.parseInt(remainingHeader, 10)
        : null;

    if (res.status === 401 || res.status === 403) {
      return {
        matches: [],
        authInvalid: true,
        quotaExhausted: false,
        requestsRemaining: 0,
      };
    }
    if (res.status === 429) {
      return {
        matches: [],
        authInvalid: false,
        quotaExhausted: true,
        requestsRemaining: 0,
      };
    }
    if (!res.ok) {
      return {
        matches: [],
        authInvalid: false,
        quotaExhausted: false,
        requestsRemaining,
      };
    }

    const body = (await res.json()) as Record<
      string,
      {
        vulnerabilities?: Array<{
          id?: string;
          title?: string;
          fixed_in?: string | null;
          cvss?: { score?: string | number };
          references?: {
            cve?: string[];
            url?: string[];
          };
        }>;
      }
    >;

    const entry = body[target] ?? body[cleanTarget] ?? Object.values(body)[0];
    const vulns = entry?.vulnerabilities ?? [];
    const matches: VulnerabilityMatch[] = [];

    for (const v of vulns) {
      const isAffected =
        !v.fixed_in || compareWpVersions(installedVersion, v.fixed_in) < 0;
      if (!isAffected) continue;

      const rawScore = v.cvss?.score;
      const cvssScore =
        rawScore !== undefined && rawScore !== null && !Number.isNaN(Number(rawScore))
          ? Number(rawScore)
          : null;
      const rawCve = v.references?.cve?.[0];
      const cve = rawCve
        ? rawCve.toUpperCase().startsWith("CVE-")
          ? rawCve.toUpperCase()
          : `CVE-${rawCve}`
        : null;
      const title = v.title?.trim() || `${target} vulnerability`;

      matches.push({
        id: cve ?? v.id ?? `wpscan:${kind}:${cleanTarget}:${title.slice(0, 40)}`,
        cve,
        title,
        severity: classifyCvssSeverity(cvssScore, title),
        cvssScore,
        fixedIn: v.fixed_in ?? null,
        unfixed: !v.fixed_in,
        unauthenticated: /unauth/i.test(title),
        source: "wpscan",
        referenceUrl: v.references?.url?.[0] ?? (v.id ? `https://wpscan.com/vulnerability/${v.id}` : null),
      });
    }

    return {
      matches,
      authInvalid: false,
      quotaExhausted: false,
      requestsRemaining,
    };
  } catch {
    return {
      matches: [],
      authInvalid: false,
      quotaExhausted: false,
      requestsRemaining: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Checks WPScan API v3 token validity and remaining daily quota via `/api/v3/status`
 * (which does not consume daily request credits).
 */
export async function checkWpScanTokenStatus(
  apiToken: string,
  timeoutMs = 6_000,
): Promise<WpScanTokenStatusResult> {
  const token = apiToken.trim();
  if (!token) {
    return {
      valid: false,
      status: "invalid",
      plan: null,
      requestsRemaining: null,
      requestsLimit: null,
      httpStatus: null,
      error: "API token is empty",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch("https://wpscan.com/api/v3/status", {
      headers: {
        Authorization: `Token token=${token}`,
        Accept: "application/json",
        "User-Agent": "BedrockForge-SecurityScanner/1.0",
      },
      signal: controller.signal,
    });

    if (res.status === 401 || res.status === 403) {
      return {
        valid: false,
        status: "invalid",
        plan: null,
        requestsRemaining: 0,
        requestsLimit: null,
        httpStatus: res.status,
        error: "Invalid, revoked, or expired WPScan API token",
      };
    }

    if (res.status === 429) {
      return {
        valid: true,
        status: "quota_exhausted",
        plan: null,
        requestsRemaining: 0,
        requestsLimit: null,
        httpStatus: 429,
        error: "WPScan daily API request quota exhausted",
      };
    }

    if (!res.ok) {
      return {
        valid: false,
        status: "invalid",
        plan: null,
        requestsRemaining: null,
        requestsLimit: null,
        httpStatus: res.status,
        error: `WPScan status endpoint returned HTTP ${res.status}`,
      };
    }

    const data = (await res.json()) as {
      plan?: string;
      requests_remaining?: number;
      requests_limit?: number;
      limit?: number;
    };

    const remaining =
      typeof data.requests_remaining === "number" ? data.requests_remaining : null;
    const limit =
      typeof data.requests_limit === "number"
        ? data.requests_limit
        : typeof data.limit === "number"
          ? data.limit
          : data.plan === "free"
            ? 25
            : null;
    const exhausted = remaining !== null && remaining === 0;

    return {
      valid: true,
      status: exhausted ? "quota_exhausted" : "active",
      plan: typeof data.plan === "string" ? data.plan : null,
      requestsRemaining: remaining,
      requestsLimit: limit,
      httpStatus: res.status,
      error: exhausted ? "Daily WPScan quota reached (0 remaining today)" : null,
    };
  } catch (err) {
    return {
      valid: false,
      status: "invalid",
      plan: null,
      requestsRemaining: null,
      requestsLimit: null,
      httpStatus: null,
      error: err instanceof Error ? err.message : "Failed to reach WPScan API",
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Deduplicates vulnerability matches returned across WPVulnerability, WPScan, and local DB,
 * preferring the richest record (with CVE, CVSS score, and fixedIn).
 */
export function mergeVulnerabilityMatches(
  ...lists: VulnerabilityMatch[][]
): VulnerabilityMatch[] {
  const byKey = new Map<string, VulnerabilityMatch>();

  for (const list of lists) {
    for (const item of list) {
      const key = (item.cve ?? item.title.toLowerCase().trim()).toUpperCase();
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, item);
        continue;
      }
      // Prefer record with higher fidelity (wpscan/cvss/fixedIn)
      const preferNew =
        (existing.cvssScore === null && item.cvssScore !== null) ||
        (existing.fixedIn === null && item.fixedIn !== null) ||
        (existing.cve === null && item.cve !== null);
      if (preferNew) {
        byKey.set(key, {
          ...existing,
          ...item,
          cve: item.cve ?? existing.cve,
          cvssScore: item.cvssScore ?? existing.cvssScore,
          fixedIn: item.fixedIn ?? existing.fixedIn,
          referenceUrl: item.referenceUrl ?? existing.referenceUrl,
        });
      }
    }
  }

  return Array.from(byKey.values());
}

/**
 * Checks WordPress.org Plugin API to detect plugins permanently closed due to security
 * issues or abandoned (> 24 months without updates). Zero SSH load — runs in Forge Worker.
 */
export async function checkWpOrgPluginHealth(
  slug: string,
  timeoutMs = 4_500,
): Promise<WpOrgPluginHealthResult | null> {
  const cleanSlug = slug.trim();
  if (!cleanSlug) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(
      `https://api.wordpress.org/plugins/info/1.2/?action=plugin_information&request[slug]=${encodeURIComponent(cleanSlug)}`,
      {
        headers: {
          Accept: "application/json",
          "User-Agent": "BedrockForge-SecurityScanner/1.0",
        },
        signal: controller.signal,
      },
    );

    if (!res.ok && res.status !== 404) return null;
    const data = (await res.json().catch(() => null)) as {
      error?: string;
      closed?: boolean;
      closed_date?: string;
      reason?: string;
      reason_text?: string;
      description?: string;
      last_updated?: string;
    } | null;

    if (!data) return null;

    if (data.closed === true || data.error === "closed") {
      return {
        slug: cleanSlug,
        existsOnWpOrg: true,
        closed: true,
        closedReason: data.reason ?? "closed",
        closedDescription:
          data.reason_text ??
          "Closed on WordPress.org repository (potentially due to unpatched security vulnerability or guideline violation).",
        lastUpdated: data.closed_date ?? null,
        abandonedMonths: null,
        isAbandoned: true,
      };
    }

    if (data.error) {
      // Custom / commercial / private plugin not hosted on WordPress.org
      return {
        slug: cleanSlug,
        existsOnWpOrg: false,
        closed: false,
        closedReason: null,
        closedDescription: null,
        lastUpdated: null,
        abandonedMonths: null,
        isAbandoned: false,
      };
    }

    let abandonedMonths: number | null = null;
    if (typeof data.last_updated === "string") {
      const parsedDate = new Date(data.last_updated.replace(" GMT", "Z"));
      if (!Number.isNaN(parsedDate.getTime())) {
        const diffMs = Date.now() - parsedDate.getTime();
        abandonedMonths = Math.floor(diffMs / (30.44 * 24 * 3600_000));
      }
    }

    return {
      slug: cleanSlug,
      existsOnWpOrg: true,
      closed: false,
      closedReason: null,
      closedDescription: null,
      lastUpdated: data.last_updated ?? null,
      abandonedMonths,
      isAbandoned: abandonedMonths !== null && abandonedMonths >= 24,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface ComposerPackageLockEntry {
  name: string;
  version: string;
}

export interface ComposerVulnerabilityResult {
  packageName: string;
  installedVersion: string;
  matches: VulnerabilityMatch[];
}

/**
 * Queries OSV.dev Batch API for Packagist dependencies read from a Bedrock `composer.lock`
 * file — zero `composer` execution, zero memory/CPU load on the remote WordPress server!
 */
export async function queryOsvComposerPackages(
  packages: ComposerPackageLockEntry[],
  timeoutMs = 7_000,
): Promise<ComposerVulnerabilityResult[]> {
  const cleanPkgs = packages
    .map((p) => ({
      name: p.name.trim(),
      version: p.version.trim().replace(/^[vV]/, ""),
    }))
    .filter(
      (p) =>
        p.name.includes("/") &&
        !p.name.startsWith("wpackagist-plugin/") &&
        !p.name.startsWith("wpackagist-theme/") &&
        /^\d+\./.test(p.version),
    )
    .slice(0, 250);

  if (cleanPkgs.length === 0) return [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch("https://api.osv.dev/v1/querybatch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "BedrockForge-SecurityScanner/1.0",
      },
      body: JSON.stringify({
        queries: cleanPkgs.map((pkg) => ({
          version: pkg.version,
          package: { name: pkg.name, ecosystem: "Packagist" },
        })),
      }),
      signal: controller.signal,
    });

    if (!res.ok) return [];

    const batch = (await res.json()) as {
      results?: Array<{
        vulns?: Array<{
          id?: string;
          summary?: string;
          aliases?: string[];
          database_specific?: { severity?: string };
        }>;
      }>;
    };

    const results: ComposerVulnerabilityResult[] = [];
    const batchResults = batch.results ?? [];

    for (let i = 0; i < cleanPkgs.length; i++) {
      const vulns = batchResults[i]?.vulns ?? [];
      if (vulns.length === 0) continue;

      const pkg = cleanPkgs[i];
      const matches: VulnerabilityMatch[] = vulns.map((v) => {
        const cve =
          v.aliases?.find((a) => /^CVE-\d{4}-\d+/i.test(a))?.toUpperCase() ??
          (v.id && /^CVE-/i.test(v.id) ? v.id.toUpperCase() : null);
        const rawSev = (v.database_specific?.severity ?? "").toLowerCase();
        const title =
          v.summary?.trim() ||
          `Known vulnerability ${v.id ?? ""} in ${pkg.name}`;
        const severity: VulnerabilityMatch["severity"] =
          rawSev === "critical"
            ? "critical"
            : rawSev === "high"
              ? "high"
              : rawSev === "low"
                ? "low"
                : classifyCvssSeverity(null, title);

        return {
          id: cve ?? v.id ?? `osv:${pkg.name}:${pkg.version}`,
          cve,
          title,
          severity,
          cvssScore: null,
          fixedIn: null,
          unfixed: false,
          unauthenticated: /unauth/i.test(title),
          source: "osv",
          referenceUrl: v.id ? `https://osv.dev/vulnerability/${v.id}` : null,
        };
      });

      results.push({
        packageName: pkg.name,
        installedVersion: pkg.version,
        matches,
      });
    }

    return results;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
