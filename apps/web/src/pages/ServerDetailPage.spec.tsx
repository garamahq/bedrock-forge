import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/store/auth.store";
import { ServerDetailPage } from "./ServerDetailPage";

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
}));
const toastMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api-client", () => ({ api: apiMocks }));
vi.mock("@/hooks/use-toast", () => ({ toast: toastMock }));

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  AreaChart: ({ children }: { children: ReactNode }) => <svg>{children}</svg>,
  Area: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
}));

const baseServer = {
  id: 2,
  name: "Local Host (lamah-loq)",
  ip_address: "172.23.0.1",
  ssh_port: 22,
  ssh_user: "lamah-loq",
  provider: "Hetzner",
  status: "online",
  cyberpanel_version: "3.0.22",
  os_name: "Ubuntu 26.04",
  kernel_version: "7.0.0-44-generic",
  ols_version: null,
  cpu_cores: 16,
  uptime_seconds: 14220,
  created_at: "2026-12-01T00:00:00Z",
  environments: [
    {
      id: 10,
      type: "production",
      url: "https://example.test",
      root_path: "/var/www/site",
      google_drive_folder_id: null,
      project: { id: 1, name: "Site One", client: { id: 1, name: "Client" } },
    },
    {
      id: 11,
      type: "staging",
      url: "https://staging.example.test",
      root_path: "/var/www/staging",
      google_drive_folder_id: null,
      project: { id: 1, name: "Site One", client: { id: 1, name: "Client" } },
    },
  ],
  _count: { environments: 2 },
};

const baseStats = {
  cpu_cores: 16,
  cpu_usage: 14,
  memory_used_mb: 7372,
  memory_total_mb: 23244,
  swap_used_mb: 0,
  swap_total_mb: 0,
  disk_used_gb: 418,
  disk_total_gb: 467,
  uptime_seconds: 14220,
  last_reboot_at: "2026-12-18T08:00:00Z",
  load_average: [1.17, 1.05, 0.98],
  ping_ms: 4,
  os_name: "Ubuntu 26.04",
  kernel_version: "7.0.0-44-generic",
  cyberpanel_version: "3.0.22",
  ols_version: null,
  reboot_required: false,
  pending_updates: 279,
  pending_security_updates: 166,
  raid_status: null,
  raid_detail: null,
  smart_status: "passed",
  failed_services_count: 0,
  failed_services: [],
  top_processes: [
    { pid: "123", user: "root", cpu: "4.2%", mem: "1.1%", command: "node" },
  ],
  alerts: [
    {
      type: "disk",
      level: "critical",
      message: "Disk usage is at 90% (418/467 GB)",
    },
    {
      type: "disk",
      level: "warning",
      message: "Duplicate disk warning should be deduplicated",
    },
  ],
};

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/servers/2"]}>
        <Routes>
          <Route path="/servers/:id" element={<ServerDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("ServerDetailPage Unslop layout & functionality", () => {
  beforeEach(() => {
    apiMocks.get.mockReset();
    apiMocks.post.mockReset();
    apiMocks.put.mockReset();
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
      if (path.startsWith("/servers/2?")) return baseServer;
      if (path === "/servers/2/stats") return baseStats;
      if (path.startsWith("/servers/2/metrics")) return [];
      if (path === "/servers/2/ssh-health") {
        return {
          active: 0,
          idle: 1,
          total: 1,
          maxConnections: 15,
          status: "healthy",
        };
      }
      if (path === "/servers/2/cyberpanel/credentials") return null;
      return {};
    });
  });

  it("removes max-w-5xl dead space, keeps single status bar and 4 metric cards, hides healthy systemd and SSH Pool", async () => {
    const { container } = renderPage();

    expect(await screen.findByText("Local Host (lamah-loq)")).toBeVisible();
    expect(container.querySelector(".max-w-5xl")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /All Servers/i }),
    ).not.toBeInTheDocument();

    // Connection & Credentials card and inline SSH Pool are removed from overview
    expect(
      screen.queryByText(/Connection & Credentials/i),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/SSH Pool/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Systemd Health/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Uptime & Last Reboot/i)).not.toBeInTheDocument();

    // Status bar has host, OS, kernel, and uptime in one place
    expect(screen.getByText(/lamah-loq@172\.23\.0\.1:22/)).toBeVisible();
    expect(screen.getByText(/Kernel 7\.0\.0-44-generic/)).toBeVisible();
    expect(screen.getByText(/up 3h 57m/)).toBeVisible();

    // Strictly 4 core cards and no `upd` jargon
    expect(await screen.findByText("14%")).toBeVisible();
    expect(screen.getByText("32%")).toBeVisible();
    expect(screen.getByText("90%")).toBeVisible();
    expect(screen.getByText("166 security")).toBeVisible();
    expect(screen.queryByText(/\bupd\b/i)).not.toBeInTheDocument();
  });

  it("deduplicates disk alert and opens Disk Usage modal instead of View Processes", async () => {
    const user = userEvent.setup();
    renderPage();

    const alerts = await screen.findAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent("Disk usage is at 90%");
    expect(
      screen.queryByRole("button", { name: /View Processes/i }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Disk Usage/i }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Disk Usage (Local Host (lamah-loq))");
    expect(dialog).toHaveTextContent("418.0 / 467.0 GB (90%)");
    expect(dialog).toHaveTextContent("Free Space");
    expect(dialog).toHaveTextContent("49.0 GB");
  });

  it("exposes SSH Pool and real Test Connection inside ServerFormDialog Advanced section", async () => {
    const user = userEvent.setup();
    apiMocks.post.mockResolvedValueOnce({
      success: false,
      message: "SSH timeout",
    });

    renderPage();
    expect(await screen.findByText("Local Host (lamah-loq)")).toBeVisible();

    await user.click(screen.getByRole("button", { name: /^Edit$/i }));
    const dialog = await screen.findByRole("dialog");
    await user.click(
      await screen.findByRole("button", { name: /Advanced & SSH Pool/i }),
    );

    expect(await screen.findByText(/Max 15/)).toBeVisible();

    const modalTestBtn = dialog.querySelector(
      "button",
    ) as HTMLElement | null;
    expect(modalTestBtn).not.toBeNull();
    const testBtns = screen.getAllByRole("button", { name: /Test Connection/i });
    await user.click(testBtns[testBtns.length - 1]);

    await waitFor(() => {
      expect(toastMock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Server is unreachable",
          description: "SSH timeout",
          variant: "destructive",
        }),
      );
    });
  });
});
