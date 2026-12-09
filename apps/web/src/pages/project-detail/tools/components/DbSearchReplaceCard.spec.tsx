import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { DbSearchReplaceCard } from "./DbSearchReplaceCard";

beforeAll(() => {
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

const apiPostMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api-client", () => ({
  api: {
    post: apiPostMock,
  },
}));

vi.mock("@/hooks/use-toast", () => ({
  toast: vi.fn(),
}));

describe("DbSearchReplaceCard confirmation safety", () => {
  beforeEach(() => {
    apiPostMock.mockReset();
    apiPostMock.mockResolvedValue({
      command: "wp search-replace",
      stdout: "Success: 12 replacements made.",
      stderr: "",
      exitCode: 0,
      durationMs: 120,
      dryRun: false,
    });
  });

  it("opens an accessible AlertDialog with preview before live database replacement instead of window.confirm", async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);

    renderWithProviders(<DbSearchReplaceCard selectedEnvId={12} />);

    await user.type(
      screen.getByPlaceholderText("e.g. http://old-domain.local"),
      "http://old.local",
    );
    await user.type(
      screen.getByPlaceholderText("e.g. https://new-domain.com"),
      "https://new.com",
    );
    await user.click(screen.getByRole("checkbox"));
    await user.click(
      screen.getByRole("button", { name: /Execute Live Replace/i }),
    );

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(apiPostMock).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(/Live Database Search & Replace/i);
    expect(dialog).toHaveTextContent("http://old.local");
    expect(dialog).toHaveTextContent("https://new.com");

    await user.click(
      screen.getByRole("button", { name: /Run Live Replace/i }),
    );

    expect(apiPostMock).toHaveBeenCalledWith(
      "/environments/12/wp-actions/search-replace",
      expect.objectContaining({
        search: "http://old.local",
        replace: "https://new.com",
        dry_run: false,
      }),
    );

    confirmSpy.mockRestore();
  });
});
