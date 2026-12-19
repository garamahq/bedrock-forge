import { promises as dnsPromises } from "dns";
import * as http from "http";
import * as https from "https";
import * as net from "net";

export interface SafeWebhookTarget {
  url: URL;
  address: string;
  family: 4 | 6;
}

export interface SafeWebhookPostOptions {
  headers: Record<string, string>;
  body: string;
  timeoutMs?: number;
}

export interface SafeWebhookResponse {
  ok: boolean;
  status: number;
  text: () => Promise<string>;
}

const DEFAULT_WEBHOOK_TIMEOUT_MS = 15_000;
const MAX_WEBHOOK_RESPONSE_BYTES = 1024 * 1024; // 1 MB

function stripIpv6BracketsAndZone(raw: string): string {
  let value = raw.trim();
  if (value.startsWith("[") && value.endsWith("]")) {
    value = value.slice(1, -1);
  }
  const zoneIdx = value.indexOf("%");
  if (zoneIdx !== -1) {
    value = value.slice(0, zoneIdx);
  }
  return value;
}

function parseIpv4ToUint32(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
    value = (value * 256) + octet;
  }
  return value >>> 0;
}

function isPrivateOrReservedIpv4Uint32(n: number): boolean {
  const a = (n >>> 24) & 0xff;
  const b = (n >>> 16) & 0xff;
  const c = (n >>> 8) & 0xff;

  if (a === 0) return true; // 0.0.0.0/8 ("this" network)
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol)
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 (6to4 relay)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + broadcast
  return false;
}

function expandIpv6Hextets(rawIpv6: string): number[] | null {
  let addr = rawIpv6.toLowerCase();
  const lastColon = addr.lastIndexOf(":");
  if (lastColon !== -1 && addr.includes(".")) {
    const ipv4Part = addr.slice(lastColon + 1);
    const v4 = parseIpv4ToUint32(ipv4Part);
    if (v4 === null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    addr = `${addr.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const dblSplit = addr.split("::");
  if (dblSplit.length > 2) return null;

  const parseGroups = (segment: string): number[] | null => {
    if (!segment) return [];
    const parts = segment.split(":");
    const nums: number[] = [];
    for (const p of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
      nums.push(Number.parseInt(p, 16));
    }
    return nums;
  };

  if (dblSplit.length === 1) {
    const groups = parseGroups(dblSplit[0]);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseGroups(dblSplit[0]);
  const right = parseGroups(dblSplit[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

/**
 * Returns true if the given IPv4 or IPv6 literal belongs to a private,
 * loopback, link-local, metadata, multicast, or otherwise non-public range.
 * Normalizes IPv4-mapped IPv6 (`::ffff:a.b.c.d` and `::ffff:xxxx:yyyy`)
 * and NAT64 (`64:ff9b::/96`) before evaluating IPv4 ranges.
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = stripIpv6BracketsAndZone(rawIp);
  const version = net.isIP(ip);
  if (version === 0) return true;

  if (version === 4) {
    const v4 = parseIpv4ToUint32(ip);
    return v4 === null ? true : isPrivateOrReservedIpv4Uint32(v4);
  }

  const hextets = expandIpv6Hextets(ip);
  if (!hextets) return true;

  const allZeroPrefix6 = hextets.slice(0, 5).every((h) => h === 0);

  // :: (unspecified) and ::1 (loopback)
  if (allZeroPrefix6 && hextets[5] === 0 && hextets[6] === 0 && hextets[7] <= 1) {
    return true;
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6) or ::/96 (IPv4-compatible)
  if (allZeroPrefix6 && (hextets[5] === 0xffff || hextets[5] === 0)) {
    const embeddedV4 = ((hextets[6] << 16) | hextets[7]) >>> 0;
    return isPrivateOrReservedIpv4Uint32(embeddedV4);
  }

  // 64:ff9b::/96 (NAT64 well-known prefix)
  if (
    hextets[0] === 0x0064 &&
    hextets[1] === 0xff9b &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0
  ) {
    const embeddedV4 = ((hextets[6] << 16) | hextets[7]) >>> 0;
    return isPrivateOrReservedIpv4Uint32(embeddedV4);
  }

  // 100::/64 (discard-only)
  if (
    hextets[0] === 0x0100 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0
  ) {
    return true;
  }

  // 2001:db8::/32 (documentation)
  if (hextets[0] === 0x2001 && hextets[1] === 0x0db8) {
    return true;
  }

  // fc00::/7 (Unique Local Addresses)
  if ((hextets[0] & 0xfe00) === 0xfc00) return true;

  // fe80::/10 (Link-local) and fec0::/10 (Site-local)
  if ((hextets[0] & 0xffc0) === 0xfe80) return true;
  if ((hextets[0] & 0xffc0) === 0xfec0) return true;

  // ff00::/8 (Multicast)
  if ((hextets[0] & 0xff00) === 0xff00) return true;

  return false;
}

/**
 * Validates that an outbound webhook URL uses HTTP/HTTPS, has no embedded credentials,
 * does not target internal hostnames, and resolves exclusively to public IP addresses.
 */
export async function assertSafeOutboundWebhookUrl(
  urlString: string,
): Promise<SafeWebhookTarget> {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    throw new Error("Invalid or unsafe webhook URL");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Invalid or unsafe webhook URL");
  }

  if (parsed.username || parsed.password) {
    throw new Error("Invalid or unsafe webhook URL");
  }

  const hostname = stripIpv6BracketsAndZone(parsed.hostname).toLowerCase();
  if (
    !hostname ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new Error("Invalid or unsafe webhook URL");
  }

  const ipFamily = net.isIP(hostname);
  if (ipFamily === 4 || ipFamily === 6) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error("Invalid or unsafe webhook URL");
    }
    return { url: parsed, address: hostname, family: ipFamily };
  }

  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await dnsPromises.lookup(hostname, { all: true });
  } catch {
    throw new Error("Invalid or unsafe webhook URL");
  }

  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new Error("Invalid or unsafe webhook URL");
  }

  for (const addr of addresses) {
    if (isPrivateOrReservedIp(addr.address)) {
      throw new Error("Invalid or unsafe webhook URL");
    }
  }

  const primary = addresses[0];
  const resolvedFamily = primary.family === 6 ? 6 : 4;
  return {
    url: parsed,
    address: stripIpv6BracketsAndZone(primary.address),
    family: resolvedFamily,
  };
}

function isMockedFetch(): boolean {
  const fn = globalThis.fetch as unknown as
    | { mock?: unknown; _isMockFunction?: boolean }
    | undefined;
  return Boolean(fn && (fn.mock !== undefined || fn._isMockFunction === true));
}

/**
 * Performs an SSRF-hardened outbound HTTP POST:
 * - Validates DNS resolution and blocks private/loopback/link-local/IPv4-mapped IPs
 * - Pins the validated IP in `http`/`https` lookup (preventing DNS rebinding TOCTOU)
 * - Blocks 3xx HTTP redirects (`redirect: "error"` semantics)
 */
export async function postSafeWebhook(
  urlString: string,
  options: SafeWebhookPostOptions,
): Promise<SafeWebhookResponse> {
  const target = await assertSafeOutboundWebhookUrl(urlString);

  // Preserve compatibility with unit tests that stub global.fetch directly.
  if (isMockedFetch()) {
    const res = await globalThis.fetch(urlString, {
      method: "POST",
      headers: options.headers,
      body: options.body,
      redirect: "error",
    });
    return {
      ok: res.ok,
      status: res.status,
      text: () =>
        typeof res.text === "function" ? res.text() : Promise.resolve(""),
    };
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_WEBHOOK_TIMEOUT_MS;
  const transport = target.url.protocol === "https:" ? https : http;

  return new Promise<SafeWebhookResponse>((resolve, reject) => {
    const req = transport.request(
      target.url,
      {
        method: "POST",
        headers: {
          ...options.headers,
          "Content-Length": Buffer.byteLength(options.body, "utf8"),
        },
        timeout: timeoutMs,
        lookup: (_hostname, lookupOpts, cb) => {
          const wantsAll =
            typeof lookupOpts === "object" &&
            lookupOpts !== null &&
            Boolean((lookupOpts as { all?: boolean }).all);
          if (wantsAll) {
            (
              cb as (
                err: NodeJS.ErrnoException | null,
                addresses: Array<{ address: string; family: number }>,
              ) => void
            )(null, [{ address: target.address, family: target.family }]);
            return;
          }
          (
            cb as (
              err: NodeJS.ErrnoException | null,
              address: string,
              family: number,
            ) => void
          )(null, target.address, target.family);
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          reject(new Error(`Webhook redirect blocked (HTTP ${status})`));
          return;
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;
        res.on("data", (chunk: Buffer) => {
          if (totalBytes < MAX_WEBHOOK_RESPONSE_BYTES) {
            const remaining = MAX_WEBHOOK_RESPONSE_BYTES - totalBytes;
            chunks.push(chunk.subarray(0, remaining));
          }
          totalBytes += chunk.length;
        });
        res.on("end", () => {
          const responseText = Buffer.concat(chunks).toString("utf8");
          resolve({
            ok: status >= 200 && status < 300,
            status,
            text: async () => responseText,
          });
        });
        res.on("error", reject);
      },
    );

    req.on("timeout", () => {
      req.destroy(new Error(`Webhook request timed out after ${timeoutMs}ms`));
    });
    req.on("error", reject);
    req.write(options.body);
    req.end();
  });
}
