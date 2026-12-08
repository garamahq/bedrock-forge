/**
 * Lightweight HTTP smoke test for a WordPress site.
 *
 * Used before and after mutating operations (plugin updates, syncs) to detect
 * whether the operation broke the front-end. The check is intentionally
 * conservative: only a 5xx response, a network failure, or a known WordPress
 * fatal-error marker in the body is treated as "unhealthy". 3xx/4xx responses
 * (redirects, password-protected staging, maintenance pages) are considered
 * reachable so they never trigger an unnecessary rollback.
 */

export type SiteHealthFailureKind =
  | "http_5xx"
  | "fatal_marker"
  | "network"
  | "invalid_url"
  | "bootstrap_fatal";

export type HybridHealthSource = "external" | "ssh_loopback" | "wp_bootstrap";

export interface SiteHealthResult {
  healthy: boolean;
  url: string;
  status: number | null;
  durationMs: number;
  reason?: string;
  failureKind?: SiteHealthFailureKind;
}

export interface HybridHealthResult extends SiteHealthResult {
  source: HybridHealthSource;
}

export interface RemoteCommandExecutor {
  execute(
    cmd: string,
    opts?: { timeout?: number },
  ): Promise<{ code: number; stdout: string; stderr: string }>;
}

export interface SiteHealthOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_BODY_SCAN_BYTES = 256 * 1024;

/** Markers WordPress / PHP print when a request dies with a fatal error. */
export const FATAL_ERROR_MARKERS: readonly string[] = [
  "There has been a critical error on this website",
  "There has been a critical error on your website",
  "Error establishing a database connection",
  "<b>Fatal error</b>:",
  "PHP Fatal error:",
  "Parse error: syntax error",
];

export function findFatalMarker(body: string): string | null {
  for (const marker of FATAL_ERROR_MARKERS) {
    if (body.includes(marker)) return marker;
  }
  return null;
}

export function normaliseSiteUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    return null;
  }
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export async function checkSiteHealth(
  rawUrl: string,
  opts: SiteHealthOptions = {},
): Promise<SiteHealthResult> {
  const now = opts.now ?? Date.now;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const started = now();
  const url = normaliseSiteUrl(rawUrl);

  if (!url) {
    return {
      healthy: false,
      url: rawUrl,
      status: null,
      durationMs: 0,
      reason: "Invalid site URL",
      failureKind: "invalid_url",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  timer.unref?.();

  try {
    const res = await fetchImpl(url, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": "BedrockForge-HealthCheck/1.0",
        "Cache-Control": "no-cache",
      },
    });

    const body = (await res.text().catch(() => "")).slice(
      0,
      MAX_BODY_SCAN_BYTES,
    );
    const durationMs = now() - started;

    if (res.status >= 500) {
      return {
        healthy: false,
        url,
        status: res.status,
        durationMs,
        reason: `HTTP ${res.status}`,
        failureKind: "http_5xx",
      };
    }

    const marker = findFatalMarker(body);
    if (marker) {
      return {
        healthy: false,
        url,
        status: res.status,
        durationMs,
        reason: `Fatal error marker found: "${marker}"`,
        failureKind: "fatal_marker",
      };
    }

    return { healthy: true, url, status: res.status, durationMs };
  } catch (err) {
    const aborted = err instanceof Error && err.name === "AbortError";
    return {
      healthy: false,
      url,
      status: null,
      durationMs: now() - started,
      reason: aborted
        ? "Request timed out"
        : `Request failed: ${err instanceof Error ? err.message : String(err)}`,
      failureKind: "network",
    };
  } finally {
    clearTimeout(timer);
  }
}

const SAFE_LOOPBACK_HOST_RE = /^[a-z0-9.-]+$/i;

function quoteShellArg(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export async function probeRemoteHealthOverSsh(
  executor: RemoteCommandExecutor,
  rootPath: string,
  rawUrl: string,
  phpBin?: string | null,
): Promise<HybridHealthResult> {
  const started = Date.now();
  const cleanRoot = rootPath.replace(/\/+$/, "") || "/";
  const normalised = normaliseSiteUrl(rawUrl);

  let loopbackArg = "";
  let curlUrl = "";
  if (normalised) {
    try {
      const parsed = new URL(normalised);
      if (SAFE_LOOPBACK_HOST_RE.test(parsed.hostname)) {
        const port = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
        loopbackArg = `--resolve ${quoteShellArg(`${parsed.hostname}:${port}:127.0.0.1`)}`;
        curlUrl = quoteShellArg(parsed.toString());
      }
    } catch {
      // Ignore malformed URL for loopback probe
    }
  }

  const qRoot = quoteShellArg(cleanRoot);
  const validPhpBin =
    phpBin && /^\/[a-zA-Z0-9_.\/-]+$/.test(phpBin.trim())
      ? quoteShellArg(phpBin.trim())
      : "php";
  const autoloadCheck =
    `for af in ${qRoot}/vendor/autoload.php ${qRoot}/../vendor/autoload.php; do ` +
    `if [ -f "$af" ]; then ${validPhpBin} -r 'try { require $argv[1]; echo "AUTOLOAD_OK\\n"; } catch (Throwable $e) { echo "AUTOLOAD_FATAL:" . $e->getMessage() . "\\n"; }' "$af" 2>&1; break; fi; done`;

  const curlCmd =
    loopbackArg && curlUrl
      ? `command -v curl >/dev/null 2>&1 && curl -sk --max-time 8 ${loopbackArg} -w "\\nHTTP_STATUS=%{http_code}\\n" ${curlUrl} 2>/dev/null | tail -c 65536 || true`
      : "true";

  try {
    const res = await executor.execute(`${autoloadCheck}; ${curlCmd}`, {
      timeout: 15_000,
    });
    const stdout = res.stdout ?? "";
    const durationMs = Date.now() - started;

    const fatalMatch = stdout.match(/AUTOLOAD_FATAL:([^\r\n]+)/);
    if (fatalMatch) {
      return {
        healthy: false,
        url: normalised ?? rawUrl,
        status: null,
        durationMs,
        reason: `Autoloader bootstrap error: ${fatalMatch[1].trim()}`,
        failureKind: "bootstrap_fatal",
        source: "wp_bootstrap",
      };
    }
    if (
      stdout.includes("PHP Fatal error:") ||
      stdout.includes("Parse error: syntax error")
    ) {
      return {
        healthy: false,
        url: normalised ?? rawUrl,
        status: null,
        durationMs,
        reason: "PHP fatal error during autoload check",
        failureKind: "bootstrap_fatal",
        source: "wp_bootstrap",
      };
    }

    const statusMatch = stdout.match(/HTTP_STATUS=(\d{3})/);
    if (statusMatch) {
      const status = Number(statusMatch[1]);
      if (status >= 500) {
        return {
          healthy: false,
          url: normalised ?? rawUrl,
          status,
          durationMs,
          reason: `Loopback HTTP ${status}`,
          failureKind: "http_5xx",
          source: "ssh_loopback",
        };
      }
      if (status > 0) {
        const marker = findFatalMarker(stdout);
        if (marker) {
          return {
            healthy: false,
            url: normalised ?? rawUrl,
            status,
            durationMs,
            reason: `Loopback fatal error marker found: "${marker}"`,
            failureKind: "fatal_marker",
            source: "ssh_loopback",
          };
        }
        return {
          healthy: true,
          url: normalised ?? rawUrl,
          status,
          durationMs,
          source: "ssh_loopback",
        };
      }
    }

    return {
      healthy: true,
      url: normalised ?? rawUrl,
      status: null,
      durationMs,
      source: "wp_bootstrap",
    };
  } catch (err) {
    return {
      healthy: false,
      url: normalised ?? rawUrl,
      status: null,
      durationMs: Date.now() - started,
      reason: `SSH health probe error: ${err instanceof Error ? err.message : String(err)}`,
      failureKind: "network",
      source: "ssh_loopback",
    };
  }
}

export function shouldRollbackOnHealthDegradation(
  baseline: HybridHealthResult | null,
  post: HybridHealthResult | null,
): { rollback: boolean; reason?: string } {
  if (!post) {
    return { rollback: false };
  }
  if (post.failureKind === "bootstrap_fatal") {
    return {
      rollback: true,
      reason: post.reason ?? "Composer autoloader / PHP bootstrap failed",
    };
  }
  if (baseline && baseline.healthy && !post.healthy) {
    if (post.failureKind !== "network" || baseline.source === "external") {
      return {
        rollback: true,
        reason: post.reason ?? "Target site became unhealthy after update",
      };
    }
  }
  return { rollback: false };
}

export function describeHealth(result: SiteHealthResult): string {
  const status = result.status === null ? "no response" : `HTTP ${result.status}`;
  const base = `${result.url} → ${status} in ${result.durationMs}ms`;
  return result.reason ? `${base} (${result.reason})` : base;
}
