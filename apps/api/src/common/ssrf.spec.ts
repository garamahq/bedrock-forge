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

    // Node.js 22 autoSelectFamily passes { all: true } and requires an array of { address, family }
    const lookupAllCb = jest.fn();
    capturedLookup!("webhook.example.test", { all: true }, lookupAllCb);
    expect(lookupAllCb).toHaveBeenCalledWith(null, [
      { address: "93.184.216.34", family: 4 },
    ]);
  });

  it("delivers payload over a real Node.js HTTP socket without 'Invalid IP address: undefined' (#Node22)", async () => {
    let receivedBody = "";
    const server = http.createServer((req, res) => {
      req.on("data", (c: Buffer) => {
        receivedBody += c.toString("utf8");
      });
      req.on("end", () => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end('{"ok":true}');
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    try {
      // Simulate public DNS validation passing, then redirect pinned socket to local test server
      jest
        .spyOn(dnsPromises, "lookup")
        .mockResolvedValue([{ address: "93.184.216.34", family: 4 }] as never);

      const origRequest = http.request;
      jest
        .spyOn(http, "request")
        .mockImplementation(((url: URL, opts: http.RequestOptions, cb: (res: http.IncomingMessage) => void) => {
          const origLookup = opts.lookup;
          return origRequest(
            url,
            {
              ...opts,
              port,
              lookup: (hostname, lookupOpts, lookupCb) => {
                // Invoke postSafeWebhook's actual lookup with Node 22's lookupOpts ({ all: true })
                origLookup!(hostname, lookupOpts, ((err: NodeJS.ErrnoException | null, resAddr: unknown, resFam?: number) => {
                  if (err) {
                    (lookupCb as (e: NodeJS.ErrnoException | null) => void)(err);
                    return;
                  }
                  if (Array.isArray(resAddr)) {
                    expect(resAddr).toEqual([{ address: "93.184.216.34", family: 4 }]);
                    (lookupCb as (e: null, a: Array<{ address: string; family: number }>) => void)(
                      null,
                      [{ address: "127.0.0.1", family: 4 }],
                    );
                  } else {
                    expect(resAddr).toBe("93.184.216.34");
                    expect(resFam).toBe(4);
                    (lookupCb as (e: null, a: string, f: number) => void)(
                      null,
                      "127.0.0.1",
                      4,
                    );
                  }
                }) as never);
              },
            },
            cb,
          );
        }) as never);

      const res = await postSafeWebhook(`http://webhook.example.test:${port}/chat`, {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "hello node 22" }),
      });

      expect(res.ok).toBe(true);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('{"ok":true}');
      expect(receivedBody).toBe('{"text":"hello node 22"}');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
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
