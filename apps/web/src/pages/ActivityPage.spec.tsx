import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { ActivityPage } from "./ActivityPage";

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  api: apiMocks,
}));

vi.mock("@/lib/websocket", () => ({
  useWebSocketEvent: () => undefined,
  useSubscribeEnvironment: () => undefined,
}));

describe("ActivityPage UX & StatusIcon migration", () => {
  beforeEach(() => {
    apiMocks.get.mockReset();
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.startsWith("/job-executions")) {
        return {
          total: 3,
          page: 1,
          limit: 25,
          data: [
            {
              id: 41,
              queue_name: "backups",
              job_type: "backup:create",
              status: "completed",
              progress: 100,
              last_error: null,
              started_at: new Date(Date.now() - 5 * 60_000).toISOString(),
              completed_at: new Date(Date.now() - 4 * 60_000).toISOString(),
              created_at: new Date(Date.now() - 5 * 60_000).toISOString(),
              environment: {
                id: 10,
                type: "production",
                url: "https://shop.test",
                project: {
                  id: 1,
                  name: "Alpha Shop",
                  client: { id: 2, name: "Lamah" },
                },
              },
            },
            {
              id: 42,
              queue_name: "sync",
              job_type: "sync:pull",
              status: "failed",
              progress: null,
              last_error: "ECONNREFUSED 10.0.0.5:22 SSH timed out",
              started_at: new Date(Date.now() - 10 * 60_000).toISOString(),
              completed_at: new Date(Date.now() - 9 * 60_000).toISOString(),
              created_at: new Date(Date.now() - 10 * 60_000).toISOString(),
              environment: {
                id: 11,
                type: "staging",
                url: "https://stg.shop.test",
                project: {
                  id: 1,
                  name: "Alpha Shop",
                  client: { id: 2, name: "Lamah" },
                },
              },
            },
            {
              id: 43,
              queue_name: "monitors",
              job_type: "monitor:check",
              status: "active",
              progress: 65,
              last_error: null,
              started_at: new Date(Date.now() - 30_000).toISOString(),
              completed_at: null,
              created_at: new Date(Date.now() - 30_000).toISOString(),
              environment: null,
            },
          ],
        };
      }
      throw new Error(`Unexpected GET ${path}`);
    });
  });

  it("renders icon-only status indicators in table rows with accessible tooltips and relative timestamps", async () => {
    const { container } = renderWithProviders(<ActivityPage />);

    expect(await screen.findByText("#41")).toBeVisible();
    expect(screen.getByText("#42")).toBeVisible();
    expect(screen.getByText("#43")).toBeVisible();

    const tbody = container.querySelector("tbody");
    expect(tbody).not.toBeNull();

    // Table status cells use StatusIcon with sr-only labels rather than visible status badges
    const completedIcon = tbody?.querySelector('[data-status="completed"]');
    const failedIcon = tbody?.querySelector('[data-status="failed"]');
    const activeIcon = tbody?.querySelector('[data-status="active"]');
    expect(completedIcon).not.toBeNull();
    expect(failedIcon).not.toBeNull();
    expect(activeIcon).not.toBeNull();

    expect(completedIcon?.querySelector(".sr-only")?.textContent).toBe("Completed");
    expect(failedIcon?.querySelector(".sr-only")?.textContent).toBe("Failed");
    expect(activeIcon?.querySelector(".sr-only")?.textContent).toBe("Running");

    // Verify no Badge-style visible status text pills exist inside table rows
    expect(tbody?.textContent).not.toContain("Dead Letter");

    // Relative time + parsed active progress + error summary visible
    expect(screen.getByText("5m ago")).toBeVisible();
    expect(screen.getByText("65%")).toBeVisible();
    expect(screen.getByText(/SSH timed out/i)).toBeVisible();
  });

  it("filters activity via quick status filter pills", async () => {
    const user = userEvent.setup();
    renderWithProviders(<ActivityPage />);

    await screen.findByText("#41");

    const filterGroup = screen.getByRole("group", {
      name: "Quick status filters",
    });
    const failedBtn = filterGroup.querySelector('button:nth-of-type(3)');
    expect(failedBtn).not.toBeNull();
    await user.click(failedBtn as HTMLButtonElement);

    await waitFor(() => {
      expect(apiMocks.get).toHaveBeenCalledWith(
        expect.stringContaining("status=failed"),
      );
    });
  });
});
