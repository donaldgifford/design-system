import { DataTable, type DataTableColumn } from "@donaldgifford/design-system/blocks/data-table";
import { ErrorState } from "@donaldgifford/design-system/blocks/error-state";
import { InlineEmpty } from "@donaldgifford/design-system/blocks/inline-state";
import { LoadMore } from "@donaldgifford/design-system/blocks/load-more";
import { Card } from "@donaldgifford/design-system/components/card";
import { cn } from "@donaldgifford/design-system/lib/utils";
import type { RowData } from "@tanstack/react-table";
import type { ReactNode } from "react";

/**
 * A list as the app has it so far. These are the names a TanStack
 * infinite query uses, with its pages flattened into `items`, but
 * anything of this shape will do. A list with no pages has
 * `hasNextPage: false`.
 */
export interface ListState<T> {
  items: readonly T[];
  /** The first page is still loading. */
  isPending: boolean;
  isError: boolean;
  error: unknown;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => unknown;
  /** Called by the error's Retry. */
  refetch: () => unknown;
}

export interface ListCardProps<T extends RowData> {
  list: ListState<T>;
  columns: ReadonlyArray<DataTableColumn<T>>;
  /** The table's accessible name: "Runs, newest first". */
  label: string;
  /** What a row is, plural: "runs". It is in the count and the empty line. */
  noun: string;
  getRowId: (row: T) => string;
  onRowClick?: ((row: T) => void) | undefined;
  /** The id (as `getRowId` gives it) of the row to mark selected: the one a detail panel shows. */
  selectedId?: string | undefined;
  /** The card shares its row with a detail panel: columns marked `hideBelow: "compact"` go. */
  compact?: boolean | undefined;
  /** Shown when there is nothing; omitted, "No {noun} yet." */
  empty?: ReactNode | undefined;
  className?: string | undefined;
}

/**
 * A list from an API in a card, with the states it goes through: a
 * skeleton while the first page loads, a line when there is nothing, the
 * rows with "Load more" under them, and the problem with a retry, in
 * place of the card, when a request fails.
 *
 * The rows are in the order the API gave and the headers do not sort: a
 * list that is only partly loaded cannot be sorted here. For a table
 * that sorts, filters or has numbered pages use `DataTable`.
 */
export function ListCard<T extends RowData>({
  list,
  columns,
  label,
  noun,
  getRowId,
  onRowClick,
  selectedId,
  compact,
  empty,
  className,
}: ListCardProps<T>) {
  if (list.isError) {
    return (
      <ErrorState error={list.error} onRetry={() => void list.refetch()} className={className} />
    );
  }
  return (
    <Card data-slot="list-card" className={cn("gap-0 py-0", className)}>
      <DataTable
        columns={columns}
        data={list.items}
        label={label}
        bare
        manual
        sortable={false}
        isLoading={list.isPending}
        getRowId={getRowId}
        onRowClick={onRowClick}
        selectedId={selectedId}
        compact={compact}
        empty={empty ?? <InlineEmpty>No {noun} yet.</InlineEmpty>}
      />
      {list.items.length > 0 ? (
        <LoadMore
          loaded={list.items.length}
          hasMore={list.hasNextPage}
          loading={list.isFetchingNextPage}
          onMore={() => void list.fetchNextPage()}
          noun={noun}
        />
      ) : null}
    </Card>
  );
}
