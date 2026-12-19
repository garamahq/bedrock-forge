import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { AppLayout } from "./AppLayout";

vi.mock("./Sidebar", () => ({
  Sidebar: () => <aside data-testid="sidebar" />,
}));

vi.mock("./Header", () => ({
  Header: () => <header data-testid="header" />,
}));

vi.mock("@/components/CommandPalette", () => ({
  CommandPalette: () => null,
}));

describe("AppLayout scroll reset", () => {
  it("resets #main-content scrollTop to 0 on route pathname changes", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/projects"]}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route
              path="/projects"
              element={<Link to="/projects/4">Open Project 4</Link>}
            />
            <Route
              path="/projects/4"
              element={<div>Project Detail Workspace</div>}
            />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    const main = screen.getByRole("main");
    main.scrollTop = 480;
    expect(main.scrollTop).toBe(480);

    await user.click(screen.getByRole("link", { name: /Open Project 4/i }));
    expect(await screen.findByText("Project Detail Workspace")).toBeVisible();
    expect(main.scrollTop).toBe(0);
  });
});
