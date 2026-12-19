import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { useAuthStore } from "@/store/auth.store";
import { ServersPage } from "./ServersPage";

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));
const toastMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api-client", () => ({ api: apiMocks }));
vi.mock("@/hooks/use-toast", () => ({ toast: toastMock }));

describe("ServersPage feature verification", () => {
  beforeEach(() => {
    apiMocks.get.mockReset();
    apiMocks.post.mockReset();
    toastMock.mockReset();

    useAuthStore.setState({
      accessToken: "token",
      user: {
        id: 1,
        email: "admin@lamah.com",
        name: "Admin",
        roles: ["admin"],
      },
    });

    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.startsWith("/servers?")) {
        return {
          total: 1,
          items: [
            {
              id: 7,
              name: "Lamah Clients",
              ip_address: "78.46.41.81",
              ssh_port: 22,
              ssh_user: "root",
              provider: "Hetzner",
              status: "online",
              cyberpanel_version: "3.0.22",
              os_name: "Ubuntu 24.04",
              memory_used_mb: 8192,
              memory_total_mb: 32768,
              disk_used_gb: 80,
              disk_total_gb: 400,
              cpu_usage: 14,
              cpu_cores: 8,
              load_1m: 0.45,
              uptime_seconds: 86400,
              last_reboot_at: "2026-12-17T08:00:00Z",
              pending_updates: 0,
              pending_security_updates: 0,
            },
          ],
        };
      }
      if (path === "/servers/7/ssh-health") {
        return {
          active: 0,
          idle: 1,
          total: 1,
          maxConnections: 5,
          status: "healthy",
        };
      }
      return {};
    });
  });

  it("shows a destructive unreachable toast when Test Connection returns { success: false }", async () => {
    const user = userEvent.setup();
    apiMocks.post.mockResolvedValueOnce({
      success: false,
      message: "connect ECONNREFUSED 78.46.41.81:22",
    });

    renderWithProviders(<ServersPage />);
    expect(await screen.findByText("Lamah Clients")).toBeVisible();

    await user.click(
      screen.getByRole("button", { name: /Test Connection for Lamah Clients/i }),
    );

    await waitFor(() => {
      expect(toastMock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Server #7 is unreachable",
          description: "connect ECONNREFUSED 78.46.41.81:22",
          variant: "destructive",
        }),
      );
    });
  });

  it("shows a destructive toast when Refresh Telemetry returns an offline alert", async () => {
    const user = userEvent.setup();
    apiMocks.post.mockResolvedValueOnce({
      alerts: [
        {
          type: "offline",
          level: "critical",
          message: "Server probe failed: SSH authentication failed",
        },
      ],
    });

    renderWithProviders(<ServersPage />);
    expect(await screen.findByText("Lamah Clients")).toBeVisible();

    await user.click(
      screen.getByRole("button", { name: /Refresh Telemetry for Lamah Clients/i }),
    );

    await waitFor(() => {
      expect(toastMock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Telemetry probe failed for server #7",
          description: "Server probe failed: SSH authentication failed",
          variant: "destructive",
        }),
      );
    });
  });
});
