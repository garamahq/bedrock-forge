import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EnvironmentQuickBar, getWpAdminUrl } from "./EnvironmentQuickBar";

const apiGetMock = vi.hoisted(() => vi.fn());
const apiPostMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api-client", () => ({
  api: {
    get: apiGetMock,
    post: apiPostMock,
  },
}));
vi.mock("@/hooks/use-toast", () => ({ toast: toastMock }));

describe("getWpAdminUrl & EnvironmentQuickBar", () => {
  beforeEach(() => {
    apiGetMock.mockReset();
    apiPostMock.mockReset();
    apiGetMock.mockResolvedValue({ success: true, enabled: false });
  });

  it("computes /wp/wp-admin/ for Bedrock or unknown, and /wp-admin/ for Standard WordPress", () => {
    expect(getWpAdminUrl("https://shop.test", true)).toBe(
      "https://shop.test/wp/wp-admin/",
    );
    expect(getWpAdminUrl("https://blog.test", false)).toBe(
      "https://blog.test/wp-admin/",
    );
    expect(getWpAdminUrl("https://new.test/", null)).toBe(
      "https://new.test/wp/wp-admin/",
    );
  });

  it("renders standard /wp-admin/ Admin link when is_bedrock is false and /wp/wp-admin/ when true or null", async () => {
    const envs = [
      {
        id: 1,
        type: "production",
        url: "https://shop.test",
        is_bedrock: true,
        server: { id: 1, name: "srv-1" },
      },
      {
        id: 2,
        type: "staging",
        url: "https://blog.test/",
        is_bedrock: false,
        server: { id: 1, name: "srv-1" },
      },
      {
        id: 3,
        type: "development",
        url: "https://new.test/",
        is_bedrock: null,
        server: { id: 1, name: "srv-1" },
      },
    ];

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
        <EnvironmentQuickBar
          environments={envs}
          selectedEnvId={1}
          onSelectEnv={vi.fn()}
        />,
      ),
    );

    expect(screen.getByRole("link", { name: /^Admin$/i })).toHaveAttribute(
      "href",
      "https://shop.test/wp/wp-admin/",
    );

    rerender(
      wrap(
        <EnvironmentQuickBar
          environments={envs}
          selectedEnvId={2}
          onSelectEnv={vi.fn()}
        />,
      ),
    );

    expect(screen.getByRole("link", { name: /^Admin$/i })).toHaveAttribute(
      "href",
      "https://blog.test/wp-admin/",
    );

    rerender(
      wrap(
        <EnvironmentQuickBar
          environments={envs}
          selectedEnvId={3}
          onSelectEnv={vi.fn()}
        />,
      ),
    );

    expect(screen.getByRole("link", { name: /^Admin$/i })).toHaveAttribute(
      "href",
      "https://new.test/wp/wp-admin/",
    );
  });

  it("shows a destructive toast instead of Cache Flushed when WP-CLI returns non-zero exitCode", async () => {
    const user = userEvent.setup();
    toastMock.mockReset();
    apiPostMock.mockResolvedValueOnce({
      command: "wp cache flush",
      stdout: "",
      stderr: "Error: Object cache drop-in missing",
      exitCode: 1,
      durationMs: 42,
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <EnvironmentQuickBar
            environments={[
              {
                id: 5,
                type: "production",
                url: "https://shop.test",
                is_bedrock: true,
                server: { id: 1, name: "srv-1" },
              },
            ]}
            selectedEnvId={5}
            onSelectEnv={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole("button", { name: /Flush/i }));
    expect(apiPostMock).toHaveBeenCalledWith(
      "/environments/5/wp-actions/cli",
      { command: "cache flush" },
    );
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Cache Flush Failed",
        description: "Error: Object cache drop-in missing",
        variant: "destructive",
      }),
    );
  });
});
