import { Injectable, NestMiddleware, Logger, UnauthorizedException } from "@nestjs/common";
import type { Request, Response, NextFunction } from "express";
import * as ipaddr from "ipaddr.js";
import { JwtService } from "@nestjs/jwt";
import { ConfigService } from "@nestjs/config";
import { SettingsRepository } from "../../modules/settings/settings.repository";

// CIDRs trusted exclusively as reverse proxies (Docker bridge/overlay & localhost).
// Never merged into the allowed client CIDR list so spoofed private headers
// or proxy bridge IPs cannot bypass user-configured allowlist rules.
const TRUSTED_PROXY_CIDRS = [
  "127.0.0.0/8",
  "::1/128",
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
];

@Injectable()
export class IpAllowlistMiddleware implements NestMiddleware {
  private readonly logger = new Logger(IpAllowlistMiddleware.name);

  // 60-second in-memory cache so we don't hit the DB on every request.
  private cachePromise: Promise<string[]> | null = null;
  private cacheExpiresAt = 0;

  constructor(
    private readonly settingsRepo: SettingsRepository,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
  ) {}

  async use(req: Request, res: Response, next: NextFunction) {
    // Break-glass override toggle to bypass IP allowlist entirely
    const isIpAllowlistEnabled =
      this.config.get<boolean>("security.enableIpAllowlist") ?? true;

    if (isIpAllowlistEnabled) {
      let userCidrs: string[] = [];
      try {
        userCidrs = await this.getUserCidrs();
      } catch (err) {
        // Fail closed when allowlist persistence cannot be verified.
        this.logger.error(
          `IP allowlist database query failed — failing closed: ${err instanceof Error ? err.message : String(err)}`,
        );
        return res
          .status(503)
          .json({ statusCode: 503, message: "IP allowlist service unavailable" });
      }

      if (userCidrs.length > 0) {
        const remoteIp = this.extractIp(req);
        if (!remoteIp) {
          this.logger.warn("Could not determine remote IP — denying request");
          return this.deny(res, "Access denied by IP allowlist");
        }
        if (!this.isAllowed(remoteIp, userCidrs)) {
          this.logger.warn(`IP allowlist: blocked unauthorized connection from ${remoteIp}`);
          return this.deny(res, "Access denied by IP allowlist");
        }
      }
    }

    // JWT verification (retained to ensure proper 401 response for expired tokens)
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.substring(7);
      try {
        const payload = this.jwtService.verify(token);
        if (payload) {
          return next();
        }
      } catch (err) {
        // Token verification failed or expired.
        // Throw 401 Unauthorized so the API client can intercept it, refresh the token
        // using the refresh cookie (which is allowed by the IP allowlist), and retry.
        throw new UnauthorizedException("Session expired or invalid token");
      }
    }

    return next();
  }

  private async getUserCidrs(): Promise<string[]> {
    const now = Date.now();
    if (this.cachePromise && this.cacheExpiresAt > now) {
      return this.cachePromise;
    }
    // Start a new fetch and cache the promise immediately so concurrent
    // requests wait on the same in-flight DB call.
    this.cacheExpiresAt = now + 60_000;
    this.cachePromise = this.settingsRepo
      .findByKey("security_ip_allowlist")
      .then((setting) =>
        setting ? (JSON.parse(setting.value) as string[]) : [],
      )
      .catch((err) => {
        // On error, expire the cache immediately so the next request retries.
        this.cacheExpiresAt = 0;
        this.cachePromise = null;
        throw err;
      });
    return this.cachePromise;
  }

  private extractIp(req: Request): string | null {
    const remoteAddr = req.socket?.remoteAddress?.trim() ?? "";

    // Prefer Express's trust-proxy-resolved `req.ip` when available and distinct
    // from an untrusted proxy fallback, or when the socket itself is not a proxy.
    const expressIp = typeof req.ip === "string" ? req.ip.trim() : "";
    if (
      expressIp &&
      (!remoteAddr ||
        expressIp !== remoteAddr ||
        !this.isAllowed(remoteAddr, TRUSTED_PROXY_CIDRS))
    ) {
      return expressIp;
    }

    // Fallback when middleware is invoked directly without Express trust proxy:
    // only accept proxy-set headers from a trusted proxy socket, and read the
    // rightmost entry (closest to the trusted proxy), never the spoofable leftmost one.
    if (remoteAddr && this.isAllowed(remoteAddr, TRUSTED_PROXY_CIDRS)) {
      const realIpHeader = req.headers?.["x-real-ip"];
      const realIp = (
        Array.isArray(realIpHeader) ? realIpHeader[0] : realIpHeader
      )?.trim();
      if (realIp) return realIp;

      const forwarded = req.headers?.["x-forwarded-for"];
      if (forwarded) {
        const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
        const parts = raw
          .split(",")
          .map((p) => p.trim())
          .filter(Boolean);
        for (let i = parts.length - 1; i >= 0; i--) {
          if (!this.isAllowed(parts[i], TRUSTED_PROXY_CIDRS)) {
            return parts[i];
          }
        }
        if (parts.length > 0) {
          return parts[parts.length - 1];
        }
      }
    }

    return expressIp || remoteAddr || null;
  }

  private isAllowed(remoteIp: string, cidrs: string[]): boolean {
    let addr: ipaddr.IPv4 | ipaddr.IPv6;
    try {
      addr = ipaddr.process(remoteIp); // normalises IPv4-mapped IPv6 → IPv4
    } catch {
      return false;
    }

    for (const cidr of cidrs) {
      try {
        const [network, prefix] = ipaddr.parseCIDR(cidr);
        if (addr.kind() === network.kind() && addr.match(network, prefix)) {
          return true;
        }
      } catch {
        // Malformed CIDR — skip silently
      }
    }
    return false;
  }

  private deny(res: Response, message: string) {
    res.status(403).json({ statusCode: 403, message });
  }
}
