import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/store/auth.store";
import { useUiStore } from "@/store/ui.store";
import { SidebarInner } from "./Sidebar";

const apiGetMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api-client", () => ({
  api: {
    get: apiGetMock,
  },
}));

function renderSidebar({
  route = "/dashboard",
  collapsed = false,
  roles = ["admin"],
  preloadedAttentionCount = 0,
  preloadedFailedJobs = 0,
}: {
  route?: string;
  collapsed?: boolean;
  roles?: string[];
  preloadedAttentionCount?: number;
  preloadedFailedJobs?: number;
} = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  if (preloadedAttentionCount > 0) {
    queryClient.setQueryData(
      ["dashboard-attention"],
      Array.from({ length: preloadedAttentionCount }, (_, i) => ({
        id: `att-${i}`,
      })),
    );
  }
  if (preloadedFailedJobs > 0) {
    queryClient.setQueryData(["dashboard-summary"], {
      failedJobs24h: Array.from({ length: preloadedFailedJobs }, (_, i) => ({
        id: i + 1,
      })),
    });
  }

  useAuthStore.setState({
    user: {
      id: 1,
      email: "admin@bedrockforge.local",
      name: "Administrator",
      roles,
    },
    accessToken: "token-1",
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <SidebarInner collapsed={collapsed} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Sidebar navigation & UX standards", () => {
  beforeEach(() => {
    apiGetMock.mockReset();
    useUiStore.setState({
      sidebarCollapsed: false,
      collapsedNavSections: [],
      darkMode: false,
    } as Partial<ReturnType<typeof useUiStore.getState>>);
  });

  it("renders 4 streamlined sections with Work Queue in Overview and Notification Channels in System & Admin", () => {
    renderSidebar({ route: "/projects" });

    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getByText("Overview")).toBeInTheDocument();
    expect(within(nav).getByText("Infrastructure")).toBeInTheDocument();
    expect(within(nav).getByText("Clients & Billing")).toBeInTheDocument();
    expect(within(nav).getByText("System & Admin")).toBeInTheDocument();

    expect(
      within(nav).getByRole("link", { name: /Work Queue/i }),
    ).toBeInTheDocument();
    expect(
      within(nav).getByRole("link", { name: /Notification Channels/i }),
    ).toBeInTheDocument();

    // Footer keeps role/version without duplicating Header's dark-mode switcher
    expect(
      screen.queryByRole("button", { name: /Switch to (dark|light) mode/i }),
    ).not.toBeInTheDocument();
  });

  it("uses segment-boundary route matching and preserves explicit active highlight when collapsed", () => {
    const { unmount } = renderSidebar({
      route: "/projects/42",
      collapsed: true,
    });

    const projectsLink = screen.getByRole("link", { name: /Projects/i });
    expect(projectsLink).toHaveAttribute("aria-current", "page");
    expect(projectsLink.className).toContain("ring-1");
    unmount();

    renderSidebar({ route: "/projects-archive", collapsed: false });
    const inactiveProjects = screen.getByRole("link", { name: /Projects/i });
    expect(inactiveProjects).not.toHaveAttribute("aria-current", "page");
  });

  it("surfaces live Work Queue badge count from cached triage telemetry and supports collapsible sections", async () => {
    const user = userEvent.setup();
    renderSidebar({
      route: "/dashboard",
      preloadedAttentionCount: 3,
      preloadedFailedJobs: 2,
    });

    const workQueueLink = screen.getByRole("link", { name: /Work Queue/i });
    expect(within(workQueueLink).getByText("5")).toBeInTheDocument();

    const adminToggle = screen.getByRole("button", { name: /System & Admin/i });
    expect(
      screen.getByRole("link", { name: /Users & Roles/i }),
    ).toBeInTheDocument();
    await user.click(adminToggle);
    expect(
      screen.queryByRole("link", { name: /Users & Roles/i }),
    ).not.toBeInTheDocument();
  });
});
