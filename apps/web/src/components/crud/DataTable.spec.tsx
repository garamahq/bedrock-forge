import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DataTable, type Column } from "./DataTable";

interface Row {
  id: number;
  name: string;
  latency: number;
}

const ROWS: Row[] = [
  { id: 1, name: "Bravo", latency: 250 },
  { id: 2, name: "Alpha", latency: 80 },
];

describe("DataTable aria-sort and sorting", () => {
  it("sets aria-sort on sortable headers and sorts client-side via sortValue", async () => {
    const user = userEvent.setup();
    const columns: Column<Row>[] = [
      {
        id: "name",
        header: "Name",
        render: (r) => r.name,
        sortValue: (r) => r.name,
      },
      {
        id: "latency",
        header: "Latency",
        render: (r) => `${r.latency}ms`,
        sortValue: (r) => r.latency,
      },
      {
        id: "notes",
        header: "Notes",
        render: () => "—",
      },
    ];

    render(<DataTable columns={columns} data={ROWS} rowKey={(r) => r.id} />);

    const nameHeader = screen.getByRole("columnheader", { name: "Name" });
    const latencyHeader = screen.getByRole("columnheader", { name: "Latency" });
    const notesHeader = screen.getByRole("columnheader", { name: "Notes" });

    expect(nameHeader).toHaveAttribute("aria-sort", "none");
    expect(latencyHeader).toHaveAttribute("aria-sort", "none");
    expect(notesHeader).not.toHaveAttribute("aria-sort");

    await user.click(screen.getByRole("button", { name: "Name" }));
    expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
    expect(latencyHeader).toHaveAttribute("aria-sort", "none");

    const bodyRowsAsc = screen.getAllByRole("row").slice(1);
    expect(within(bodyRowsAsc[0]).getByText("Alpha")).toBeInTheDocument();
    expect(within(bodyRowsAsc[1]).getByText("Bravo")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Name" }));
    expect(nameHeader).toHaveAttribute("aria-sort", "descending");

    const bodyRowsDesc = screen.getAllByRole("row").slice(1);
    expect(within(bodyRowsDesc[0]).getByText("Bravo")).toBeInTheDocument();
    expect(within(bodyRowsDesc[1]).getByText("Alpha")).toBeInTheDocument();
  });

  it("supports controlled sortBy, sortDirection, and onSortChange with aria-sort", async () => {
    const user = userEvent.setup();
    const onSortChange = vi.fn();
    const columns: Column<Row>[] = [
      {
        id: "name",
        header: "Name",
        render: (r) => r.name,
        sortable: true,
      },
    ];

    render(
      <DataTable
        columns={columns}
        data={ROWS}
        rowKey={(r) => r.id}
        sortBy="name"
        sortDirection="asc"
        onSortChange={onSortChange}
      />,
    );

    const nameHeader = screen.getByRole("columnheader", { name: "Name" });
    expect(nameHeader).toHaveAttribute("aria-sort", "ascending");

    await user.click(screen.getByRole("button", { name: "Name" }));
    expect(onSortChange).toHaveBeenCalledWith("name", "desc");
  });
});
