import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { ProtectedTablesPicker } from "./ProtectedTablesPicker";

describe("ProtectedTablesPicker accessibility", () => {
  it("keeps visible keyboard focus ring styling on table badge remove buttons", () => {
    renderWithProviders(
      <ProtectedTablesPicker
        projectId={1}
        envId={10}
        value={["wp_users"]}
        onChange={vi.fn()}
      />,
    );

    const removeBtn = screen.getByRole("button", { name: "Remove wp_users" });
    expect(removeBtn.className).toContain("focus-visible:ring");
    expect(removeBtn.className).not.toMatch(/\bfocus:outline-none\b/);
  });
});
