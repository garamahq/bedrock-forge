import { render, screen } from "@testing-library/react";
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
});
