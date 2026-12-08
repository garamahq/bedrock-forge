import {
  checkSiteHealth,
  findFatalMarker,
  normaliseSiteUrl,
  probeRemoteHealthOverSsh,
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
});
