import {type ReactNode, useState} from "react";
import {
  type ColumnDef,
  type ColumnFiltersState,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  type Row,
  type RowData,
  type SortingState,
  useReactTable,
} from "@tanstack/react-table";
import {useTranslation} from "react-i18next";
import {
  RiArrowDownLine,
  RiArrowLeftSLine,
  RiArrowRightSLine,
  RiArrowUpLine,
  RiExpandUpDownLine,
  RiSearchEyeLine,
  RiSearchLine,
} from "@remixicon/react";
import {cn} from "cn";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {EmptyState} from "@/components/data/EmptyState";
import {ProblemAlert} from "@/components/ProblemAlert";

declare module "@tanstack/react-table" {
  // oxlint-disable-next-line no-unused-vars -- the generic parameters must match the library's declaration.
  interface ColumnMeta<TData extends RowData, TValue> {
    align?: "right";
    mono?: boolean;
    className?: string;
  }
}

export interface DataTableFilter {
  columnId: string;
  label: string;
  options: {value: string; label: string}[];
}

interface DataTableProps<T> {
  // label names the table for assistive technology, such as "Ledgers".
  label: string;
  columns: ColumnDef<T>[];
  data: T[];
  isPending: boolean;
  error?: unknown;
  onRetry?: () => void;
  getRowId?: (row: T) => string;
  // search shows a search box over the loaded rows; searchText answers the text a row is found by.
  search?: {placeholder: string; searchText: (row: T) => string};
  filters?: DataTableFilter[];
  toolbar?: ReactNode;
  empty: ReactNode;
  initialSort?: SortingState;
  pageSize?: number;
  // The next cursor page of the server, fetched when the person pages past the loaded rows.
  hasNextPage?: boolean;
  isFetchingNextPage?: boolean;
  fetchNextPage?: () => Promise<unknown>;
}

const pageSizes = [25, 50, 100];

function matchesFilter<T>(row: Row<T>, columnId: string, value: unknown): boolean {
  return value === undefined || value === "" || String(row.getValue(columnId)) === value;
}

// DataTable is every list of the console: sortable columns, a search over the loaded rows, filters for the
// columns with few values, pages, and the server's next cursor page past the last loaded row.
// Columns sort only with enableSorting: true.
export function DataTable<T>({
  label,
  columns,
  data,
  isPending,
  error,
  onRetry,
  getRowId,
  search,
  filters = [],
  toolbar,
  empty,
  initialSort = [],
  pageSize = 25,
  hasNextPage = false,
  isFetchingNextPage = false,
  fetchNextPage,
}: DataTableProps<T>) {
  const {t} = useTranslation();
  const [sorting, setSorting] = useState<SortingState>(initialSort);
  const [query, setQuery] = useState("");
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [pagination, setPagination] = useState({pageIndex: 0, pageSize});
  // oxlint-disable-next-line react/incompatible-library -- TanStack Table hands out new functions each render by design.
  const table = useReactTable({
    data,
    columns,
    getRowId,
    state: {sorting, globalFilter: query, columnFilters, pagination},
    onSortingChange: setSorting,
    onGlobalFilterChange: setQuery,
    onColumnFiltersChange: setColumnFilters,
    onPaginationChange: setPagination,
    globalFilterFn: (row, _columnId, value: string) =>
      search ? search.searchText(row.original).toLowerCase().includes(value.trim().toLowerCase()) : true,
    defaultColumn: {filterFn: matchesFilter, enableSorting: false},
    autoResetPageIndex: false,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  const filtered = table.getFilteredRowModel().rows.length;
  const rows = table.getRowModel().rows;
  const from = filtered === 0 ? 0 : pagination.pageIndex * pagination.pageSize + 1;
  const to = Math.min(filtered, (pagination.pageIndex + 1) * pagination.pageSize);
  const narrowed = query.trim() !== "" || columnFilters.length > 0;
  const canGoNext = table.getCanNextPage() || (hasNextPage && fetchNextPage !== undefined);
  const columnCount = table.getVisibleLeafColumns().length;

  const goToFirstPage = () => setPagination((current) => ({...current, pageIndex: 0}));
  const clear = () => {
    setQuery("");
    setColumnFilters([]);
    goToFirstPage();
  };
  const goNext = async () => {
    if (!table.getCanNextPage() && hasNextPage && fetchNextPage) {
      await fetchNextPage();
    }
    setPagination((current) => ({...current, pageIndex: current.pageIndex + 1}));
  };

  const showToolbar = search !== undefined || filters.length > 0 || toolbar !== undefined;

  return (
    <div className="grid gap-3">
      {showToolbar && (
        <div className="flex flex-wrap items-center gap-2">
          {search && (
            <div className="relative w-full sm:w-72">
              <RiSearchLine
                className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                type="search"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  goToFirstPage();
                }}
                placeholder={search.placeholder}
                aria-label={search.placeholder}
                className="pl-8"
              />
            </div>
          )}
          {filters.map((filter) => {
            const chosen = columnFilters.find((f) => f.id === filter.columnId)?.value;
            const value = typeof chosen === "string" ? chosen : "";
            const items = [{value: "__all", label: t("table.all")}, ...filter.options];
            return (
              <Select
                key={filter.columnId}
                items={items}
                value={value || "__all"}
                onValueChange={(next) => {
                  setColumnFilters((current) => [
                    ...current.filter((f) => f.id !== filter.columnId),
                    ...(next === null || next === "__all" ? [] : [{id: filter.columnId, value: next}]),
                  ]);
                  goToFirstPage();
                }}
              >
                <SelectTrigger className="w-auto min-w-36" aria-label={t("table.filter", {column: filter.label})}>
                  <span className="text-muted-foreground">{filter.label}:</span>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {items.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            );
          })}
          {narrowed && (
            <Button variant="ghost" size="sm" onClick={clear}>
              {t("table.clear")}
            </Button>
          )}
          {toolbar && <div className="ml-auto flex flex-wrap items-center gap-2">{toolbar}</div>}
        </div>
      )}
      <div className="overflow-hidden rounded-lg border bg-card">
        <Table aria-label={label}>
          <TableHeader className="bg-muted/60">
            {table.getHeaderGroups().map((group) => (
              <TableRow key={group.id} className="hover:bg-transparent">
                {group.headers.map((header) => {
                  const meta = header.column.columnDef.meta;
                  const sorted = header.column.getIsSorted();
                  const title = header.isPlaceholder
                    ? null
                    : flexRender(header.column.columnDef.header, header.getContext());
                  return (
                    <TableHead
                      key={header.id}
                      aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                      className={cn(
                        "h-8 px-3 text-xs font-medium text-muted-foreground",
                        meta?.align === "right" && "text-right",
                        meta?.className,
                      )}
                    >
                      {header.column.getCanSort() ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className={cn(
                            "-mx-1 inline-flex items-center gap-1 rounded px-1 hover:text-foreground",
                            meta?.align === "right" && "flex-row-reverse",
                          )}
                        >
                          {title}
                          {sorted === "asc" ? (
                            <RiArrowUpLine className="size-3.5" aria-hidden />
                          ) : sorted === "desc" ? (
                            <RiArrowDownLine className="size-3.5" aria-hidden />
                          ) : (
                            <RiExpandUpDownLine className="size-3.5 opacity-50" aria-hidden />
                          )}
                        </button>
                      ) : (
                        title
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {isPending ? (
              Array.from({length: 5}, (_row, i) => (
                <TableRow key={i} className="hover:bg-transparent">
                  {Array.from({length: columnCount}, (_cell, j) => (
                    <TableCell key={j} className="h-9 px-3">
                      <Skeleton className="h-4 w-full max-w-40" />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : error ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={columnCount} className="p-4 whitespace-normal">
                  <ProblemAlert error={error} onRetry={onRetry} />
                </TableCell>
              </TableRow>
            ) : data.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={columnCount} className="whitespace-normal">
                  {empty}
                </TableCell>
              </TableRow>
            ) : rows.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={columnCount} className="whitespace-normal">
                  <EmptyState
                    icon={RiSearchEyeLine}
                    title={query.trim() ? t("table.noResults", {query: query.trim()}) : t("table.noMatches")}
                    description={t("table.noResultsHint")}
                    action={
                      <Button variant="outline" size="sm" onClick={clear}>
                        {t("table.clear")}
                      </Button>
                    }
                  />
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => (
                <TableRow key={row.id}>
                  {row.getVisibleCells().map((cell) => {
                    const meta = cell.column.columnDef.meta;
                    return (
                      <TableCell
                        key={cell.id}
                        className={cn(
                          "h-9 px-3 py-1.5",
                          meta?.align === "right" && "text-right tabular-nums",
                          meta?.mono && "font-mono text-[13px]",
                          meta?.className,
                        )}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        {!isPending && !error && data.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t px-3 py-2 text-xs text-muted-foreground">
            <span aria-live="polite">
              {hasNextPage
                ? t("table.showingMore", {from, to, total: filtered})
                : t("table.showing", {from, to, total: filtered})}
            </span>
            <div className="flex items-center gap-3">
              <label className="hidden items-center gap-2 sm:flex">
                {t("table.rowsPerPage")}
                <Select
                  items={pageSizes.map((size) => ({value: String(size), label: size}))}
                  value={String(pagination.pageSize)}
                  onValueChange={(value) => value && setPagination({pageIndex: 0, pageSize: Number(value)})}
                >
                  <SelectTrigger size="sm" className="h-7 w-18">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {pageSizes.map((size) => (
                        <SelectItem key={size} value={String(size)}>
                          {size}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </label>
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label={t("table.previous")}
                  disabled={!table.getCanPreviousPage()}
                  onClick={() => table.previousPage()}
                >
                  <RiArrowLeftSLine />
                </Button>
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label={t("table.next")}
                  disabled={!canGoNext || isFetchingNextPage}
                  aria-busy={isFetchingNextPage}
                  onClick={() => void goNext()}
                >
                  <RiArrowRightSLine />
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
