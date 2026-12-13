import { EventEmitter } from "events";
import http from "http";
import { promises as dnsPromises } from "dns";
import {
  assertSafeOutboundWebhookUrl,
  isPrivateOrReservedIp,
  postSafeWebhook,
} from "@bedrock-forge/shared/ssrf";

describe("SSRF guard (@bedrock-forge/shared/ssrf) (#153)", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("blocks IPv4-mapped IPv6 metadata, loopback, and CGNAT addresses", () => {
    expect(isPrivateOrReservedIp("::ffff:169.254.169.254")).toBe(true);
    expect(isPrivateOrReservedIp("::ffff:a9fe:a9fe")).toBe(true);
    expect(isPrivateOrReservedIp("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("100.64.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("fc00::1")).toBe(true);
    expect(isPrivateOrReservedIp("fe80::1")).toBe(true);
    expect(isPrivateOrReservedIp("93.184.216.34")).toBe(false);
    expect(isPrivateOrReservedIp("2606:2800:220:1:248:1893:25c8:1946")).toBe(false);
  });

  it("rejects 302 redirects and pins the validated public IP on outbound requests", async () => {
    jest
      .spyOn(dnsPromises, "lookup")
      .mockResolvedValue([{ address: "93.184.216.34", family: 4 }] as never);

    let capturedLookup:
      | ((
          hostname: string,
          opts: unknown,
          cb: (err: Error | null, addr: string, family: number) => void,
        ) => void)
      | undefined;

    jest.spyOn(http, "request").mockImplementation(((_url: unknown, opts: any, cb: any) => {
      capturedLookup = opts.lookup;
      const req = new EventEmitter() as EventEmitter & {
        write: jest.Mock;
        end: jest.Mock;
        destroy: jest.Mock;
      };
      req.write = jest.fn();
      req.destroy = jest.fn();
      req.end = jest.fn(() => {
        const res = new EventEmitter() as EventEmitter & {
          statusCode: number;
          resume: jest.Mock;
        };
        res.statusCode = 302;
        res.resume = jest.fn();
        cb(res);
      });
      return req as never;
    }) as never);

    await expect(
      postSafeWebhook("http://webhook.example.test/hook", {
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }),
    ).rejects.toThrow("Webhook redirect blocked (HTTP 302)");

    expect(capturedLookup).toBeDefined();
    const lookupCb = jest.fn();
    capturedLookup!("webhook.example.test", {}, lookupCb);
    expect(lookupCb).toHaveBeenCalledWith(null, "93.184.216.34", 4);
  });

  it("blocks embedded credentials and .local/.internal hostnames", async () => {
    await expect(
      assertSafeOutboundWebhookUrl("https://user:pass@example.com/hook"),
    ).rejects.toThrow("Invalid or unsafe webhook URL");
    await expect(
      assertSafeOutboundWebhookUrl("http://metadata.google.internal/computeMetadata"),
    ).rejects.toThrow("Invalid or unsafe webhook URL");
  });
});
