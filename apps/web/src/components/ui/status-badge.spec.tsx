import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StatusBadge } from "./status-badge";

describe("StatusBadge", () => {
  it("maps success statuses cleanly", () => {
    for (const status of ["completed", "online", "healthy", "ready"]) {
      const { unmount } = render(<StatusBadge status={status} />);
      const badge = screen.getByText(new RegExp(`^${status}$`, "i"));
      expect(badge).toBeInTheDocument();
      expect(badge.closest("div")).toHaveClass("text-success");
      unmount();
    }
  });

  it("separates environment tiers from operational health variants", () => {
    const { unmount } = render(<StatusBadge status="production" />);
    expect(screen.getByText(/production/i).closest("div")).toHaveClass("bg-primary");
    unmount();

    const s = render(<StatusBadge status="staging" />);
    expect(screen.getByText(/staging/i).closest("div")).toHaveClass("text-foreground");
    s.unmount();

    render(<StatusBadge status="development" />);
    expect(screen.getByText(/development/i).closest("div")).toHaveClass("text-secondary-foreground");
  });

  it("maps info/active statuses and supports pulse indicator", () => {
    render(<StatusBadge status="running" pulse />);
    const badge = screen.getByText(/running/i).closest("div");
    expect(badge).toHaveClass("text-info");
    expect(badge?.querySelector(".animate-ping, .animate-pulse")).not.toBeNull();
  });

  it("maps warning statuses cleanly", () => {
    for (const status of ["warning", "degraded", "expiring"]) {
      const { unmount } = render(<StatusBadge status={status} />);
      const badge = screen.getByText(new RegExp(`^${status}$`, "i"));
      expect(badge.closest("div")).toHaveClass("text-warning");
      unmount();
    }
  });

  it("maps destructive statuses cleanly", () => {
    for (const status of ["failed", "offline", "critical", "down"]) {
      const { unmount } = render(<StatusBadge status={status} />);
      const badge = screen.getByText(new RegExp(`^${status}$`, "i"));
      expect(badge.closest("div")).toHaveClass("text-destructive");
      unmount();
    }
  });

  it("maps neutral statuses and supports custom label override", () => {
    render(<StatusBadge status="bedrock" label="Bedrock WP" />);
    const badge = screen.getByText("Bedrock WP");
    expect(badge.closest("div")).toHaveClass("text-secondary-foreground");
  });
});
