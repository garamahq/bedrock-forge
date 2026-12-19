import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-error";
import { renderWithProviders } from "@/test/render-with-providers";
import { PluginsTab } from "./PluginsTab";

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));
const toastMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api-client", () => ({ api: apiMocks }));
vi.mock("@/lib/websocket", () => ({
  useWebSocketEvent: () => undefined,
  useSubscribeEnvironment: () => undefined,
}));
vi.mock("@/hooks/use-toast", () => ({ toast: toastMock }));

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

describe("PluginsTab GitHub Release workflow", () => {
  beforeEach(() => {
    apiMocks.get.mockReset();
    apiMocks.post.mockReset();
    apiMocks.put.mockReset();
    apiMocks.patch.mockReset();
    apiMocks.delete.mockReset();
    toastMock.mockReset();
  });

  it("renders GitHub Catalog on standard/unscanned environments with working /settings/integrations?subtab=github link", async () => {
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.startsWith("/plugin-scans/environment/5?limit=1")) {
        return {
          items: [
            {
              id: 269,
              scanned_at: "2026-12-07T10:00:00Z",
              plugins: {
                is_bedrock: false,
                plugins: [],
              },
            },
          ],
        };
      }
      if (path === "/custom-plugins") return [];
      if (path === "/plugin-scans/environment/5/custom-plugins") return [];
      if (path === "/settings/github/status") return { configured: false };
      return {};
    });

    renderWithProviders(
      <PluginsTab
        projectId={5}
        environments={[
          { id: 5, type: "staging", server: { name: "Lamah Staging" } },
        ]}
      />,
    );

    expect(await screen.findByText(/GitHub Catalog/i)).toBeVisible();
    const tokenLinks = screen.getAllByRole("link", { name: /GitHub Token/i });
    expect(tokenLinks[0]).toHaveAttribute(
      "href",
      "/settings/integrations?subtab=github",
    );
  });

  it("shows Link GitHub action on manual plugins like mis-booking-system and opens prefilled dialog", async () => {
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.startsWith("/plugin-scans/environment/5?limit=1")) {
        return {
          items: [
            {
              id: 269,
              scanned_at: "2026-12-07T10:00:00Z",
              plugins: {
                is_bedrock: true,
                plugins: [
                  {
                    slug: "mis-booking-system",
                    name: "MIS Booking System",
                    version: "1.7.6",
                    latest_version: null,
                    update_available: false,
                    author: "Lamah Web Dev Team",
                    plugin_uri: null,
                    description: "Custom booking system for Misaha",
                    managed_by_composer: false,
                    composer_constraint: null,
                    managed_by_monorepo: false,
                    status: "active",
                  },
                ],
              },
            },
          ],
        };
      }
      if (path === "/custom-plugins") return [];
      if (path === "/plugin-scans/environment/5/custom-plugins") return [];
      if (path === "/settings/github/status") return { configured: true };
      if (path.includes("plugin-update-schedule")) return null;
      return {};
    });

    renderWithProviders(
      <PluginsTab
        projectId={5}
        environments={[
          { id: 5, type: "staging", server: { name: "Lamah Staging" } },
        ]}
      />,
    );

    const linkBtn = await screen.findByRole("button", {
      name: /Link GitHub/i,
    });
    await userEvent.click(linkBtn);

    expect(await screen.findByDisplayValue("MIS Booking System")).toBeVisible();
    expect(screen.getByDisplayValue("mis-booking-system")).toBeVisible();
  });

  it("reports per-plugin failures with translated reasons on partial bulk deletion via Promise.allSettled", async () => {
    const user = userEvent.setup();
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.startsWith("/plugin-scans/environment/5?limit=1")) {
        return {
          items: [
            {
              id: 270,
              scanned_at: "2026-12-08T10:00:00Z",
              plugins: {
                is_bedrock: true,
                plugins: [
                  {
                    slug: "akismet",
                    name: "Akismet",
                    version: "5.3.5",
                    latest_version: null,
                    update_available: false,
                    author: "Automattic",
                    plugin_uri: null,
                    description: "Anti-spam",
                    managed_by_composer: true,
                    composer_constraint: "^5.3",
                    managed_by_monorepo: false,
                    status: "inactive",
                  },
                  {
                    slug: "woocommerce",
                    name: "WooCommerce",
                    version: "9.4.2",
                    latest_version: null,
                    update_available: false,
                    author: "Automattic",
                    plugin_uri: null,
                    description: "Ecommerce",
                    managed_by_composer: false,
                    composer_constraint: null,
                    managed_by_monorepo: false,
                    status: "active",
                  },
                ],
              },
            },
          ],
        };
      }
      if (path === "/custom-plugins") return [];
      if (path === "/plugin-scans/environment/5/custom-plugins") return [];
      if (path === "/settings/github/status") return { configured: false };
      if (path.includes("plugin-update-schedule")) return null;
      return {};
    });

    apiMocks.delete.mockImplementation(async (path: string) => {
      if (path.endsWith("/plugins/woocommerce")) {
        throw new ApiError({
          message: "Cannot remove manually installed plugin without backup",
          status: 400,
          statusText: "Bad Request",
        });
      }
      return { jobExecutionId: 901, bullJobId: "job-901" };
    });

    renderWithProviders(
      <PluginsTab
        projectId={5}
        environments={[
          { id: 5, type: "staging", server: { name: "Lamah Staging" } },
        ]}
      />,
    );

    await screen.findByText("Akismet");
    const selectAll = screen.getByRole("checkbox", {
      name: /Select all plugins/i,
    });
    await user.click(selectAll);

    await user.click(screen.getByRole("button", { name: /^Delete$/i }));
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("button", { name: /^Confirm$/i }));

    await waitFor(() => {
      expect(apiMocks.delete).toHaveBeenCalledTimes(2);
    });

    const alertBanner = await screen.findByRole("alert");
    expect(alertBanner).toHaveTextContent(
      /Cannot remove manually installed plugin without backup/i,
    );
    expect(within(alertBanner).getByText(/woocommerce/i)).toBeVisible();
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        variant: "destructive",
      }),
    );
    const toastPayload = JSON.stringify(toastMock.mock.calls);
    expect(toastPayload).not.toContain("Some deletions might have failed.");
    expect(toastPayload).toContain("woocommerce");
  });

  it("focuses Installed plugins by default on populated sites and opens GitHub Catalog directly at the top when selected", async () => {
    const user = userEvent.setup();
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.startsWith("/plugin-scans/environment/5?limit=1")) {
        return {
          items: [
            {
              id: 271,
              scanned_at: "2026-12-08T10:00:00Z",
              plugins: {
                is_bedrock: true,
                plugins: [
                  {
                    slug: "akismet",
                    name: "Akismet",
                    version: "5.3.5",
                    latest_version: null,
                    update_available: false,
                    author: "Automattic",
                    plugin_uri: null,
                    description: "Anti-spam",
                    managed_by_composer: true,
                    composer_constraint: "^5.3",
                    managed_by_monorepo: false,
                    status: "active",
                  },
                ],
              },
            },
          ],
        };
      }
      if (path === "/custom-plugins") return [];
      if (path === "/plugin-scans/environment/5/custom-plugins") return [];
      if (path === "/settings/github/status") return { configured: true };
      if (path.includes("plugin-update-schedule")) return null;
      return {};
    });

    renderWithProviders(
      <PluginsTab
        projectId={5}
        hideEnvSelector
        environments={[
          { id: 5, type: "staging", server: { name: "Lamah Staging" } },
        ]}
      />,
    );

    expect(await screen.findByText("Akismet")).toBeVisible();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();

    const sectionsGroup = screen.getByRole("group", {
      name: /Plugin workspace sections/i,
    });
    const githubBtn = within(sectionsGroup).getByRole("button", {
      name: /GitHub Catalog/i,
    });
    await user.click(githubBtn);

    expect(
      await screen.findByRole("button", { name: /Register GitHub Plugin/i }),
    ).toBeVisible();
    expect(screen.queryByText("Akismet")).not.toBeInTheDocument();
  });
});
