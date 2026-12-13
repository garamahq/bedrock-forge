import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PushPanel } from "./PushPanel";
import type { Environment } from "../types";
import { renderWithProviders } from "@/test/render-with-providers";

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

const wsHandlers = vi.hoisted(
  () => new Map<string, Array<(payload: unknown) => void>>(),
);

vi.mock("@/lib/api-client", () => ({ api: apiMocks }));
vi.mock("@/lib/websocket", () => ({
  useWebSocketEvent: (event: string, handler: (payload: unknown) => void) => {
    const existing = wsHandlers.get(event) ?? [];
    existing.push(handler);
    wsHandlers.set(event, existing);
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

async function selectSourceTargetAndFilesScope(
  sourceLabel: RegExp,
  targetLabel: RegExp,
) {
  await userEvent.click(screen.getByRole("button", { name: /Files only/i }));

  const triggers = screen.getAllByRole("combobox");
  await userEvent.click(triggers[0]);
  await userEvent.click(await screen.findByRole("option", { name: sourceLabel }));

  await userEvent.click(triggers[1]);
  await userEvent.click(await screen.findByRole("option", { name: targetLabel }));
}

describe("PushPanel files-only confirmation (#89)", () => {
  beforeEach(() => {
    apiMocks.post.mockReset();
    wsHandlers.clear();
  });

  it("describes site root overwrite, deletions, and exclusions for a traditional site", async () => {
    const traditionalEnvs: Environment[] = [
      {
        id: 1,
        type: "staging",
        url: "https://staging.classic-wp.test",
        google_drive_folder_id: "g1",
        server: { name: "classic-staging-vps" },
      },
      {
        id: 2,
        type: "production",
        url: "https://classic-wp.test",
        google_drive_folder_id: "g2",
        server: { name: "classic-prod-vps" },
      },
    ];

    renderWithProviders(
      <PushPanel projectId={10} environments={traditionalEnvs} />,
    );

    expect(
      screen.getByText(/Full site via rsync — excludes \.env, wp-config\.php, \.htaccess/i),
    ).toBeVisible();

    await selectSourceTargetAndFilesScope(
      /staging.*classic-staging-vps/i,
      /production.*classic-prod-vps/i,
    );

    const submitButton = screen.getByRole("button", {
      name: /Start Sync/i,
    });
    await userEvent.click(submitButton);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(/site root/i);
    expect(dialog).toHaveTextContent(/deleted/i);
    expect(dialog).toHaveTextContent(/\.env.*wp-config\.php.*\.htaccess/i);
    expect(dialog).not.toHaveTextContent(/wp-content/i);
    expect(apiMocks.post).not.toHaveBeenCalled();
  });

  it("describes site root overwrite, deletions, and exclusions for a Bedrock site", async () => {
    const bedrockEnvs: Environment[] = [
      {
        id: 11,
        type: "development",
        url: "https://dev.bedrock-app.test",
        google_drive_folder_id: "b1",
        server: { name: "bedrock-dev-vps" },
      },
      {
        id: 12,
        type: "staging",
        url: "https://staging.bedrock-app.test",
        google_drive_folder_id: "b2",
        server: { name: "bedrock-stg-vps" },
      },
    ];

    renderWithProviders(
      <PushPanel projectId={20} environments={bedrockEnvs} />,
    );

    await selectSourceTargetAndFilesScope(
      /development.*bedrock-dev-vps/i,
      /staging.*bedrock-stg-vps/i,
    );

    const submitButton = screen.getByRole("button", {
      name: /Start Sync/i,
    });
    await userEvent.click(submitButton);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(/site root/i);
    expect(dialog).toHaveTextContent(/deleted/i);
    expect(dialog).toHaveTextContent(/\.env.*wp-config\.php.*\.htaccess/i);
    expect(dialog).not.toHaveTextContent(/wp-content/i);
    expect(apiMocks.post).not.toHaveBeenCalled();
  });

  it("renders preflight verification report and disables Start Sync when overall status is block", async () => {
    const envs: Environment[] = [
      {
        id: 1,
        type: "staging",
        url: "https://staging.example.test",
        google_drive_folder_id: "g1",
        server: { name: "stg-vps" },
      },
      {
        id: 2,
        type: "production",
        url: "https://example.test",
        google_drive_folder_id: "g2",
        server: { name: "prod-vps" },
      },
    ];

    apiMocks.post.mockResolvedValueOnce({
      operation: "sync:push",
      sourceEnvironmentId: 1,
      targetEnvironmentId: 2,
      scope: "files",
      overall: "block",
      checkedAt: new Date().toISOString(),
      durationMs: 120,
      checks: [
        {
          id: "disk",
          title: "Target disk space",
          status: "block",
          summary: "500 MB free on prod-vps (required ≥ 3.0 GB).",
        },
      ],
    });

    renderWithProviders(<PushPanel projectId={30} environments={envs} />);

    await selectSourceTargetAndFilesScope(
      /staging.*stg-vps/i,
      /production.*prod-vps/i,
    );

    await userEvent.click(
      screen.getByRole("button", { name: /Run Preflight Check/i }),
    );

    const card = await screen.findByTestId("preflight-report-card");
    expect(card).toHaveTextContent(/Blocked/i);
    expect(card).toHaveTextContent(/500 MB free on prod-vps/i);
    expect(
      screen.getByRole("button", { name: /Start Sync/i }),
    ).toBeDisabled();
  });

  it("shows actionable Configure Environment link on missing Google Drive / preflight config block and invalidates sync & project caches on completion", async () => {
    const envs: Environment[] = [
      {
        id: 1,
        type: "staging",
        url: "https://staging.example.test",
        google_drive_folder_id: "g1",
        server: { name: "stg-vps" },
      },
      {
        id: 2,
        type: "production",
        url: "https://example.test",
        google_drive_folder_id: null,
        server: { name: "prod-vps" },
      },
    ];

    apiMocks.post
      .mockResolvedValueOnce({
        operation: "sync:push",
        sourceEnvironmentId: 1,
        targetEnvironmentId: 2,
        scope: "database",
        overall: "block",
        checkedAt: new Date().toISOString(),
        durationMs: 95,
        checks: [
          {
            id: "backup",
            title: "Safety backup",
            status: "block",
            summary:
              "Target (production) has no Google Drive folder configured for safety backup.",
          },
        ],
      })
      .mockResolvedValueOnce({ jobId: "sync-job-99", jobExecutionId: 501 });

    const { queryClient } = renderWithProviders(
      <PushPanel projectId={30} environments={envs} />,
    );
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const triggers = screen.getAllByRole("combobox");
    await userEvent.click(triggers[0]);
    await userEvent.click(
      await screen.findByRole("option", { name: /staging.*stg-vps/i }),
    );
    await userEvent.click(triggers[1]);
    await userEvent.click(
      await screen.findByRole("option", { name: /production.*prod-vps/i }),
    );

    const configureLinks = await screen.findAllByRole("link", {
      name: /Configure Environment/i,
    });
    expect(configureLinks[0]).toHaveAttribute(
      "href",
      "/projects/30?tab=environments&env=2",
    );

    await userEvent.click(
      screen.getByRole("button", { name: /Run Preflight Check/i }),
    );
    const card = await screen.findByTestId("preflight-report-card");
    expect(card).toHaveTextContent(/Configure Environment/i);

    await userEvent.click(screen.getByRole("button", { name: /Files only/i }));
    await userEvent.click(screen.getByRole("button", { name: /Start Sync/i }));
    await screen.findByRole("dialog");
    await userEvent.click(
      screen.getByRole("button", { name: /Yes, start sync/i }),
    );

    await waitFor(() => {
      expect(apiMocks.post).toHaveBeenCalledWith(
        "/sync/push",
        expect.objectContaining({
          sourceEnvironmentId: 1,
          targetEnvironmentId: 2,
          scope: "files",
        }),
      );
    });

    await act(async () => {
      for (const fn of wsHandlers.get("job:completed") ?? []) {
        fn({ jobId: "sync-job-99", status: "completed" });
      }
    });

    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ["sync-history", 30] }),
    );
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ["projects", 30] }),
    );
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ["project", 30] }),
    );
  });
});
