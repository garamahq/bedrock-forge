import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { PluginsTab } from "./PluginsTab";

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

describe("PluginsTab GitHub Release workflow", () => {
  beforeEach(() => {
    apiMocks.get.mockReset();
    apiMocks.post.mockReset();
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
});
