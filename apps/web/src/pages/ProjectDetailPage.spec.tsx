import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { ProjectDetailPage } from "./ProjectDetailPage";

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
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return {
    ...actual,
    useParams: () => ({ id: "4" }),
  };
});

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

const mockProject = {
  id: 4,
  name: "Misaha (Roots Bedrock)",
  status: "active",
  client: { id: 1, name: "Lamah Client" },
  hosting_package: { id: 1, name: "Managed Pro", price_monthly: 50 },
  support_package: null,
  github_repo: "acme/alnosd",
  notes: "Initial project notes",
  links: [{ label: "Docs", url: "https://docs.example.test", isText: false }],
  created_at: "2026-01-01T00:00:00Z",
  environments: [
    {
      id: 10,
      type: "staging",
      url: "https://alnosd.staging.ly",
      root_path: "/home/alnosd.staging.ly/public_html",
      google_drive_folder_id: null,
      git_branch: "main",
      git_deploy_source: "branch",
      server: {
        id: 1,
        name: "Lamah Staging",
        ip_address: "10.0.0.2",
        status: "online",
      },
    },
    {
      id: 11,
      type: "production",
      url: "https://alnosd.org",
      php_version: "8.2.15",
      root_path: "/home/alnosd.org/public_html",
      google_drive_folder_id: "gdrive-123",
      git_branch: "main",
      git_deploy_source: "latest_release",
      server: {
        id: 2,
        name: "Lamah Clients",
        ip_address: "10.0.0.3",
        status: "online",
      },
    },
  ],
};

describe("ProjectDetailPage", () => {
  beforeEach(() => {
    apiMocks.get.mockReset();
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path === "/projects/4") return mockProject;
      if (path === "/projects/4/environments") return mockProject.environments;
      if (path === "/clients?limit=100") return { items: [] };
      if (path === "/packages/hosting") return [];
      if (path === "/packages/support") return [];
      if (path === "/servers?limit=100") return { items: [] };
      if (path === "/tags") return [];
      if (path.includes("/wp-actions/maintenance-status")) {
        return { success: true, enabled: false };
      }
      if (path.includes("/git/deploy-key")) {
        return { publicKey: "ssh-ed25519 AAAA", keyType: "ed25519", isGenerated: false };
      }
      if (path.includes("/job-executions") || path.includes("/sync/history")) {
        return { data: [], total: 0, page: 1, limit: 15, totalPages: 0 };
      }
      if (path.includes("/history")) {
        return { data: [], total: 0, page: 1, limit: 25, totalPages: 0 };
      }
      if (path.includes("/plugin-scans/environment/")) {
        return path.endsWith("/custom-plugins") ? [] : { items: [] };
      }
      if (path.includes("/settings/github/status")) {
        return { configured: false };
      }
      return [];
    });
  });

  it("hides EnvironmentQuickBar on project-wide tabs (environments, sync) and shows it on single-env sub-views (deploy)", async () => {
    renderWithProviders(<ProjectDetailPage />);

    expect(await screen.findByText("Misaha (Roots Bedrock)")).toBeVisible();
    expect(screen.queryByText("Active environment")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: /Deploy & Sync/i }));
    expect(await screen.findByText("Active environment")).toBeVisible();
    expect(screen.getAllByText("Latest Release").length).toBeGreaterThan(0);

    await userEvent.click(screen.getByRole("button", { name: /^Sync$/i }));
    expect(screen.queryByText("Active environment")).not.toBeInTheDocument();
  });

  it("confirms Quick Link deletion with AlertDialog instead of window.confirm and fixes Project Notes warning contrast", async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    apiMocks.put.mockResolvedValue({ ...mockProject, links: [] });

    renderWithProviders(<ProjectDetailPage />);
    expect(await screen.findByText("Misaha (Roots Bedrock)")).toBeVisible();

    const deleteLinkBtn = screen.getByRole("button", { name: /Delete Docs/i });
    await user.click(deleteLinkBtn);
    expect(confirmSpy).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(/Delete Quick Link/i);
    await user.click(screen.getByRole("button", { name: /^Delete$/i }));
    expect(apiMocks.put).toHaveBeenCalledWith("/projects/4", { links: [] });

    await user.click(screen.getByRole("button", { name: /Edit project notes/i }));
    const warningCopy = screen.getByText(/Do not store passwords/i);
    expect(warningCopy.className).toContain("text-warning");
    expect(warningCopy.className).not.toContain("text-warning-foreground");

    const textarea = screen.getByRole("textbox");
    await user.type(textarea, " — unsaved edit");
    await user.click(screen.getByRole("button", { name: /^Cancel$/i }));

    const discardDialog = await screen.findByRole("dialog");
    expect(discardDialog).toHaveTextContent(/Discard unsaved notes/i);
    await user.click(screen.getByRole("button", { name: /Discard Changes/i }));
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

    confirmSpy.mockRestore();
  });

  it("renders a Radix combobox switcher for mobile project navigation and switches tabs", async () => {
    const user = userEvent.setup();
    renderWithProviders(<ProjectDetailPage />);
    expect(await screen.findByText("Misaha (Roots Bedrock)")).toBeVisible();

    const mobileAreaSelect = screen.getByRole("combobox", {
      name: /Project area/i,
    });
    expect(mobileAreaSelect.tagName).toBe("BUTTON");

    await user.click(mobileAreaSelect);
    await user.click(await screen.findByRole("option", { name: /^Plugins$/i }));

    expect(mobileAreaSelect).toHaveTextContent(/Plugins/i);
  });

  it("renders unified Hero card, Plan & Stack summary, interactive environment pills, and single-row scrollable TabsList", async () => {
    const user = userEvent.setup();
    renderWithProviders(<ProjectDetailPage />);
    expect(await screen.findByText("Misaha (Roots Bedrock)")).toBeVisible();

    // Consolidated Plan & Stack card instead of 3 disjointed boxes
    expect(screen.getByText(/Plan & Stack/i)).toBeVisible();
    expect(screen.getByText("Managed Pro")).toBeVisible();
    expect(screen.getByText("acme/alnosd")).toBeVisible();

    // Environment telemetry strip pill focuses env on click
    const prodPill = screen.getByRole("button", {
      name: /Focus production environment/i,
    });
    expect(prodPill).toHaveTextContent("alnosd.org");
    await user.click(prodPill);

    // Consolidated 6-workspace TabsList uses single-row flex-nowrap overflow-x-auto
    const tablist = screen.getByRole("tablist", { name: /Project pages/i });
    expect(tablist.className).toContain("flex-nowrap");
    expect(tablist.className).toContain("overflow-x-auto");
    expect(within(tablist).getAllByRole("tab")).toHaveLength(6);

    // Monogram emblem + PHP version visible cleanly + PHP Detect button for unscanned env
    expect(screen.getByText("MR")).toBeVisible();
    expect(screen.getAllByText(/PHP 8\.2/i).length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByRole("button", { name: /Detect PHP version for staging/i }),
    ).toBeVisible();
  });
});
