import { dataTableColumns } from "@donaldgifford/design-system/blocks/data-table";
import { InlineEmpty } from "@donaldgifford/design-system/blocks/inline-state";
import {
  ListCard,
  type ListCardProps,
  type ListState,
} from "@donaldgifford/design-system/blocks/list-card";
import { Badge } from "@donaldgifford/design-system/components/badge";
import { ApiError } from "@donaldgifford/design-system/lib/errors";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { fn } from "storybook/test";

interface Run {
  id: string;
  job: string;
  outcome: "succeeded" | "failed";
  duration: string;
}

const runs: Run[] = Array.from({ length: 12 }, (_, i) => ({
  id: `run-${112 - i}`,
  job: ["nightly-backup", "sync-inventory", "rotate-keys"][i % 3] ?? "nightly-backup",
  outcome: i % 4 === 2 ? "failed" : "succeeded",
  duration: `${(i % 5) + 1}m ${(i * 7) % 60}s`,
}));

const helper = dataTableColumns<Run>();
const columns = helper.columns([
  helper.accessor("id", {
    header: "Run",
    cell: ({ getValue }) => <code className="font-mono text-xs">{getValue()}</code>,
  }),
  helper.accessor("job", { header: "Job" }),
  helper.accessor("outcome", {
    header: "Outcome",
    cell: ({ getValue }) => (
      <Badge variant={getValue() === "failed" ? "destructive" : "success"}>{getValue()}</Badge>
    ),
  }),
  helper.accessor("duration", {
    header: "Duration",
    meta: { numeric: true, hideBelow: "compact" },
  }),
]);

const settled: ListState<Run> = {
  items: runs.slice(0, 5),
  isPending: false,
  isError: false,
  error: null,
  hasNextPage: true,
  isFetchingNextPage: false,
  fetchNextPage: fn(),
  refetch: fn(),
};

const meta = {
  title: "Blocks/ListCard",
  component: ListCard<Run>,
  args: {
    list: settled,
    columns,
    label: "Runs, newest first",
    noun: "runs",
    getRowId: (run) => run.id,
  },
} satisfies Meta<typeof ListCard<Run>>;

export default meta;
type Story = StoryObj<typeof meta>;

function Paged(props: ListCardProps<Run>) {
  const [loaded, setLoaded] = useState(5);
  return (
    <ListCard
      {...props}
      list={{
        ...props.list,
        items: runs.slice(0, loaded),
        hasNextPage: loaded < runs.length,
        fetchNextPage: () => setLoaded((n) => Math.min(runs.length, n + 5)),
      }}
    />
  );
}

/** "Load more" adds a page until there are none left. */
export const Default: Story = { render: (args) => <Paged {...args} /> };

/** The first page is loading. */
export const Loading: Story = {
  args: { list: { ...settled, items: [], isPending: true, hasNextPage: false } },
};

/** The next page is loading. */
export const LoadingMore: Story = { args: { list: { ...settled, isFetchingNextPage: true } } };

export const Empty: Story = {
  args: { list: { ...settled, items: [], hasNextPage: false } },
};

/** A filtered list says why it is empty. */
export const EmptyFiltered: Story = {
  args: {
    list: { ...settled, items: [], hasNextPage: false },
    empty: <InlineEmpty>No runs match these filters.</InlineEmpty>,
  },
};

/** A failed request takes the card's place. */
export const Failed: Story = {
  args: {
    list: {
      ...settled,
      items: [],
      isError: true,
      error: new ApiError(503, "unavailable", "The run store is not answering."),
      hasNextPage: false,
    },
  },
};

/** Rows open a detail panel beside the list, so it drops its compact columns. */
export const Selected: Story = {
  args: { onRowClick: fn(), selectedId: "run-111", compact: true },
};
