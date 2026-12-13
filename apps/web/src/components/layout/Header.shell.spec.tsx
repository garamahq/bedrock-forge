import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/store/auth.store";
import { useUiStore } from "@/store/ui.store";
import { Header } from "./Header";

const apiGetMock = vi.hoisted(() => vi.fn());
const apiPostMock = vi.hoisted(() => vi.fn());
const socketMock = vi.hoisted(() => ({
  connected: true,
  on: vi.fn(),
  off: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  api: {
    get: apiGetMock,
    post: apiPostMock,
  },
}));

vi.mock("@/lib/websocket", () => ({
  getSocket: () => socketMock,
}));

vi.mock("./Sidebar", () => ({
  SidebarInner: () => null,
}));

vi.mock("@/components/ActionCenter", () => ({
  ActionCenter: () => null,
}));

function renderHeader(route = "/dashboard") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <Header onOpenSearch={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Header shell breadcrumbs and account menu", () => {
  beforeEach(() => {
    socketMock.connected = true;
    apiGetMock.mockReset();
    apiPostMock.mockReset();
    apiGetMock.mockResolvedValue({ count: 0, data: [] });
    apiPostMock.mockResolvedValue({});
    useUiStore.setState({ darkMode: false, sidebarCollapsed: false });
    useAuthStore.setState({
      user: {
        id: 1,
        email: "admin@bedrockforge.local",
        name: "Admin User",
        roles: ["admin"],
      },
      accessToken: "token-1",
    });
  });

  it("renders readable kebab-case breadcrumbs with Dashboard root link on subpages", () => {
    renderHeader("/maintenance-windows");
    const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(nav).toHaveTextContent("Dashboard");
    expect(nav).toHaveTextContent("Maintenance");
    const dashLink = screen.getByRole("link", { name: "Dashboard" });
    expect(dashLink).toHaveAttribute("href", "/dashboard");
  });

  it("opens User Account Menu with theme switcher, settings link, and sign out", async () => {
    const user = userEvent.setup();
    renderHeader("/audit-logs");

    const accountTrigger = screen.getByRole("button", {
      name: /account menu/i,
    });
    await user.click(accountTrigger);

    const menu = screen.getByRole("menu");
    expect(within(menu).getByText("Admin User")).toBeInTheDocument();
    expect(within(menu).getByText("admin@bedrockforge.local")).toBeInTheDocument();

    const themeBtn = screen.getByRole("menuitem", { name: /dark mode/i });
    await user.click(themeBtn);
    expect(useUiStore.getState().darkMode).toBe(true);

    await user.click(accountTrigger);
    expect(
      screen.getByRole("menuitem", { name: /account settings/i }),
    ).toBeInTheDocument();

    const signOut = screen.getByRole("menuitem", { name: /sign out/i });
    await user.click(signOut);

    await waitFor(() => {
      expect(apiPostMock).toHaveBeenCalledWith("/auth/logout", {});
      expect(useAuthStore.getState().user).toBeNull();
    });
  });

  it("displays an explicit readable Offline status label alongside the indicator dot when WebSocket is disconnected", () => {
    socketMock.connected = false;
    renderHeader("/dashboard");

    const status = screen.getByLabelText("WebSocket disconnected");
    expect(status).toHaveTextContent(/Offline/i);
  });

  it("updates document.title dynamically for static routes and resolved resource names", async () => {
    renderHeader("/maintenance-windows");
    expect(document.title).toBe("Maintenance — Bedrock Forge");

    apiGetMock.mockImplementation((path: string) => {
      if (path === "/projects/4") {
        return Promise.resolve({ name: "Alnosd Portal" });
      }
      return Promise.resolve({ count: 0, data: [] });
    });

    renderHeader("/projects/4");
    await waitFor(() => {
      expect(document.title).toBe("Alnosd Portal — Bedrock Forge");
    });
  });

  it("renders single-line non-wrapping search trigger and inline non-clipping notification counter pill", async () => {
    apiGetMock.mockImplementation((path: string) => {
      if (path === "/notifications/inbox/unread-count") {
        return Promise.resolve({ count: 140 });
      }
      return Promise.resolve({ count: 0, data: [] });
    });

    renderHeader("/projects/4");

    const searchBtn = screen.getByRole("button", {
      name: /search pages, projects, and operations/i,
    });
    expect(searchBtn.className).toContain("whitespace-nowrap");
    expect(searchBtn.textContent).not.toContain("platform");

    const bellBtn = await screen.findByRole("button", {
      name: /notifications, 140 unread/i,
    });
    expect(bellBtn).toHaveTextContent("99+");
    const badge = bellBtn.querySelector(".rounded-full");
    expect(badge?.className ?? "").not.toContain("-top-1");

    // Live status renders calm icon + text without glowing green circle
    const liveStatus = screen.getByLabelText("WebSocket connected");
    expect(liveStatus).toHaveTextContent(/Live/i);
    expect(liveStatus.querySelector(".bg-success")).toBeNull();
  });
});
