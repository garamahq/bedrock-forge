import type { Request, Response } from "express";
import { JwtService } from "@nestjs/jwt";
import { ConfigService } from "@nestjs/config";
import { IpAllowlistMiddleware } from "./ip-allowlist.middleware";
import type { SettingsRepository } from "../../modules/settings/settings.repository";

function makeResponse() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status: jest.fn().mockImplementation((code: number) => {
      res.statusCode = code;
      return res;
    }),
    json: jest.fn().mockImplementation((payload: unknown) => {
      res.body = payload;
      return res;
    }),
  };
  return res;
}

describe("IpAllowlistMiddleware (#153)", () => {
  let settingsRepo: { findByKey: jest.Mock };
  let jwtService: { verify: jest.Mock };
  let config: { get: jest.Mock };
  let middleware: IpAllowlistMiddleware;

  beforeEach(() => {
    settingsRepo = {
      findByKey: jest.fn().mockResolvedValue({
        key: "security_ip_allowlist",
        value: JSON.stringify(["203.0.113.10/32"]),
      }),
    };
    jwtService = { verify: jest.fn().mockReturnValue({ sub: 1 }) };
    config = { get: jest.fn().mockReturnValue(true) };
    middleware = new IpAllowlistMiddleware(
      settingsRepo as unknown as SettingsRepository,
      jwtService as unknown as JwtService,
      config as unknown as ConfigService,
    );
  });

  it("blocks spoofed X-Forwarded-For: 127.0.0.1 when real client IP via req.ip is not allowlisted", async () => {
    const req = {
      ip: "198.51.100.77",
      socket: { remoteAddress: "172.18.0.2" },
      headers: {
        "x-forwarded-for": "127.0.0.1, 198.51.100.77",
      },
    } as unknown as Request;
    const res = makeResponse();
    const next = jest.fn();

    await middleware.use(req, res as unknown as Response, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it("blocks direct RFC1918/loopback connections when user allowlist does not include them", async () => {
    const req = {
      ip: "127.0.0.1",
      socket: { remoteAddress: "127.0.0.1" },
      headers: { "x-forwarded-for": "127.0.0.1" },
    } as unknown as Request;
    const res = makeResponse();
    const next = jest.fn();

    await middleware.use(req, res as unknown as Response, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it("uses rightmost untrusted X-Forwarded-For or X-Real-IP when req.ip is absent behind a trusted proxy", async () => {
    const req = {
      socket: { remoteAddress: "172.18.0.2" },
      headers: {
        "x-forwarded-for": "127.0.0.1, 198.51.100.99",
      },
    } as unknown as Request;
    const res = makeResponse();
    const next = jest.fn();

    await middleware.use(req, res as unknown as Response, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it("allows requests whose resolved real IP matches the configured allowlist", async () => {
    const req = {
      ip: "203.0.113.10",
      socket: { remoteAddress: "172.18.0.2" },
      headers: {
        "x-forwarded-for": "10.0.0.5, 203.0.113.10",
        "x-real-ip": "203.0.113.10",
      },
    } as unknown as Request;
    const res = makeResponse();
    const next = jest.fn();

    await middleware.use(req, res as unknown as Response, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
  });

  it("fails closed with 503 when allowlist DB query fails while enabled", async () => {
    settingsRepo.findByKey.mockRejectedValue(new Error("DB offline"));
    const req = {
      ip: "203.0.113.10",
      socket: { remoteAddress: "203.0.113.10" },
      headers: {},
    } as unknown as Request;
    const res = makeResponse();
    const next = jest.fn();

    await middleware.use(req, res as unknown as Response, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(503);
  });

  it("fails closed with 403 when remote IP cannot be determined and allowlist is active", async () => {
    const req = {
      ip: "",
      socket: { remoteAddress: "" },
      headers: {},
    } as unknown as Request;
    const res = makeResponse();
    const next = jest.fn();

    await middleware.use(req, res as unknown as Response, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
  });
});
