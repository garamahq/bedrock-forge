import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StatusIcon } from "./status-icon";

describe("StatusIcon", () => {
  it("maps completed, failed, active, queued, and dead_letter states to semantic colors without visible text", () => {
    const { container } = render(
      <div>
        <StatusIcon status="completed" />
        <StatusIcon status="failed" tooltipDetail="SSH connection refused" />
        <StatusIcon status="active" />
        <StatusIcon status="queued" />
        <StatusIcon status="dead_letter" />
      </div>,
    );

    const completedEl = screen.getByLabelText("Completed");
    expect(completedEl.getAttribute("data-status")).toBe("completed");
    expect(completedEl.querySelector("svg")).toHaveClass("text-success");

    const failedEl = screen.getByLabelText("Failed: SSH connection refused");
    expect(failedEl.getAttribute("data-status")).toBe("failed");
    expect(failedEl.querySelector("svg")).toHaveClass("text-destructive");

    const activeEl = screen.getByLabelText("Running");
    expect(activeEl.querySelector("svg")).toHaveClass(
      "text-info",
      "motion-safe:animate-spin",
    );

    const queuedEl = screen.getByLabelText("Queued");
    expect(queuedEl.querySelector("svg")).toHaveClass("text-muted-foreground");

    const deadLetterEl = screen.getByLabelText("Dead Letter");
    expect(deadLetterEl.querySelector("svg")).toHaveClass("text-destructive");

    // Visual status labels are sr-only rather than visible pills
    const srLabels = container.querySelectorAll(".sr-only");
    expect(Array.from(srLabels).map((el) => el.textContent)).toEqual([
      "Completed",
      "Failed",
      "Running",
      "Queued",
      "Dead Letter",
    ]);
  });

  it("supports custom label overrides and renders cleanly with showTooltip={false}", () => {
    render(
      <StatusIcon status="discarded" label="Removed" showTooltip={false} />,
    );
    const el = screen.getByLabelText("Removed");
    expect(el.getAttribute("title")).toBe("Removed");
  });
});
