import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/store/auth.store";
import { renderWithProviders } from "@/test/render-with-providers";
import { BackupsTab } from "./BackupsTab";

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  api: apiMocks,
}));

vi.mock("@/lib/websocket", () => ({
  useWebSocketEvent: () => undefined,
  useSubscribeEnvironment: () => undefined,
}));

vi.mock("@/hooks/use-toast", () => ({
  toast: vi.fn(),
}));

const environments = [
  {
    id: 10,
    type: "production",
    url: "https://shop.test",
    google_drive_folder_id: "gdrive-prod",
    server: { name: "srv-1" },
  },
  {
    id: 11,
    type: "staging",
    url: "https://staging.shop.test",
    google_drive_folder_id: "gdrive-stg",
    server: { name: "srv-1" },
  },
];

const mockBackups = {
  items: [
    {
      id: 77,
      type: "full",
      status: "completed",
      file_path: "gdrive:gdrive-prod/backup.tar.gz",
      size_bytes: 5242880,
      error_message: null,
      created_at: "2026-12-09T09:00:00Z",
      completed_at: "2026-12-09T09:02:00Z",
      jobExecution: null,
    },
  ],
  total: 1,
};

describe("BackupsTab inline operations", () => {
  beforeEach(() => {
    apiMocks.get.mockReset();
    apiMocks.post.mockReset();
    apiMocks.put.mockReset();
    apiMocks.delete.mockReset();
    useAuthStore.setState({
      user: {
        id: 1,
        email: "admin@example.test",
        name: "Admin",
        roles: ["admin"],
      },
      accessToken: "token",
    });

    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.startsWith("/backups/environment/10")) {
        return mockBackups;
      }
      if (path === "/environments/10/backup-schedule") {
        return null;
      }
      return { items: [], total: 0 };
    });
    apiMocks.post.mockResolvedValue({ jobExecutionId: 90, bullJobId: "job-90" });
    apiMocks.delete.mockResolvedValue({});
  });

  it("renders recent backups inline and triggers Backup Now and Restore without leaving the project", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <BackupsTab projectId={4} environments={environments} />,
    );

    expect(await screen.findByText("5.0 MB")).toBeVisible();
    expect(
      screen.getByRole("link", { name: /View Fleet Backups/i }),
    ).toHaveAttribute("href", "/backups?project_id=4&environment_id=10");

    await user.click(screen.getByRole("button", { name: /Backup Now/i }));
    await waitFor(() => {
      expect(apiMocks.post).toHaveBeenCalledWith("/backups/create", {
        environmentId: 10,
        type: "full",
      });
    });

    await user.click(screen.getByRole("button", { name: "Restore backup" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(/Restore Backup/i);

    await user.click(screen.getByRole("button", { name: /^Restore Backup$/i }));
    await waitFor(() => {
      expect(apiMocks.post).toHaveBeenCalledWith("/backups/restore", {
        backupId: 77,
        targetEnvironmentId: 10,
      });
    });
  });

  it("prompts confirmation before deleting a backup and alerts when Google Drive folder is missing", async () => {
    const user = userEvent.setup();
    const envsMissingDrive = [
      { ...environments[0], google_drive_folder_id: null },
    ];
    renderWithProviders(
      <BackupsTab projectId={4} environments={envsMissingDrive} />,
    );

    expect(
      await screen.findByText(/No Google Drive folder configured/i),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: /Backup Now/i })).toBeDisabled();

    await user.click(
      await screen.findByRole("button", { name: "Delete backup" }),
    );
    const alertDialog = await screen.findByRole("dialog");
    expect(alertDialog).toHaveTextContent(/Delete Backup/i);

    await user.click(screen.getByRole("button", { name: /^Delete$/i }));
    await waitFor(() => {
      expect(apiMocks.delete).toHaveBeenCalledWith("/backups/77");
    });
  });
});
