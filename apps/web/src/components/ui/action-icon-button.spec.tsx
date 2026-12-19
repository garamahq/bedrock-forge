import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Archive, ExternalLink, Pencil } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { ActionIconButton } from "./action-icon-button";

describe("ActionIconButton", () => {
  it("renders accessible button with tooltip title, semantic tone, and stopPropagation option", async () => {
    const user = userEvent.setup();
    const onParentClick = vi.fn();
    const onActionClick = vi.fn();

    renderWithProviders(
      <div onClick={onParentClick}>
        <ActionIconButton
          icon={Pencil}
          label="Edit project"
          tone="neutral"
          stopPropagation
          onClick={onActionClick}
        />
        <ActionIconButton
          icon={Archive}
          label="Archive project"
          tone="warning"
          variant="outline"
          loading
        />
      </div>,
    );

    const editBtn = screen.getByRole("button", { name: "Edit project" });
    expect(editBtn).toHaveAttribute("title", "Edit project");
    await user.click(editBtn);
    expect(onActionClick).toHaveBeenCalledTimes(1);
    expect(onParentClick).not.toHaveBeenCalled();

    const archiveBtn = screen.getByRole("button", { name: "Archive project" });
    expect(archiveBtn).toBeDisabled();
    expect(archiveBtn.querySelector("svg")).toHaveClass("motion-safe:animate-spin");
  });

  it("supports React Router link rendering via `to` and invokes optional onClick", async () => {
    const user = userEvent.setup();
    const onLinkClick = vi.fn();
    renderWithProviders(
      <ActionIconButton
        icon={ExternalLink}
        label="View Details"
        to="/projects/42"
        onClick={onLinkClick}
      />,
    );

    const link = screen.getByRole("link", { name: "View Details" });
    expect(link).toHaveAttribute("href", "/projects/42");
    await user.click(link);
    expect(onLinkClick).toHaveBeenCalledTimes(1);
  });
});
