import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { MonitorsPage } from "./MonitorsPage";
import { MonitorDetailPage } from "./MonitorDetailPage";

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({ api: apiMocks }));
vi.mock("@/lib/websocket", () => ({
  useWebSocketEvent: () => undefined,
  useSubscribeEnvironment: () => undefined,
}));

describe("MonitorsPage", () => {
  beforeEach(() => {
    apiMocks.get.mockReset();
    apiMocks.post.mockReset();
    apiMocks.put.mockReset();
    apiMocks.delete.mockReset();
  });

  it("renders HTTP 200 with last_is_up=false as failing and surfaces last_error", async () => {
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.startsWith("/monitors")) {
        return {
          items: [
            {
              id: 5,
              enabled: true,
              interval_seconds: 300,
              last_checked_at: "2026-12-09T08:00:00.000Z",
              last_status: 200,
              last_is_up: false,
              last_error: 'Fatal error marker found: "<b>Fatal error</b>:"',
              last_response_ms: 120,
              uptime_pct: "96.50",
              check_ssl: false,
              ssl_expires_at: null,
              ssl_issuer: null,
              ssl_days_remaining: null,
              ssl_alert_days: null,
              check_dns: false,
              dns_resolves: null,
              check_keyword: false,
              keyword: null,
              keyword_found: null,
              environment: {
                id: 5,
                url: "https://misaha.staging.ly",
                type: "staging",
              },
            },
          ],
          total: 1,
        };
      }
      if (path === "/environments") {
        return [];
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    renderWithProviders(<MonitorsPage />);

    expect(await screen.findByText("https://misaha.staging.ly")).toBeVisible();
    const statusLabel = screen.getByText(/200\s*\(Fatal\)/i);
    expect(statusLabel).toBeVisible();
    expect(statusLabel).toHaveClass("text-destructive");
    expect(
      screen.getByText(/Fatal error marker found: "<b>Fatal error<\/b>:"/),
    ).toBeVisible();
  });

  it("renders DOWN and last_error on MonitorDetailPage when HTTP 200 has last_is_up=false", async () => {
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path === "/monitors/5") {
        return {
          id: 5,
          enabled: true,
          interval_seconds: 300,
          uptime_pct: "96.50",
          last_status: 200,
          last_is_up: false,
          last_error: 'Fatal error marker found: "<b>Fatal error</b>:"',
          last_response_ms: 120,
          last_checked_at: "2026-12-09T08:00:00.000Z",
          check_ssl: false,
          ssl_expires_at: null,
          ssl_issuer: null,
          ssl_days_remaining: null,
          ssl_alert_days: null,
          check_dns: false,
          dns_resolves: null,
          check_keyword: false,
          keyword: null,
          keyword_found: null,
          environment: {
            id: 5,
            url: "https://misaha.staging.ly",
            type: "staging",
          },
          monitor_results: [],
        };
      }
      if (path.startsWith("/monitors/5/logs") || path.startsWith("/monitors/5/results")) {
        return { items: [], total: 0, page: 1, limit: 10 };
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/monitors/5"]}>
          <Routes>
            <Route path="/monitors/:id" element={<MonitorDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const statusEl = await screen.findByText("DOWN");
    expect(statusEl).toBeVisible();
    expect(statusEl).toHaveClass("text-destructive");
    expect(screen.getByText("HTTP 200")).toBeVisible();
    expect(
      screen.getByText(/Fatal error marker found: "<b>Fatal error<\/b>:"/),
    ).toBeVisible();
  });

  it("supports quick health filters, DataTable row selection, and displays Response & Checks columns", async () => {
    const user = userEvent.setup();
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.startsWith("/monitors")) {
        return {
          items: [
            {
              id: 10,
              enabled: true,
              interval_seconds: 60,
              last_checked_at: new Date(Date.now() - 120_000).toISOString(),
              last_status: 200,
              last_is_up: true,
              last_error: null,
              last_response_ms: 88,
              uptime_pct: "100.00",
              check_ssl: true,
              ssl_expires_at: "2027-03-01T00:00:00.000Z",
              ssl_issuer: "Let's Encrypt",
              ssl_days_remaining: 45,
              ssl_alert_days: 14,
              check_dns: true,
              dns_resolves: true,
              check_keyword: false,
              keyword: null,
              keyword_found: null,
              environment: {
                id: 10,
                url: "https://healthy.example",
                type: "production",
              },
            },
            {
              id: 11,
              enabled: false,
              interval_seconds: 300,
              last_checked_at: new Date(Date.now() - 3600_000).toISOString(),
              last_status: 502,
              last_is_up: false,
              last_error: "Bad gateway",
              last_response_ms: 420,
              uptime_pct: "91.00",
              check_ssl: false,
              ssl_expires_at: null,
              ssl_issuer: null,
              ssl_days_remaining: null,
              ssl_alert_days: null,
              check_dns: false,
              dns_resolves: null,
              check_keyword: false,
              keyword: null,
              keyword_found: null,
              environment: {
                id: 11,
                url: "https://paused.example",
                type: "staging",
              },
            },
          ],
          total: 2,
        };
      }
      if (path === "/environments") return [];
      throw new Error(`Unexpected GET ${path}`);
    });

    renderWithProviders(<MonitorsPage />);

    expect(await screen.findByText("https://healthy.example")).toBeVisible();
    expect(screen.getByText("88ms")).toBeVisible();
    expect(screen.getByText("45d")).toBeVisible();
    expect(screen.getByRole("link", { name: "https://healthy.example" })).toHaveAttribute(
      "href",
      "/monitors/10",
    );

    // Filter to Issues only -> hides healthy monitor
    const issuesBtn = screen.getByRole("button", { name: /Issues/i });
    await user.click(issuesBtn);
    expect(screen.queryByText("https://healthy.example")).not.toBeInTheDocument();
    expect(screen.getByText("https://paused.example")).toBeVisible();

    // Back to All -> select all rows via DataTable header checkbox
    await user.click(screen.getByRole("button", { name: /^All$/i }));
    await user.click(screen.getByRole("checkbox", { name: "Select all rows" }));
    expect(screen.getByText(/2 items selected/i)).toBeVisible();
  });

  it("uses icon-only check indicators, tabbed Recent Checks, and Pause control on MonitorDetailPage", async () => {
    const user = userEvent.setup();
    apiMocks.put.mockResolvedValue({});
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path === "/monitors/7") {
        return {
          id: 7,
          enabled: true,
          interval_seconds: 60,
          uptime_pct: "99.90",
          last_status: 200,
          last_is_up: true,
          last_error: null,
          last_response_ms: 95,
          last_checked_at: new Date(Date.now() - 180_000).toISOString(),
          check_ssl: false,
          ssl_expires_at: null,
          ssl_issuer: null,
          ssl_days_remaining: null,
          ssl_alert_days: null,
          check_dns: true,
          dns_resolves: true,
          check_keyword: true,
          keyword: "Shop",
          keyword_found: false,
          environment: {
            id: 7,
            url: "https://store.example",
            type: "production",
          },
          monitor_results: [],
        };
      }
      if (path.startsWith("/monitors/7/logs")) {
        return { items: [], total: 0, page: 1, limit: 10 };
      }
      if (path.startsWith("/monitors/7/results")) {
        return {
          items: [
            {
              id: 99,
              is_up: true,
              status_code: 200,
              response_ms: 95,
              checked_at: new Date(Date.now() - 180_000).toISOString(),
              ssl_days_remaining: null,
              dns_resolves: true,
              keyword_found: false,
            },
          ],
          total: 1,
          page: 1,
          limit: 10,
        };
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/monitors/7"]}>
          <Routes>
            <Route path="/monitors/:id" element={<MonitorDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("https://store.example")).toBeVisible();
    // Checks card icons replace visible "DNS ok" / "Keyword missing" words
    expect(screen.getByLabelText("DNS: resolves")).toBeInTheDocument();
    expect(screen.getByLabelText('Keyword "Shop": NOT FOUND')).toBeInTheDocument();

    // Pause action calls deactivate endpoint
    await user.click(screen.getByRole("button", { name: /^Pause$/i }));
    await waitFor(() => {
      expect(apiMocks.put).toHaveBeenCalledWith("/monitors/7/deactivate", {});
    });

    // Switch to Recent Checks tab -> renders StatusIcon without visible UP/DOWN text
    await user.click(screen.getByRole("tab", { name: /Recent Checks/i }));
    expect(await screen.findAllByText("95ms")).toHaveLength(2);
    const tbody = container.querySelector("tbody");
    expect(tbody?.querySelector('[data-status="up"]')).not.toBeNull();
    expect(tbody?.querySelector('[data-status="ok"]')).not.toBeNull();
    expect(tbody?.querySelector('[data-status="missing"]')).not.toBeNull();
    expect(tbody?.textContent).not.toMatch(/\b(UP|DOWN)\b/);
  });
});
