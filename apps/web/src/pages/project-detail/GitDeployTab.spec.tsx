import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { GitDeployTab } from "./GitDeployTab";

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

const wsHandlers = vi.hoisted(
  () => new Map<string, (payload: unknown) => void>(),
);

vi.mock("@/lib/api-client", () => ({ api: apiMocks }));
vi.mock("@/lib/websocket", () => ({
  useWebSocketEvent: (event: string, cb: (payload: unknown) => void) => {
    wsHandlers.set(event, cb);
  },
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

describe("GitDeployTab", () => {
  beforeEach(() => {
    apiMocks.get.mockReset();
    apiMocks.post.mockReset();
    apiMocks.patch.mockReset();
    apiMocks.get.mockResolvedValue({
      publicKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockKey",
      keyType: "ed25519",
      isGenerated: false,
    });
  });

  it("supports latest_release mode, optional releaseTag override, and Release webhook instructions", async () => {
    apiMocks.post.mockResolvedValue({
      environmentId: 12,
      jobExecutionId: 901,
      jobId: "gd-901",
    });

    renderWithProviders(
      <GitDeployTab
        projectId={4}
        environments={[
          {
            id: 12,
            type: "production",
            root_path: "/var/www/prod",
            git_remote_url: "https://github.com/acme/site.git",
            git_branch: "main",
            git_deploy_source: "latest_release",
            has_deploy_webhook_token: true,
            server: { id: 1, name: "Prod Server", ip_address: "10.0.0.1", status: "online" },
          },
        ]}
      />,
    );

    expect(screen.getByText("Latest Release / Tag")).toBeInTheDocument();
    expect(screen.getByText(/Let me select individual events/)).toBeInTheDocument();

    const deployBtn = screen.getByRole("button", { name: /Deploy Latest Release/i });
    await userEvent.click(deployBtn);

    await waitFor(() => {
      expect(apiMocks.post).toHaveBeenCalledWith(
        "/projects/4/environments/12/deploy",
        expect.objectContaining({
          useLatestRelease: true,
          branch: undefined,
          releaseTag: undefined,
        }),
      );
    });

    await userEvent.type(screen.getByLabelText(/Release Tag/i), "v2.4.1");
    await userEvent.click(screen.getByRole("button", { name: /Deploy Now/i }));

    await waitFor(() => {
      expect(apiMocks.post).toHaveBeenLastCalledWith(
        "/projects/4/environments/12/deploy",
        expect.objectContaining({
          useLatestRelease: true,
          releaseTag: "v2.4.1",
        }),
      );
    });
  });

  it("allows switching to branch mode and saving git_deploy_source in Git Settings", async () => {
    apiMocks.patch.mockResolvedValue({ id: 10 });

    renderWithProviders(
      <GitDeployTab
        projectId={4}
        environments={[
          {
            id: 10,
            type: "staging",
            root_path: "/var/www/staging",
            git_remote_url: "https://github.com/acme/site.git",
            git_branch: "develop",
            git_deploy_source: "branch",
            has_deploy_webhook_token: true,
            server: { id: 1, name: "Stage Server", ip_address: "10.0.0.2", status: "online" },
          },
        ]}
      />,
    );

    expect(screen.getByText(/Just the push event/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /Git Settings/i }));
    const selects = screen.getAllByRole("combobox");
    await userEvent.click(selects[selects.length - 1]);
    await userEvent.click(
      await screen.findByRole("option", { name: /Latest GitHub Release \/ Tag/i }),
    );
    await userEvent.click(screen.getByRole("button", { name: /Save Settings/i }));

    await waitFor(() => {
      expect(apiMocks.patch).toHaveBeenCalledWith(
        "/projects/4/environments/10/git",
        expect.objectContaining({
          git_remote_url: "https://github.com/acme/site.git",
          git_deploy_source: "latest_release",
        }),
      );
    });
  });

  it("clears In Progress state when WebSocket job:completed fires (#156)", async () => {
    wsHandlers.clear();
    apiMocks.post.mockResolvedValue({
      environmentId: 12,
      jobExecutionId: 902,
      jobId: "gd-902",
    });

    renderWithProviders(
      <GitDeployTab
        projectId={4}
        environments={[
          {
            id: 12,
            type: "production",
            root_path: "/var/www/prod",
            git_remote_url: "https://github.com/acme/site.git",
            git_branch: "main",
            git_deploy_source: "branch",
            has_deploy_webhook_token: true,
            server: { id: 1, name: "Prod Server", ip_address: "10.0.0.1", status: "online" },
          },
        ]}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: /Deploy Now/i }));
    expect(await screen.findByText(/In Progress/i)).toBeInTheDocument();

    act(() => {
      wsHandlers.get("job:completed")?.({
        jobExecutionId: 902,
        environmentId: 12,
        queueName: "projects",
      });
    });

    await waitFor(() => {
      expect(screen.queryByText(/In Progress/i)).not.toBeInTheDocument();
    });
  });
});
