import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { useAuthStore } from "@/store/auth.store";
import { SecurityPage, resolveSecuritySubTab } from "./SecurityPage";

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({ api: apiMocks }));
vi.mock("@/lib/websocket", () => ({
  getSocket: () => ({
    connected: true,
    on: vi.fn(),
    off: vi.fn(),
  }),
  useWebSocketEvent: vi.fn(),
}));

function renderSecurityAt(url: string) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[url]}>
        <SecurityPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("SecurityPage navigation & legacy deep-link compatibility", () => {
  beforeEach(() => {
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path === "/security/overview") {
        return {
          servers: [],
          environments: [],
          totals: {
            servers_scanned: 1,
            environments_scanned: 2,
            critical: 0,
            high: 0,
            medium: 3,
            low: 1,
            global_score: 92,
          },
          history: [],
        };
      }
      if (path === "/settings/security-feeds") {
        return {
          wpvulnEnabled: true,
          osvComposerEnabled: true,
          hasWpscanKey: true,
          wpscanKeySource: "database",
          wpscanKeyPreview: "wpsc••••1234",
          wpscanKeyExpiresAt: null,
          wpscanKeyDaysRemaining: null,
          wpscanStatus: "active",
          wpscanPlan: "free",
          wpscanRequestsRemaining: 20,
          wpscanRequestsLimit: 25,
          wpscanLastCheckedAt: null,
          wpscanLastError: null,
        };
      }
      if (path === "/notifications/channels") {
        return [{ id: 1, name: "Ops Telegram", type: "telegram", active: true }];
      }
      if (path.startsWith("/security/incidents")) {
        return { data: [], total: 0, page: 1, limit: 20, totalPages: 1 };
      }
      if (path.startsWith("/security/findings")) {
        return { data: [], total: 0, page: 1, limit: 15, totalPages: 1 };
      }
      return [];
    });

    useAuthStore.setState({
      accessToken: "test-token",
      user: {
        id: 1,
        email: "admin@lamah.com",
        name: "Admin",
        roles: ["admin"],
      },
    });
  });

  it("maps every legacy ?tab= deep-link to its canonical sub-tab", () => {
    expect(resolveSecuritySubTab(null)).toBe("overview");
    expect(resolveSecuritySubTab("findings")).toBe("findings");
    expect(resolveSecuritySubTab("incidents")).toBe("incidents");
    expect(resolveSecuritySubTab("watcher")).toBe("watcher");
    expect(resolveSecuritySubTab("baseline")).toBe("baseline");
    expect(resolveSecuritySubTab("servers")).toBe("servers");
    expect(resolveSecuritySubTab("projects")).toBe("projects");
    expect(resolveSecuritySubTab("alert-rules")).toBe("alert-rules");
    expect(resolveSecuritySubTab("schedules")).toBe("schedules");
    expect(resolveSecuritySubTab("security-feeds")).toBe("feeds");
  });

  it("renders plain-language executive status cards and feed health on Overview", async () => {
    renderSecurityAt("/security");

    expect(
      await screen.findByText(/Urgent Threats & CVEs/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Preventive Hardening Tips/i),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/Telegram Active \(1\)/i),
    ).toBeInTheDocument();
  });

  it("preserves deep-links to ?tab=security-feeds and renders WPScan key lifecycle controls", async () => {
    renderSecurityAt("/security?tab=security-feeds");

    expect(
      await screen.findByText(/WPScan v3 Enrichment & Key Lifecycle/i),
    ).toBeInTheDocument();
  });
});
