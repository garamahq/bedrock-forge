import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/store/auth.store";
import { renderWithProviders } from "@/test/render-with-providers";
import { ProblemsPage } from "./ProblemsPage";

const apiGetMock = vi.hoisted(() => vi.fn());
const apiPostMock = vi.hoisted(() => vi.fn());
const apiPatchMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api-client", () => ({
  api: {
    get: apiGetMock,
    post: apiPostMock,
    patch: apiPatchMock,
  },
}));

describe("ProblemsPage", () => {
  beforeEach(() => {
    apiGetMock.mockReset();
    apiPostMock.mockReset();
    apiPatchMock.mockReset();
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

  it("lets admins dismiss security findings as false positives directly from Work Queue", async () => {
    useAuthStore.setState({
      user: {
        id: 1,
        email: "admin@example.test",
        name: "Admin User",
        roles: ["admin"],
      },
      accessToken: "token",
    });

    apiGetMock.mockImplementation((url: string) => {
      if (url === "/dashboard/attention") return Promise.resolve([]);
      if (url.startsWith("/security/findings")) {
        return Promise.resolve({
          data: [
            {
              id: 76,
              severity: "critical",
              status: "new",
              title: "1 file(s) with suspicious names detected",
              description: "wp-includes/Text/Diff/Engine/shell.php",
              category: "SUSPICIOUS_FILES",
              incident_id: null,
            },
          ],
          total: 1,
        });
      }
      return Promise.resolve({ data: [], total: 0 });
    });
    apiPostMock.mockResolvedValue({ status: "false_positive" });

    renderWithProviders(<ProblemsPage />);

    const fpButton = await screen.findByRole("button", {
      name: /False Positive/i,
    });
    fireEvent.click(fpButton);

    await waitFor(() => {
      expect(apiPostMock).toHaveBeenCalledWith(
        "/security/findings/76/transition",
        expect.objectContaining({ status: "false_positive" }),
      );
    });
  });
});
