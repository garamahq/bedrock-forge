import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { LoginPage } from "./LoginPage";

const apiPostMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api-client", () => ({
  api: {
    post: apiPostMock,
  },
}));

describe("LoginPage accessibility & error binding", () => {
  beforeEach(() => {
    apiPostMock.mockReset();
  });

  it("binds aria-invalid and aria-describedby to field errors and announces API failures with role=alert", async () => {
    const user = userEvent.setup();
    apiPostMock.mockRejectedValue(new Error("Invalid email or password"));

    renderWithProviders(<LoginPage />);

    const emailInput = screen.getByLabelText("Email");
    const passwordInput = screen.getByLabelText("Password");

    await user.type(emailInput, "not-an-email");
    await user.type(passwordInput, "123");
    await user.click(screen.getByRole("button", { name: /Sign in/i }));

    const emailErr = await screen.findByText("Enter a valid email");
    expect(emailInput).toHaveAttribute("aria-invalid", "true");
    expect(emailInput).toHaveAttribute("aria-describedby", emailErr.id);

    const passwordErr = screen.getByText(
      "Password must be at least 6 characters",
    );
    expect(passwordInput).toHaveAttribute("aria-invalid", "true");
    expect(passwordInput).toHaveAttribute("aria-describedby", passwordErr.id);

    await user.clear(emailInput);
    await user.type(emailInput, "admin@bedrockforge.local");
    await user.clear(passwordInput);
    await user.type(passwordInput, "wrongpass");
    await user.click(screen.getByRole("button", { name: /Sign in/i }));

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("Invalid email or password");
    });
  });
});
