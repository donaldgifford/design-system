import { describe, expect, mock, test } from "bun:test";
import { dataTableColumns } from "@donaldgifford/design-system/blocks/data-table";
import { ListCard, type ListState } from "@donaldgifford/design-system/blocks/list-card";
import { expectNoA11yViolations } from "@test/axe";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

interface Run {
  id: string;
  job: string;
  took: number;
}

const runs: Run[] = [
  { id: "r3", job: "sync", took: 9 },
  { id: "r1", job: "backup", took: 30 },
  { id: "r2", job: "rotate", took: 4 },
];

const helper = dataTableColumns<Run>();
const columns = helper.columns([
  helper.accessor("job", { header: "Job" }),
  helper.accessor("took", { header: "Took", meta: { hideBelow: "compact" } }),
]);

function state(over: Partial<ListState<Run>> = {}): ListState<Run> {
  return {
    items: runs,
    isPending: false,
    isError: false,
    error: null,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: () => undefined,
    refetch: () => undefined,
    ...over,
  };
}

const base = { columns, label: "Runs", noun: "runs", getRowId: (run: Run) => run.id };

describe("ListCard", () => {
  test("shows the rows in the API's order, with headers that do not sort", async () => {
    const { container } = render(
      <main>
        <ListCard {...base} list={state()} />
      </main>,
    );
    const table = screen.getByRole("table", { name: "Runs" });
    const ids = [...table.querySelectorAll("[data-row-id]")].map((r) =>
      r.getAttribute("data-row-id"),
    );
    expect(ids).toEqual(["r3", "r1", "r2"]);
    expect(within(table).queryByRole("button")).toBeNull();
    await expectNoA11yViolations(container);
  });

  test("Load more asks for the next page, and goes on the last one", async () => {
    const fetchNextPage = mock(() => undefined);
    const { rerender } = render(
      <ListCard {...base} list={state({ hasNextPage: true, fetchNextPage })} />,
    );
    expect(screen.getByText("3 loaded runs")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(fetchNextPage).toHaveBeenCalledTimes(1);

    rerender(<ListCard {...base} list={state({ hasNextPage: true, isFetchingNextPage: true })} />);
    expect(screen.getByRole("button", { name: "Loading…" })).toBeDisabled();

    rerender(<ListCard {...base} list={state()} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("3 loaded runs")).toBeInTheDocument();
  });

  test("the first page is a skeleton, not an empty list", () => {
    const { container } = render(
      <ListCard {...base} list={state({ items: [], isPending: true })} />,
    );
    expect(container.querySelectorAll("tr[aria-busy=true]")).toHaveLength(3);
    expect(screen.queryByText("No runs yet.")).toBeNull();
    expect(container.querySelector("[data-slot=load-more]")).toBeNull();
  });

  test("an empty list says so in the noun's words, or the caller's", () => {
    const list = state({ items: [] });
    const { container, rerender } = render(<ListCard {...base} list={list} />);
    expect(screen.getByText("No runs yet.")).toBeInTheDocument();
    expect(container.querySelector("[data-slot=load-more]")).toBeNull();
    rerender(<ListCard {...base} list={list} empty="No runs match." />);
    expect(screen.getByText("No runs match.")).toBeInTheDocument();
    expect(screen.queryByText("No runs yet.")).toBeNull();
  });

  test("a failure takes the card's place, and Retry refetches", async () => {
    const refetch = mock(() => undefined);
    const { container } = render(
      <main>
        <ListCard
          {...base}
          list={state({ isError: true, error: new Error("no answer"), refetch })}
        />
      </main>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("no answer");
    expect(screen.queryByRole("table")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledTimes(1);
    await expectNoA11yViolations(container);
  });

  test("a row opens, is marked selected, and compact drops its columns", async () => {
    const onRowClick = mock((_run: Run) => undefined);
    const { container } = render(
      <ListCard {...base} list={state()} onRowClick={onRowClick} selectedId="r1" compact />,
    );
    await userEvent.click(screen.getByText("rotate"));
    expect(onRowClick).toHaveBeenCalledWith(runs[2]);
    const selected = container.querySelectorAll("[data-state=selected]");
    expect([...selected].map((r) => r.getAttribute("data-row-id"))).toEqual(["r1"]);
    expect(screen.queryByText("Took")).toBeNull();
  });
});
