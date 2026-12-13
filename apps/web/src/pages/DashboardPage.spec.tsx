import type { ReactElement, ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { DashboardPage } from "./DashboardPage";
import { EnvironmentsQuickGrid } from "./dashboard/components/EnvironmentsQuickGrid";
import {
  QuickBackupDialog,
  type DashboardEnvironment,
} from "./dashboard/components/QuickBackupDialog";

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock("@/lib/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api-client")>();
  return {
    ...actual,
    api: apiMocks,
  };
});
vi.mock("@/lib/websocket", () => ({
  useWebSocketEvent: () => undefined,
}));

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => (
    <div data-testid="recharts-container">{children}</div>
  ),
  BarChart: ({ children }: { children: ReactNode }) => <div data-testid="recharts-barchart">{children}</div>,
  Bar: () => null,
  AreaChart: ({ children }: { children: ReactNode }) => (
    <svg data-testid="recharts-areachart">{children}</svg>
  ),
  Area: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
  PieChart: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pie: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Cell: () => null,
}));

function makeEnvironments(count: number): DashboardEnvironment[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: idx + 1,
    type: idx % 2 === 0 ? "production" : "staging",
    url: `https://site-${idx + 1}.example.com`,
    php_version: idx === 0 ? "8.3" : idx === 1 ? "8.2" : null,
    google_drive_folder_id: idx === 1 ? null : `drive-folder-${idx + 1}`,
    project: { id: idx + 100, name: `Project ${idx + 1}` },
    server: { name: `srv-${(idx % 3) + 1}` },
  }));
}

describe("DashboardPage & widgets", () => {
  beforeEach(() => {
    apiMocks.get.mockReset();
    apiMocks.post.mockReset();
    localStorage.clear();
  });

  it("renders truthful null uptime (—) and zero health counts instead of fake 100% / env fallback", async () => {
    const envs = makeEnvironments(2);
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path === "/environments") return envs;
      if (path === "/dashboard/summary") {
        return {
          projects: { total: 2 },
          servers: { total: 1 },
          clients: { total: 1 },
          monitors: { total: 0, up: 0, down: 0, avgUptime: null },
          domains: { expiringSoon: 0 },
          recentJobs: [],
          runningJobs: [],
          failedJobs24h: [],
        };
      }
      if (path === "/dashboard/attention") return [];
      if (path === "/dashboard/health-scores") return [];
      if (path === "/dashboard/summary-24h") {
        return {
          backupsSucceeded: 0,
          backupsFailed: 0,
          monitorDownEvents: 0,
          monitorDownMinutesTotal: 0,
          syncOperations: 0,
          pluginUpdates: 0,
        };
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    renderWithProviders(<DashboardPage />);

    expect(await screen.findByText("All Systems Operational")).toBeVisible();
    expect(await screen.findByText("No active monitors configured")).toBeVisible();
    expect(screen.queryByText("100%")).not.toBeInTheDocument();

    const uptimeCard = screen.getByText("Monitor Uptime").closest("a");
    expect(uptimeCard).toHaveTextContent("—");

    const healthyRow = screen.getByText(/Healthy \(80\+\)/i).closest("div");
    expect(healthyRow).toHaveTextContent("0");
    expect(screen.getByText(/Critical \(<50\)/i)).toBeVisible();
  });

  it("surfaces unified urgent triage band above fleet when failed jobs or attention items exist", async () => {
    const envs = makeEnvironments(1);
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path === "/environments") return envs;
      if (path === "/dashboard/summary") {
        return {
          projects: { total: 1 },
          servers: { total: 1 },
          clients: { total: 1 },
          monitors: { total: 1, up: 1, down: 0, avgUptime: 99.9 },
          domains: { expiringSoon: 1 },
          recentJobs: [],
          runningJobs: [],
          failedJobs24h: [
            {
              id: 77,
              queue_name: "backups",
              job_type: "backup:create",
              status: "failed",
              progress: 0,
              last_error: "SSH timeout",
              payload: { environmentId: 1 },
              created_at: new Date().toISOString(),
              environment: { id: 1, url: "https://site-1.example.com", project: { id: 100, name: "Project 1" } },
            },
          ],
        };
      }
      if (path === "/dashboard/attention") {
        return [
          {
            id: "att-1",
            severity: "critical",
            type: "domain_expiry",
            title: "SSL expires in 3 days",
            description: "site-1.example.com certificate needs renewal",
            projectId: 100,
            action: "review",
            actionPayload: {},
          },
        ];
      }
      if (path === "/dashboard/health-scores") {
        return [
          {
            environmentId: 1,
            projectId: 100,
            projectName: "Project 1",
            envType: "production",
            url: "https://site-1.example.com",
            score: 42,
            breakdown: {
              backupRecency: 10,
              uptimePct: 10,
              domainExpiry: 5,
              pluginScanFreshness: 10,
              jobFailureRate: 7,
            },
          },
        ];
      }
      if (path === "/dashboard/summary-24h") {
        return {
          backupsSucceeded: 1,
          backupsFailed: 1,
          monitorDownEvents: 0,
          monitorDownMinutesTotal: 0,
          syncOperations: 0,
          pluginUpdates: 0,
        };
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    renderWithProviders(<DashboardPage />);

    const triage = await screen.findByTestId("urgent-triage-band");
    expect(within(triage).getByText("SSH timeout")).toBeVisible();
    expect(within(triage).getByText("SSL expires in 3 days")).toBeVisible();
  });

  it("filters EnvironmentsQuickGrid by search, type, and missing Drive, and caps initial display", async () => {
    const user = userEvent.setup();
    const envs = makeEnvironments(10);

    renderWithProviders(
      <EnvironmentsQuickGrid environments={envs} activeEnvironmentIds={[1]} />,
    );

    // Initially capped at 8 cards with Show all toggle
    expect(screen.getByRole("button", { name: /show all \(10\)/i })).toBeVisible();
    expect(screen.queryByText("Project 10")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /show all \(10\)/i }));
    expect(screen.getByText("Project 10")).toBeVisible();

    // Filter to missing Drive attention
    await user.click(screen.getByRole("button", { name: /needs drive/i }));
    expect(screen.getByText("Project 2")).toBeVisible();
    expect(screen.queryByText("Project 1")).not.toBeInTheDocument();

    // Search with zero matches preserves filter bar and offers Clear filters
    const search = screen.getByPlaceholderText(/filter environments/i);
    await user.type(search, "nonexistent-site");
    expect(screen.getByText(/no environments match/i)).toBeVisible();
    await user.click(screen.getByRole("button", { name: /clear filters/i }));
    expect(screen.getByText("Project 1")).toBeVisible();
  });

  it("syncs QuickBackupDialog selectedEnvId when initialEnvId changes across opens", async () => {
    const envs = makeEnvironments(2);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrap = (ui: ReactElement) => (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>{ui}</MemoryRouter>
      </QueryClientProvider>
    );

    const { rerender } = render(
      wrap(
        <QuickBackupDialog
          open={true}
          onOpenChange={vi.fn()}
          environments={envs}
          initialEnvId={1}
        />,
      ),
    );

    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: /target environment/i })).toHaveTextContent(
        "Project 1",
      );
    });

    rerender(
      wrap(
        <QuickBackupDialog
          open={true}
          onOpenChange={vi.fn()}
          environments={envs}
          initialEnvId={2}
        />,
      ),
    );

    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: /target environment/i })).toHaveTextContent(
        "Project 2",
      );
    });
  });

  it("links Priority Attention items to specific monitor and project-tab routes via attentionHref", async () => {
    const envs = makeEnvironments(1);
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path === "/environments") return envs;
      if (path === "/dashboard/summary") {
        return {
          projects: { total: 1 },
          servers: { total: 1 },
          clients: { total: 1 },
          monitors: { total: 1, up: 0, down: 1, avgUptime: 98.0 },
          domains: { expiringSoon: 0 },
          recentJobs: [],
          runningJobs: [],
          failedJobs24h: [],
        };
      }
      if (path === "/dashboard/attention") {
        return [
          {
            id: "monitor_down_88",
            severity: "critical",
            type: "monitor_down",
            title: "Site is down",
            description: "https://site-1.example.com — HTTP 500",
            environmentId: 5,
            projectId: 100,
            action: "open-monitor",
            actionPayload: { monitorId: 88, environmentId: 5 },
          },
          {
            id: "plugin_scan_stale_5",
            severity: "warning",
            type: "plugin_scan_stale",
            title: "Plugin scan stale",
            description: "Last scan was 35 days ago",
            environmentId: 5,
            projectId: 100,
            action: "trigger-scan",
            actionPayload: { environmentId: 5 },
          },
        ];
      }
      if (path === "/dashboard/health-scores") return [];
      if (path === "/dashboard/summary-24h") {
        return {
          backupsSucceeded: 0,
          backupsFailed: 0,
          monitorDownEvents: 1,
          monitorDownMinutesTotal: 5,
          syncOperations: 0,
          pluginUpdates: 0,
        };
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    renderWithProviders(<DashboardPage />);

    const monitorLink = await screen.findByRole("link", {
      name: /Inspect Site is down/i,
    });
    expect(monitorLink).toHaveAttribute("href", "/monitors/88");

    const pluginLink = screen.getByRole("link", {
      name: /Inspect Plugin scan stale/i,
    });
    expect(pluginLink).toHaveAttribute("href", "/projects/100?tab=plugins&env=5");
  });

  it("prioritizes telemetry and stream above quick environments grid, avoids decorative ping, and shows neutral Local / Unset storage badge", async () => {
    const envs = makeEnvironments(2);
    const oldDate = "2026-01-05T14:20:00.000Z";
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path === "/environments") return envs;
      if (path === "/dashboard/summary") {
        return {
          projects: { total: 2 },
          servers: { total: 1 },
          clients: { total: 1 },
          monitors: { total: 1, up: 1, down: 0, avgUptime: 100 },
          domains: { expiringSoon: 0 },
          recentJobs: [
            {
              id: 91,
              queue_name: "backups",
              job_type: "backup:create",
              status: "completed",
              progress: 100,
              created_at: oldDate,
              environment: {
                id: 1,
                url: "https://site-1.example.com",
                project: { id: 100, name: "Project 1" },
              },
            },
          ],
          runningJobs: [],
          failedJobs24h: [],
        };
      }
      if (path === "/dashboard/attention") return [];
      if (path === "/dashboard/health-scores") return [];
      if (path === "/dashboard/summary-24h") {
        return {
          backupsSucceeded: 1,
          backupsFailed: 0,
          monitorDownEvents: 0,
          monitorDownMinutesTotal: 0,
          syncOperations: 0,
          pluginUpdates: 0,
        };
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    const { container } = renderWithProviders(<DashboardPage />);

    const activityHeading = await screen.findByText(
      /Operational Activity \(Last 24 Hours\)/i,
    );
    const streamHeading = await screen.findByText(/Recent Operations Stream/i);
    const envHeading = await screen.findByText(/Active Environments/i);

    expect(
      activityHeading.compareDocumentPosition(envHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      streamHeading.compareDocumentPosition(envHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // No decorative animate-ping on static Managed Servers KPI card
    const serversCard = screen.getByText("Managed Servers").closest("a");
    expect(serversCard?.querySelector(".animate-ping")).toBeNull();

    // Non-today timestamp includes date (e.g. Jan 5) & project link navigates to project
    const streamCard = streamHeading.closest(".rounded-xl") as HTMLElement;
    const recentProjectLink = within(streamCard).getByRole("link", {
      name: /Project 1/i,
    });
    expect(recentProjectLink).toHaveAttribute("href", "/projects/100");
    expect(streamCard.textContent).toMatch(/Jan\s+5/i);

    // Environments without Google Drive folder render neutral muted label instead of warning alarm
    const unsetBadge = screen.getByText("Local / Unset");
    expect(unsetBadge.closest("span")).not.toHaveClass("text-warning");

    // Primary New Project CTA links directly to /projects?create=1
    const newProjectLink = screen.getByRole("link", { name: /New Project/i });
    expect(newProjectLink).toHaveAttribute("href", "/projects?create=1");
  });

  it("renders Fleet Health Drivers, Fleet Readiness mix, 7d Trend AreaChart switch, and collapsible warning triage", async () => {
    const user = userEvent.setup();
    const envs = makeEnvironments(3);
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path === "/environments") return envs;
      if (path === "/dashboard/summary") {
        return {
          projects: { total: 2 },
          servers: { total: 2 },
          clients: { total: 1 },
          monitors: { total: 2, up: 2, down: 0, avgUptime: 99.5 },
          domains: { expiringSoon: 0 },
          recentJobs: [],
          runningJobs: [],
          failedJobs24h: [],
        };
      }
      if (path === "/dashboard/attention") {
        return [
          {
            id: "warn-1",
            severity: "warning",
            type: "backup_overdue",
            title: "Backup overdue",
            description: "https://site-1.example.com — 12 days ago",
            projectId: 100,
            environmentId: 1,
            action: "trigger-backup",
            actionPayload: {},
          },
          {
            id: "warn-2",
            severity: "warning",
            type: "backup_overdue",
            title: "Backup overdue",
            description: "https://site-2.example.com — No backup recorded",
            projectId: 101,
            environmentId: 2,
            action: "trigger-backup",
            actionPayload: {},
          },
        ];
      }
      if (path === "/dashboard/health-scores") {
        return [
          {
            environmentId: 1,
            projectId: 100,
            projectName: "Project 1",
            envType: "production",
            url: "https://site-1.example.com",
            score: 45,
            breakdown: {
              backupRecency: 0,
              uptimePct: 25,
              domainExpiry: 20,
              pluginScanFreshness: 0,
              jobFailureRate: 0,
            },
          },
        ];
      }
      if (path === "/dashboard/summary-24h") {
        return {
          backupsSucceeded: 1,
          backupsFailed: 0,
          monitorDownEvents: 0,
          monitorDownMinutesTotal: 0,
          syncOperations: 2,
          pluginUpdates: 1,
          dailyTrend: [
            {
              date: "2026-12-11",
              label: "Fri",
              backupsOk: 2,
              backupsFailed: 0,
              syncOps: 1,
              pluginUpdates: 0,
              downEvents: 0,
            },
            {
              date: "2026-12-12",
              label: "Sat",
              backupsOk: 1,
              backupsFailed: 0,
              syncOps: 2,
              pluginUpdates: 1,
              downEvents: 0,
            },
          ],
        };
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    renderWithProviders(<DashboardPage />);

    // Health Score Drivers breakdown visible
    expect(await screen.findByText(/Health Score Drivers/i)).toBeVisible();
    expect(screen.getByText(/Backup Recency/i)).toBeVisible();
    expect(screen.getByText(/Plugin Scans/i)).toBeVisible();

    // Fleet Readiness & Mix visual card + PHP runtime distribution visible
    expect(screen.getByText(/Fleet Readiness & Mix/i)).toBeVisible();
    expect(screen.getByText(/Offsite Drive Coverage/i)).toBeVisible();
    expect(screen.getByText(/PHP Runtime Mix/i)).toBeVisible();
    expect(screen.getAllByText(/PHP 8\.3/i).length).toBeGreaterThanOrEqual(1);
    expect(document.querySelector("span.rounded-full.bg-success")).toBeNull();

    // Toggle to 7d Trend AreaChart
    const trendBtn = screen.getByRole("button", { name: /7d Trend/i });
    await user.click(trendBtn);
    expect(screen.getByTestId("recharts-areachart")).toBeInTheDocument();

    // Warning-only triage is compact until expanded
    const triageBand = screen.getByTestId("urgent-triage-band");
    expect(triageBand).toHaveTextContent(/2 overdue backups/i);
    expect(
      within(triageBand).queryByText(/https:\/\/site-1\.example\.com — 12 days ago/i),
    ).not.toBeInTheDocument();

    await user.click(within(triageBand).getByRole("button", { name: /Show items/i }));
    expect(
      within(triageBand).getByText(/https:\/\/site-1\.example\.com — 12 days ago/i),
    ).toBeVisible();
  });
});
