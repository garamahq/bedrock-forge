import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/store/auth.store";
import { ActionCenter } from "./ActionCenter";

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({ api: apiMocks }));
vi.mock("@/lib/websocket", () => ({
  useWebSocketEvent: () => undefined,
}));

function renderActionCenter() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <ActionCenter />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("ActionCenter unified top bar indicator", () => {
  beforeEach(() => {
    apiMocks.get.mockReset();
    apiMocks.post.mockReset();
    useAuthStore.setState({
      accessToken: "token",
      user: {
        id: 1,
        email: "admin@lamah.com",
        name: "Admin",
        roles: ["admin"],
      },
    });
  });

  it("renders compact icon-only trigger when idle without competing failed counter pill, and links to Work Queue and Activity Log inside drawer", async () => {
    const user = userEvent.setup();
    apiMocks.get.mockResolvedValue({
      total: 1,
      data: [
        {
          id: 9,
          queue_name: "backups",
          bull_job_id: "b-9",
          job_type: "backup:create",
          status: "failed",
          progress: 0,
          last_error: "Timeout",
          started_at: null,
          completed_at: null,
          created_at: new Date().toISOString(),
          environment: null,
        },
      ],
    });

    renderActionCenter();

    const trigger = await screen.findByRole("button", {
      name: /Activity & Queue\. 0 running jobs, 1 failed jobs\./i,
    });
    expect(trigger).toHaveTextContent("");
    expect(screen.queryByText("Action Center")).not.toBeInTheDocument();

    await user.click(trigger);

    expect(
      await screen.findByRole("link", { name: /Work Queue/i }),
    ).toHaveAttribute("href", "/problems");
    expect(
      screen.getByRole("link", { name: /Activity Log/i }),
    ).toHaveAttribute("href", "/activity");
  });

  it("surfaces running job count pill only while jobs are active", async () => {
    apiMocks.get.mockResolvedValue({
      total: 2,
      data: [
        {
          id: 10,
          queue_name: "security",
          bull_job_id: "s-10",
          job_type: "security:scan",
          status: "active",
          progress: 40,
          last_error: null,
          started_at: new Date().toISOString(),
          completed_at: null,
          created_at: new Date().toISOString(),
          environment: null,
        },
      ],
    });

    renderActionCenter();

    const trigger = await screen.findByRole("button", {
      name: /Activity & Queue\. 1 running jobs/i,
    });
    expect(trigger).toHaveTextContent("1 running");
  });
});
