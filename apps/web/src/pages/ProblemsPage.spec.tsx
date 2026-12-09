import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/store/auth.store";
import { renderWithProviders } from "@/test/render-with-providers";
import { ProblemsPage } from "./ProblemsPage";

const apiGetMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api-client", () => ({
  api: {
    get: apiGetMock,
  },
}));

describe("ProblemsPage", () => {
  beforeEach(() => {
    apiGetMock.mockReset();
    useAuthStore.setState({
      user: {
        id: 1,
        email: "ops@example.test",
        name: "Ops User",
        roles: ["maintainer"],
      },
      accessToken: "token",
    });
  });

  it("routes monitor_down and no_monitor to monitors instead of project backups", async () => {
    apiGetMock.mockResolvedValue([
      {
        id: "monitor_down_12",
        severity: "critical",
        type: "monitor_down",
        title: "Site is down",
        description: "https://site.test — HTTP 500",
        environmentId: 7,
        projectId: 3,
        action: "open-monitor",
        actionPayload: { monitorId: 12, environmentId: 7 },
      },
      {
        id: "no_monitor_8",
        severity: "info",
        type: "no_monitor",
        title: "No monitor configured",
        description: "https://new.test has no uptime monitor",
        environmentId: 8,
        projectId: 3,
        action: "open-monitors",
        actionPayload: { environmentId: 8 },
      },
    ]);

    renderWithProviders(<ProblemsPage />);

    const reviewLinks = await screen.findAllByRole("link", { name: /Review/i });
    expect(reviewLinks[0]).toHaveAttribute("href", "/monitors/12");
    expect(reviewLinks[1]).toHaveAttribute("href", "/monitors");
  });
});
