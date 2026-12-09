import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SecurityScoreGauge } from "./SecurityScoreGauge";

const piePropsSpy = vi.hoisted(() => vi.fn());

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="responsive-container">{children}</div>
  ),
  PieChart: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="pie-chart">{children}</div>
  ),
  Pie: (props: Record<string, unknown> & { children?: React.ReactNode }) => {
    piePropsSpy(props);
    return <div data-testid="pie">{props.children}</div>;
  },
  Cell: ({ fill }: { fill?: string }) => <div data-testid="pie-cell" data-fill={fill} />,
}));

describe("SecurityScoreGauge", () => {
  beforeEach(() => {
    piePropsSpy.mockReset();
  });

  it("uses semantic CSS custom properties instead of hardcoded hex colors and honors prefers-reduced-motion", () => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes("prefers-reduced-motion"),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });

    const { container } = render(<SecurityScoreGauge score={92} />);
    const cells = container.querySelectorAll("[data-testid='pie-cell']");
    const primaryFill = cells[0]?.getAttribute("data-fill") ?? "";

    expect(primaryFill).toContain("var(--");
    expect(primaryFill).not.toMatch(/^#[0-9a-f]{3,8}$/i);
    expect(piePropsSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        isAnimationActive: false,
      }),
    );
  });
});
