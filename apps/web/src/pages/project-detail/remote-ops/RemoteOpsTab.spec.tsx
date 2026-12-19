import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/store/auth.store";
import { renderWithProviders } from "@/test/render-with-providers";
import { RemoteOpsTab } from "./RemoteOpsTab";

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  api: apiMocks,
}));

vi.mock("@/hooks/use-toast", () => ({
  toast: vi.fn(),
}));

beforeAll(() => {
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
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

const environments = [
  {
    id: 10,
    type: "production",
    url: "https://shop.test",
  },
  {
    id: 11,
    type: "staging",
    url: "https://staging.shop.test",
  },
];

describe("RemoteOpsTab sub-tabs and unsaved .env guard", () => {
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
      if (path.startsWith("/environments/10/files/tail")) {
        return {
          path: "/srv/prod/storage/logs/debug.log",
          lines: ["[2026-12-09] PHP Notice: Tail line 1"],
          fetched_at: "2026-12-09T10:00:00Z",
        };
      }
      if (path.startsWith("/environments/10/files/read")) {
        return {
          path: "/srv/prod/web/wp-config.php",
          content: "<?php // production config",
          checksum: "chk-file-1",
        };
      }
      if (path.startsWith("/environments/10/files")) {
        if (path.includes("storage%2Flogs") || path.includes("storage/logs")) {
          return {
            path: "/srv/prod/storage/logs",
            roots: [
              { key: "root", label: "Site Root", path: "/srv/prod" },
              { key: "logs", label: "Logs", path: "/srv/prod/storage/logs" },
            ],
            items: [
              {
                name: "debug.log",
                path: "/srv/prod/storage/logs/debug.log",
                type: "file",
                size: 512,
                mode: "644",
                modified_at: 1700000000000,
              },
            ],
          };
        }
        return {
          path: "/srv/prod",
          roots: [
            { key: "root", label: "Site Root", path: "/srv/prod" },
            { key: "logs", label: "Logs", path: "/srv/prod/storage/logs" },
          ],
          items: [
            {
              name: "wp-config.php",
              path: "/srv/prod/web/wp-config.php",
              type: "file",
              size: 1024,
              mode: "644",
              modified_at: 1700000000000,
            },
          ],
        };
      }
      if (path.startsWith("/environments/10/env-file")) {
        return {
          path: "/srv/prod/.env",
          checksum: "chk-env-prod",
          content: "WP_ENV=production\nDB_NAME=shop_prod",
          variables: [],
          missing_required: [],
          templates: [],
          confirmation_phrase: "production",
        };
      }
      if (path.startsWith("/environments/11/env-file")) {
        return {
          path: "/srv/stg/.env",
          checksum: "chk-env-stg",
          content: "WP_ENV=staging\nDB_NAME=shop_stg",
          variables: [],
          missing_required: [],
          templates: [],
          confirmation_phrase: "staging",
        };
      }
      if (path.startsWith("/projects/4/env-file/compare")) {
        return {
          left: { environment_id: 10, type: "production" },
          right: { environment_id: 11, type: "staging" },
          rows: [
            {
              key: "WP_ENV",
              left: "production",
              right: "staging",
              is_secret: false,
              status: "different",
            },
          ],
        };
      }
      if (path === "/resource-notes/project/4") {
        return [
          {
            id: 5,
            resource_type: "project",
            resource_id: "4",
            body: "Rotate salts after release",
            pinned: true,
            updated_at: "2026-12-09T09:00:00Z",
          },
        ];
      }
      return { items: [], path: "/srv/stg", roots: [] };
    });

    apiMocks.post.mockResolvedValue({
      id: 6,
      resource_type: "project",
      resource_id: "4",
      body: "Deployed hotfix",
      pinned: false,
      updated_at: "2026-12-09T11:00:00Z",
    });
    apiMocks.put.mockResolvedValue({ success: true, checksum: "chk-env-new" });
    apiMocks.delete.mockResolvedValue({});
  });

  it("renders Files, .env Editor, Logs, and Notes sub-tabs with expected panels", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <RemoteOpsTab
        projectId={4}
        projectName="Alnosd"
        environments={environments}
      />,
    );

    const sectionsGroup = screen.getByRole("group", {
      name: /Files and config sections/i,
    });
    expect(within(sectionsGroup).getByRole("button", { name: /^Files$/i })).toBeVisible();
    expect(
      within(sectionsGroup).getByRole("button", { name: /^\.env Editor$/i }),
    ).toBeVisible();
    expect(within(sectionsGroup).getByRole("button", { name: /^Logs$/i })).toBeVisible();
    expect(within(sectionsGroup).getByRole("button", { name: /^Notes$/i })).toBeVisible();

    expect(await screen.findByText("wp-config.php")).toBeVisible();
    await user.click(screen.getByText("wp-config.php"));
    expect(
      await screen.findByDisplayValue("<?php // production config"),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: /\.env Editor/i }));
    const envTextarea = await screen.findByLabelText(".env file content");
    expect(envTextarea).toHaveValue("WP_ENV=production\nDB_NAME=shop_prod");
    expect(screen.getByText(/Compare Environments/i)).toBeVisible();

    await user.click(screen.getByRole("button", { name: /Logs/i }));
    expect(await screen.findByText("debug.log")).toBeVisible();
    await user.click(screen.getByText("debug.log"));
    expect(
      await screen.findByText(/PHP Notice: Tail line 1/),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: /Notes/i }));
    expect(await screen.findByText("Rotate salts after release")).toBeVisible();
    await user.type(
      screen.getByPlaceholderText(/Add a project note/i),
      "Deployed hotfix",
    );
    await user.click(screen.getByRole("button", { name: /Save Note/i }));
    await waitFor(() => {
      expect(apiMocks.post).toHaveBeenCalledWith(
        "/resource-notes",
        expect.objectContaining({
          resource_type: "project",
          resource_id: "4",
          body: "Deployed hotfix",
        }),
      );
    });
  });

  it("prompts AlertDialog before discarding dirty .env draft on sub-tab or environment switch", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <RemoteOpsTab
        projectId={4}
        projectName="Alnosd"
        environments={environments}
      />,
    );

    await user.click(screen.getByRole("button", { name: /\.env Editor/i }));
    const envTextarea = await screen.findByLabelText(".env file content");
    expect(envTextarea).toHaveValue("WP_ENV=production\nDB_NAME=shop_prod");

    await user.clear(envTextarea);
    await user.type(envTextarea, "WP_ENV=production{enter}DEBUG_FLAG=1");

    // Attempt switching sub-tab -> shows AlertDialog, cancel keeps draft intact
    await user.click(screen.getByRole("button", { name: /^Files$/i }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Unsaved .env changes/i)).toBeVisible();

    await user.click(within(dialog).getByRole("button", { name: /Cancel/i }));
    expect(screen.getByLabelText(".env file content")).toHaveValue(
      "WP_ENV=production\nDEBUG_FLAG=1",
    );

    // Switch environment -> shows AlertDialog, confirming switches env cleanly
    const envSelect = screen.getByRole("combobox", { name: /^Environment$/i });
    await user.click(envSelect);
    await user.click(screen.getByRole("option", { name: /staging/i }));

    const envDialog = await screen.findByRole("dialog");
    await user.click(
      within(envDialog).getByRole("button", { name: /Discard & Switch/i }),
    );
    await waitFor(() => {
      expect(screen.getByLabelText(".env file content")).toHaveValue(
        "WP_ENV=staging\nDB_NAME=shop_stg",
      );
    });
  });
});
