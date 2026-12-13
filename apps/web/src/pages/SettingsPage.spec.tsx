import { screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsPage } from "./SettingsPage";
import { useAuthStore } from "@/store/auth.store";

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("@/lib/api-client", () => ({ api: apiMocks }));
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));

function renderSettingsAt(initialEntry: string) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/settings/:tab" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("SettingsPage GitHub deep-linking", () => {
  beforeEach(() => {
    apiMocks.get.mockImplementation(async (path: string) => {
      if (path === "/settings/github") {
        return { configured: false, hasToken: false, tokenPreview: null };
      }
      if (path === "/auth/mfa/status") {
        return { enabled: false };
      }
      return {};
    });
    useAuthStore.setState({
      accessToken: "test-token",
      user: {
        id: 1,
        email: "admin@lamah.com",
        name: "Admin",
        roles: ["admin"],
      },
    });
  });

  it("opens Integrations -> GitHub when navigated via ?tab=integrations&subtab=github", async () => {
    renderSettingsAt("/settings?tab=integrations&subtab=github");

    expect(
      await screen.findByText(/GitHub Private Repositories & Releases/i),
    ).toBeVisible();
  });

  it("opens Integrations -> GitHub when navigated via /settings/integrations?subtab=github", async () => {
    renderSettingsAt("/settings/integrations?subtab=github");

    expect(
      await screen.findByText(/GitHub Private Repositories & Releases/i),
    ).toBeVisible();
  });
});
