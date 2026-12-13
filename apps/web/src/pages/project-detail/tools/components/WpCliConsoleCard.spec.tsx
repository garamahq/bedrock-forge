import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { WpCliConsoleCard } from "./WpCliConsoleCard";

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

vi.mock("@/lib/api-client", () => ({
  api: {
    post: vi.fn(),
  },
}));

vi.mock("@/hooks/use-toast", () => ({
  toast: vi.fn(),
}));

describe("WpCliConsoleCard presets", () => {
  it("renders crisp preset labels without emoji characters", async () => {
    const user = userEvent.setup();
    renderWithProviders(<WpCliConsoleCard selectedEnvId={5} />);

    const trigger = screen.getByRole("combobox");
    await user.click(trigger);

    const flushOption = await screen.findByText("Flush Cache");
    expect(flushOption.textContent).toBe("Flush Cache");
    expect(screen.getByText("Plugin Status").textContent).toBe("Plugin Status");
  });
});
