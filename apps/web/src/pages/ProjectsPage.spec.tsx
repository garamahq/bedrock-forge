import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { useAuthStore } from "@/store/auth.store";
import { ProjectsPage } from "./ProjectsPage";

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
vi.mock("@/hooks/useServersList", () => ({
  useServersList: () => ({ data: [{ id: 1, name: "lamah-prod" }] }),
}));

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

const sampleProjects = [
  {
    id: 1,
    name: "Misaha Portal",
    status: "active" as const,
    client: { id: 10, name: "Lamah Tech" },
    hosting_package: null,
    support_package: null,
    _count: { environments: 2 },
    environments: [
      {
        id: 5,
        url: "https://misaha.staging.ly",
        type: "staging",
        server: { id: 1, name: "lamah-staging", ip_address: "10.0.0.2" },
        monitors: [{ last_status: 200, last_is_up: true, uptime_pct: "99.9" }],
        backups: [{ created_at: new Date().toISOString(), status: "completed" }],
      },
      {
        id: 6,
        url: "https://misaha.ly",
        type: "production",
        php_version: "8.3",
        server: { id: 2, name: "lamah-prod", ip_address: "10.0.0.3" },
        monitors: [{ last_status: 200, last_is_up: true, uptime_pct: "100" }],
        backups: [],
      },
    ],
  },
  {
    id: 2,
    name: "Alnosd Store",
    status: "active" as const,
    client: { id: 11, name: "Alnosd" },
    hosting_package: null,
    support_package: null,
    _count: { environments: 1 },
    environments: [
      {
        id: 8,
        url: "https://alnosd.org",
        type: "production",
        server: { id: 2, name: "lamah-prod", ip_address: "10.0.0.3" },
        monitors: [],
        backups: [],
      },
    ],
  },
];

describe("ProjectsPage UI/UX overhaul", () => {
  beforeEach(() => {
    localStorage.clear();
    apiMocks.get.mockReset();
    apiMocks.post.mockReset();
    useAuthStore.setState({
      user: {
        id: 1,
        email: "admin@bedrockforge.local",
        name: "Admin",
        roles: ["admin"],
      },
      accessToken: "token-1",
    });

    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.startsWith("/projects?")) {
        if (path.includes("search=nomatch")) {
          return { items: [], total: 0 };
        }
        return { items: sampleProjects, total: sampleProjects.length };
      }
      if (path === "/clients?limit=100") {
        return { items: [{ id: 10, name: "Lamah Tech" }] };
      }
      if (path === "/packages/hosting") return [];
      if (path === "/packages/support") return [];
      return [];
    });
  });

  it("uses limit=12 pagination, consolidated single result count, comfortable grid sizing without pl-10 waste, and semantic project title links", async () => {
    const { container } = renderWithProviders(<ProjectsPage />);

    const projectTitleLink = await screen.findByRole("link", {
      name: "Misaha Portal",
    });
    expect(projectTitleLink).toHaveAttribute("href", "/projects/1");

    // Verify divisible page size limit=12
    expect(apiMocks.get).toHaveBeenCalledWith(
      expect.stringMatching(/\/projects\?page=1&limit=12\b/),
    );

    // No duplicate total projects counter or pl-10 checkbox indent tax
    expect(screen.getByText(/Showing 2 of 2 projects/i)).toBeVisible();
    expect(screen.queryByText(/2 total projects/i)).not.toBeInTheDocument();
    expect(container.querySelector(".pl-10")).toBeNull();

    // Grid uses wider xl:grid-cols-3 instead of cramming 4 cards at 1280px
    const grid = projectTitleLink.closest(".grid");
    expect(grid?.className).toContain("xl:grid-cols-3");
    expect(grid?.className).toContain("2xl:grid-cols-4");

    // Project monogram, PHP version chip, and zero glowing green dots/animate-ping
    expect(screen.getByText("MP")).toBeVisible();
    expect(screen.getByText("AS")).toBeVisible();
    expect(screen.getAllByText(/PHP 8\.3/i).length).toBeGreaterThanOrEqual(1);
    expect(container.querySelector(".animate-ping")).toBeNull();
    expect(container.querySelector(".bg-success.rounded-full")).toBeNull();
  });

  it("debounces live search, offers Reset filters in toolbar and filtered empty state, and switches between Grid and List view", async () => {
    const user = userEvent.setup();
    renderWithProviders(<ProjectsPage />);

    expect(
      await screen.findByRole("link", { name: "Misaha Portal" }),
    ).toBeVisible();

    // Standalone "Search" submit button is replaced by live debounced search
    expect(
      screen.queryByRole("button", { name: /^Search$/i }),
    ).not.toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText(/Search projects/i);
    await user.type(searchInput, "nomatch");

    await act(async () => {
      await new Promise((r) => setTimeout(r, 320));
    });

    expect(
      await screen.findByText(/No projects match these filters/i),
    ).toBeVisible();

    const resetBtns = screen.getAllByRole("button", { name: /Reset filters/i });
    expect(resetBtns.length).toBeGreaterThanOrEqual(1);
    await user.click(resetBtns[0]);

    expect(
      await screen.findByRole("link", { name: "Misaha Portal" }),
    ).toBeVisible();

    // Switch to List/Table view
    const listBtn = screen.getByRole("button", { name: /List view/i });
    await user.click(listBtn);

    const table = await screen.findByRole("table");
    expect(table.closest(".overflow-x-auto")).not.toBeNull();
    expect(within(table).getByText("Misaha Portal")).toBeVisible();
  });

  it("navigates to project detail when clicking anywhere on a ProjectCard body", async () => {
    const { MemoryRouter, Routes, Route } = await import("react-router-dom");
    const { QueryClient, QueryClientProvider } = await import(
      "@tanstack/react-query"
    );
    const { render } = await import("@testing-library/react");
    const user = userEvent.setup();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/projects"]}>
          <Routes>
            <Route path="/projects" element={<ProjectsPage />} />
            <Route
              path="/projects/:id"
              element={<div>Navigated to project detail</div>}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const clientLabel = await screen.findByText("Alnosd");
    await user.click(clientLabel);
    expect(
      await screen.findByText("Navigated to project detail"),
    ).toBeVisible();
  });
});
