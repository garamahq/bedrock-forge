import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { WpCoreTab } from "./WpCoreTab";

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({ api: apiMocks }));
vi.mock("@/lib/websocket", () => ({
  useWebSocketEvent: () => undefined,
  useSubscribeEnvironment: () => undefined,
}));
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));

beforeAll(() => {
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = () => false;
  }
  if (!Element.prototype.releasePointerCapture) {
    Element.prototype.releasePointerCapture = () => undefined;
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => undefined;
  }
});

describe("WpCoreTab", () => {
  beforeEach(() => {
    apiMocks.get.mockReset();
    apiMocks.post.mockReset();
  });

  it("displays detected version and available updates from structured core-check result", async () => {
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.includes("job_type=wp:core-check")) {
        return { data: [] };
      }
      if (path === "/job-executions/55/log") {
        return {
          id: 55,
          status: "completed",
          execution_log: {
            current_version: "6.7.1",
            updates: [{ version: "6.9", update_type: "major" }],
          },
        };
      }
      return {};
    });
    apiMocks.post.mockResolvedValue({
      jobExecutionId: 55,
      bullJobId: "core-job-55",
    });

    renderWithProviders(
      <WpCoreTab
        environments={[
          { id: 10, type: "staging", server: { name: "Lamah Staging" } },
        ]}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: /Check Version/i }));

    expect(await screen.findByText("6.7.1")).toBeVisible();
    expect(screen.getByText(/Update available: 6.9/i)).toBeVisible();
    expect(
      screen.getByRole("button", { name: /Update to 6.9/i }),
    ).toBeVisible();
    expect(screen.queryByText(/Detection in progress/i)).not.toBeInTheDocument();
  });

  it("never misreports 'Detection in progress' or 'Core is up to date' on array step logs", async () => {
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.includes("job_type=wp:core-check")) {
        return {
          data: [
            {
              id: 48461,
              execution_log: [
                { step: "WP Core check complete", detail: "version=6.9 updates=2" },
              ],
            },
          ],
        };
      }
      return {};
    });

    renderWithProviders(
      <WpCoreTab
        environments={[
          { id: 10, type: "staging", server: { name: "Lamah Staging" } },
        ]}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Run a version check to see the current WordPress core status/i),
      ).toBeVisible();
    });
    expect(screen.queryByText(/Detection in progress/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Core is up to date/i)).not.toBeInTheDocument();
  });
});
