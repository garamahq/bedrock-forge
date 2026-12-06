import {
  checkSiteHealth,
  findFatalMarker,
  normaliseSiteUrl,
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
    expect(res.reason).toContain("Fatal error marker");
  });

  it("reports network failures as unhealthy", async () => {
    const fetchImpl = jest
      .fn()
      .mockRejectedValue(new Error("ECONNREFUSED")) as unknown as typeof fetch;
    const res = await checkSiteHealth("https://example.com", { fetchImpl });
    expect(res.healthy).toBe(false);
    expect(res.status).toBeNull();
    expect(res.reason).toContain("ECONNREFUSED");
  });

  it("rejects invalid urls without making a request", async () => {
    const fetchImpl = jest.fn() as unknown as typeof fetch;
    const res = await checkSiteHealth("", { fetchImpl });
    expect(res.healthy).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
