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

export interface SiteHealthResult {
  healthy: boolean;
  url: string;
  status: number | null;
  durationMs: number;
  reason?: string;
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
    };
  } finally {
    clearTimeout(timer);
  }
}

export function describeHealth(result: SiteHealthResult): string {
  const status = result.status === null ? "no response" : `HTTP ${result.status}`;
  const base = `${result.url} → ${status} in ${result.durationMs}ms`;
  return result.reason ? `${base} (${result.reason})` : base;
}
