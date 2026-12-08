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

  it("renders both minor and major update actions and sends target_version", async () => {
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.includes("job_type=wp:core-check")) {
        return {
          data: [
            {
              id: 48467,
              execution_log: {
                current_version: "6.7.1",
                updates: [
                  { version: "6.7.12", update_type: "minor" },
                  { version: "7.1.5", update_type: "major" },
                ],
              },
            },
          ],
        };
      }
      return {};
    });
    apiMocks.post.mockResolvedValue({
      jobExecutionId: 901,
      bullJobId: "core-update-901",
    });

    renderWithProviders(
      <WpCoreTab
        environments={[
          { id: 27, type: "staging", server: { name: "Lamah Staging" } },
        ]}
      />,
    );

    const majorBtn = await screen.findByRole("button", {
      name: /Update to 7\.1\.5/i,
    });
    expect(
      screen.getByRole("button", { name: /Update to 6\.7\.12/i }),
    ).toBeVisible();

    await userEvent.click(majorBtn);

    expect(apiMocks.post).toHaveBeenCalledWith(
      "/environments/27/wp-actions/core/update",
      expect.objectContaining({
        target_version: "7.1.5",
      }),
    );
  });

  it("keeps failed core update error alert visible and offers Sync Lockfile & Retry", async () => {
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.includes("job_type=wp:core-check")) {
        return {
          data: [
            {
              id: 48467,
              execution_log: {
                current_version: "6.7.1",
                updates: [{ version: "7.1.5", update_type: "major" }],
              },
            },
          ],
        };
      }
      if (path === "/job-executions/48468/log") {
        return {
          id: 48468,
          status: "failed",
          last_error:
            "Composer lockfile mismatch blocked partial core update: wpackagist-plugin/contact-form-7 (^6.1 vs locked 5.9.8)",
          execution_log: [],
        };
      }
      return {};
    });
    apiMocks.post.mockResolvedValue({
      jobExecutionId: 48468,
      bullJobId: "core-update-48468",
    });

    renderWithProviders(
      <WpCoreTab
        environments={[
          { id: 27, type: "staging", server: { name: "Lamah Staging" } },
        ]}
      />,
    );

    const updateBtn = await screen.findByRole("button", {
      name: /Update to 7\.1\.5/i,
    });
    await userEvent.click(updateBtn);

    const retrySyncBtn = await screen.findByRole("button", {
      name: /Sync Lockfile & Retry/i,
    });
    expect(retrySyncBtn).toBeVisible();

    await userEvent.click(retrySyncBtn);
    expect(apiMocks.post).toHaveBeenLastCalledWith(
      "/environments/27/wp-actions/core/update",
      expect.objectContaining({
        target_version: "7.1.5",
        sync_lockfile: true,
      }),
    );
  });
});
