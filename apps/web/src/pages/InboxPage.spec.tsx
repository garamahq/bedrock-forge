import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/store/auth.store";
import { renderWithProviders } from "@/test/render-with-providers";
import { InboxPage } from "./InboxPage";

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({
  api: apiMocks,
}));

describe("InboxPage", () => {
  beforeEach(() => {
    apiMocks.get.mockReset();
    apiMocks.post.mockReset();
    apiMocks.post.mockResolvedValue({ ok: true });
    useAuthStore.setState({
      user: {
        id: 5,
        email: "viewer@example.test",
        name: "Client Viewer",
        roles: ["client"],
      },
      accessToken: "token",
    });
  });

  it("renders notifications with deep-link actions, unread filter, and mark-read actions", async () => {
    const user = userEvent.setup();
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path.includes("unread=true")) {
        return {
          data: [
            {
              id: 2,
              user_id: 5,
              type: "monitor.down",
              title: "Site is down",
              message: "https://site.test returned HTTP 200",
              is_read: false,
              action_url: "/monitors/14",
              created_at: "2026-12-09T10:00:00Z",
            },
          ],
          total: 1,
          page: 1,
          limit: 20,
          totalPages: 1,
        };
      }
      return {
        data: [
          {
            id: 2,
            user_id: 5,
            type: "monitor.down",
            title: "Site is down",
            message: "https://site.test returned HTTP 200",
            is_read: false,
            action_url: "/monitors/14",
            created_at: "2026-12-09T10:00:00Z",
          },
        ],
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
      };
    });

    renderWithProviders(<InboxPage />);

    expect(await screen.findByText("Site is down")).toBeVisible();
    expect(screen.getByRole("link", { name: /Open/i })).toHaveAttribute(
      "href",
      "/monitors/14",
    );

    await user.click(screen.getByRole("button", { name: /Unread only/i }));
    await waitFor(() => {
      expect(apiMocks.get).toHaveBeenCalledWith(
        expect.stringContaining("unread=true"),
      );
    });

    await user.click(screen.getByRole("button", { name: /^Mark read$/i }));
    await waitFor(() => {
      expect(apiMocks.post).toHaveBeenCalledWith(
        "/notifications/inbox/2/read",
        {},
      );
    });

    await user.click(screen.getByRole("button", { name: /Mark all read/i }));
    await waitFor(() => {
      expect(apiMocks.post).toHaveBeenCalledWith(
        "/notifications/inbox/read-all",
        {},
      );
    });
  });
});
