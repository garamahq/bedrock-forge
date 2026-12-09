import {
  MAX_MONITOR_FATAL_SCAN_BYTES,
  checkSiteHealth,
  createFatalMarkerScanner,
  findFatalMarker,
  normaliseSiteUrl,
  probeRemoteHealthOverSsh,
  probeWpBootstrap,
  shouldRollbackOnHealthDegradation,
} from "./site-health";

function fakeFetch(status: number, body = ""): typeof fetch {
  return jest.fn().mockResolvedValue({
    status,
    text: () => Promise.resolve(body),
  }) as unknown as typeof fetch;
}

describe("site-health", () => {
  describe("normaliseSiteUrl", () => {
    it("adds https when scheme is missing", () => {
      expect(normaliseSiteUrl("example.com")).toBe("https://example.com/");
    });

    it("keeps explicit http scheme", () => {
      expect(normaliseSiteUrl("http://example.com/path")).toBe(
        "http://example.com/path",
      );
    });

    it("rejects empty or non-http urls", () => {
      expect(normaliseSiteUrl("  ")).toBeNull();
      expect(normaliseSiteUrl("ftp://example.com")).toBeNull();
    });
  });

  it("detects WordPress critical error marker", () => {
    expect(
      findFatalMarker(
        "<p>There has been a critical error on this website.</p>",
      ),
    ).toContain("critical error");
    expect(findFatalMarker("<html>ok</html>")).toBeNull();
  });

  it("treats 200 without fatal markers as healthy", async () => {
    const res = await checkSiteHealth("example.com", {
      fetchImpl: fakeFetch(200, "<html>Home</html>"),
    });
    expect(res.healthy).toBe(true);
    expect(res.status).toBe(200);
  });

  it("treats 401/403 (protected staging) as reachable", async () => {
    const res = await checkSiteHealth("https://staging.example.com", {
      fetchImpl: fakeFetch(401),
    });
    expect(res.healthy).toBe(true);
  });

  it("treats 5xx as unhealthy", async () => {
    const res = await checkSiteHealth("https://example.com", {
      fetchImpl: fakeFetch(500),
    });
    expect(res.healthy).toBe(false);
    expect(res.failureKind).toBe("http_5xx");
    expect(res.reason).toBe("HTTP 500");
  });

  it("treats 200 with fatal error body as unhealthy", async () => {
    const res = await checkSiteHealth("https://example.com", {
      fetchImpl: fakeFetch(
        200,
        "There has been a critical error on this website",
      ),
    });
    expect(res.healthy).toBe(false);
    expect(res.failureKind).toBe("fatal_marker");
    expect(res.reason).toContain("Fatal error marker");
  });

  it("reports network failures as unhealthy with network failureKind", async () => {
    const fetchImpl = jest
      .fn()
      .mockRejectedValue(new Error("ECONNREFUSED")) as unknown as typeof fetch;
    const res = await checkSiteHealth("https://example.com", { fetchImpl });
    expect(res.healthy).toBe(false);
    expect(res.status).toBeNull();
    expect(res.failureKind).toBe("network");
    expect(res.reason).toContain("ECONNREFUSED");
  });

  it("rejects invalid urls without making a request", async () => {
    const fetchImpl = jest.fn() as unknown as typeof fetch;
    const res = await checkSiteHealth("", { fetchImpl });
    expect(res.healthy).toBe(false);
    expect(res.failureKind).toBe("invalid_url");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  describe("probeRemoteHealthOverSsh", () => {
    it("detects local loopback HTTP 200 as healthy when external network fails", async () => {
      const exec = {
        execute: jest.fn().mockResolvedValue({
          code: 0,
          stdout: "AUTOLOAD_OK\nHTTP_STATUS=200\n<html>Ok</html>",
          stderr: "",
        }),
      };

      const res = await probeRemoteHealthOverSsh(
        exec,
        "/var/www/site",
        "https://staging.example.com",
      );

      expect(res.healthy).toBe(true);
      expect(res.source).toBe("ssh_loopback");
      expect(res.status).toBe(200);
    });

    it("detects local loopback 500 or PHP fatal bootstrap failure", async () => {
      const exec = {
        execute: jest.fn().mockResolvedValue({
          code: 0,
          stdout: "AUTOLOAD_FATAL:Class Not Found\nHTTP_STATUS=500\n",
          stderr: "",
        }),
      };

      const res = await probeRemoteHealthOverSsh(
        exec,
        "/var/www/site",
        "https://staging.example.com",
      );

      expect(res.healthy).toBe(false);
      expect(res.failureKind).toBe("bootstrap_fatal");
    });

    it("skips curl --resolve for unsafe hostnames and falls back safely", async () => {
      const exec = {
        execute: jest.fn().mockResolvedValue({
          code: 0,
          stdout: "AUTOLOAD_OK\n",
          stderr: "",
        }),
      };

      const res = await probeRemoteHealthOverSsh(
        exec,
        "/var/www/site",
        "https://bad;rm-rf.example.com",
      );

      expect(res.healthy).toBe(true);
      expect(res.source).toBe("wp_bootstrap");
      expect(exec.execute).toHaveBeenCalledWith(
        expect.not.stringContaining("--resolve"),
        expect.any(Object),
      );
    });

    it("uses provided lsphp binary path instead of bare php when checking vendor/autoload.php", async () => {
      const exec = {
        execute: jest.fn().mockResolvedValue({
          code: 0,
          stdout: "AUTOLOAD_OK\nHTTP_STATUS=200\n",
          stderr: "",
        }),
      };

      await probeRemoteHealthOverSsh(
        exec,
        "/var/www/site",
        "https://staging.example.com",
        "/usr/local/lsws/lsphp83/bin/php",
      );

      expect(exec.execute).toHaveBeenCalledWith(
        expect.stringContaining("'/usr/local/lsws/lsphp83/bin/php' -r"),
        expect.any(Object),
      );
    });
  });

  describe("shouldRollbackOnHealthDegradation", () => {
    it("rolls back when healthy baseline degrades to unhealthy post-update", () => {
      const decision = shouldRollbackOnHealthDegradation(
        { healthy: true, url: "https://a", status: 200, durationMs: 10, source: "ssh_loopback" },
        { healthy: false, url: "https://a", status: 500, durationMs: 12, failureKind: "http_5xx", source: "ssh_loopback", reason: "HTTP 500" },
      );
      expect(decision.rollback).toBe(true);
    });

    it("rolls back when pre-broken site suffers a new bootstrap_fatal error", () => {
      const decision = shouldRollbackOnHealthDegradation(
        { healthy: false, url: "https://a", status: 500, durationMs: 10, failureKind: "http_5xx", source: "external" },
        { healthy: false, url: "https://a", status: 500, durationMs: 12, failureKind: "bootstrap_fatal", source: "wp_bootstrap", reason: "Fatal" },
      );
      expect(decision.rollback).toBe(true);
    });

    it("does not roll back on unchanged pre-existing http_5xx", () => {
      const decision = shouldRollbackOnHealthDegradation(
        { healthy: false, url: "https://a", status: 500, durationMs: 10, failureKind: "http_5xx", source: "external" },
        { healthy: false, url: "https://a", status: 500, durationMs: 12, failureKind: "http_5xx", source: "external" },
      );
      expect(decision.rollback).toBe(false);
    });
  });

  describe("createFatalMarkerScanner", () => {
    it("exports 64 KB MAX_MONITOR_FATAL_SCAN_BYTES", () => {
      expect(MAX_MONITOR_FATAL_SCAN_BYTES).toBe(64 * 1024);
    });

    it("detects fatal error marker split across two TCP chunks", () => {
      const scanner = createFatalMarkerScanner();
      expect(scanner.push("prefix <b>Fatal")).toBeNull();
      expect(scanner.push(" error</b>: Uncaught Error")).toBe("<b>Fatal error</b>:");
      expect(scanner.finish()).toBe("<b>Fatal error</b>:");
    });

    it("returns null for clean HTML split across chunks", () => {
      const scanner = createFatalMarkerScanner();
      expect(scanner.push("<html><body><div>There has been ")).toBeNull();
      expect(scanner.push("a scheduled maintenance window</div></body></html>")).toBeNull();
      expect(scanner.finish()).toBeNull();
    });
  });

  describe("probeWpBootstrap", () => {
    it("returns healthy when wp eval emits WP_BOOTSTRAP_OK without --skip-plugins", async () => {
      let evalCmd = "";
      const exec = {
        execute: jest.fn().mockImplementation((cmd: string) => {
          if (cmd.includes("which wp")) {
            return Promise.resolve({ code: 0, stdout: "/usr/local/bin/wp\n", stderr: "" });
          }
          if (cmd.includes("eval ")) {
            evalCmd = cmd;
            return Promise.resolve({ code: 0, stdout: "WP_BOOTSTRAP_OK\n", stderr: "" });
          }
          return Promise.resolve({ code: 1, stdout: "", stderr: "" });
        }),
      };

      const res = await probeWpBootstrap(exec, "/home/site/public_html/web/wp");

      expect(res.healthy).toBe(true);
      expect(res.source).toBe("wp_bootstrap");
      expect(evalCmd).toContain("WP_BOOTSTRAP_OK");
      expect(evalCmd).toContain("--path='/home/site/public_html/web/wp'");
      expect(evalCmd).not.toContain("--skip-plugins");
    });

    it("detects PHP fatal error from WP bootstrap even when HTML HTTP could be cached", async () => {
      const exec = {
        execute: jest.fn().mockImplementation((cmd: string) => {
          if (cmd.includes("eval ")) {
            return Promise.resolve({
              code: 255,
              stdout:
                'Fatal error: Uncaught Error: Class "MetForm\\Core\\Forms\\Duplicator" not found in /home/site/web/app/plugins/metform/core/forms/base.php:27\n',
              stderr: "",
            });
          }
          return Promise.resolve({ code: 1, stdout: "", stderr: "" });
        }),
      };

      const res = await probeWpBootstrap(exec, "/home/site/public_html/web/wp");

      expect(res.healthy).toBe(false);
      expect(res.source).toBe("wp_bootstrap");
      expect(res.failureKind).toBe("bootstrap_fatal");
      expect(res.reason).toContain("MetForm\\Core\\Forms\\Duplicator");
    });

    it("fails with bootstrap_fatal when exit code is 0 but WP_BOOTSTRAP_OK is missing", async () => {
      const exec = {
        execute: jest.fn().mockImplementation((cmd: string) => {
          if (cmd.includes("eval ")) {
            return Promise.resolve({
              code: 0,
              stdout: "<b>Fatal error</b>: Call to undefined function foo()",
              stderr: "",
            });
          }
          return Promise.resolve({ code: 1, stdout: "", stderr: "" });
        }),
      };

      const res = await probeWpBootstrap(exec, "/home/site/public_html/web/wp");

      expect(res.healthy).toBe(false);
      expect(res.failureKind).toBe("bootstrap_fatal");
      expect(res.source).toBe("wp_bootstrap");
    });

    it("returns network failureKind when SSH command execution rejects", async () => {
      const exec = {
        execute: jest.fn().mockImplementation((cmd: string) => {
          if (cmd.includes("eval ")) {
            return Promise.reject(new Error("SSH connection lost"));
          }
          return Promise.resolve({ code: 1, stdout: "", stderr: "" });
        }),
      };

      const res = await probeWpBootstrap(exec, "/home/site/public_html/web/wp");

      expect(res.healthy).toBe(false);
      expect(res.failureKind).toBe("network");
      expect(res.source).toBe("wp_bootstrap");
    });
  });
});
