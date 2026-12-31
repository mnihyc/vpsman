import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  functionalUpdate,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnSizingState,
  type Row,
  type SortingState,
  type Updater,
  type VisibilityState,
} from "@tanstack/react-table";
import { arrayMove } from "@dnd-kit/sortable";
import { ArrowDown, ArrowUp, ChevronDown, X } from "lucide-react";
import { useHistoryEntryState } from "../historyEntryState";
import {
  filterBySearchExpression,
  type SearchFields,
} from "../searchExpression";
import { Button, IconButton, Menu, type MenuItem } from "../ui/controls";
import { Empty, LoadingRows } from "../ui/display";
import { Sheet } from "../ui/overlays";
import { GridFooter } from "./dataGrid/GridFooter";
import { ColumnOrdering, GridHeader } from "./dataGrid/GridHeader";
import {
  GridBoard,
  GridPhoneRows,
  GridTableRows,
  revealCutText,
  type GridRowModel,
} from "./dataGrid/GridRows";
import {
  collectGroups,
  columnTrack,
  DEFAULT_COLUMN_MIN_SIZE,
  DEFAULT_COLUMN_SIZE,
  gridControlId,
  hasOwn,
  PAGE_SIZES,
  readGridPreferences,
  reconcileColumnOrder,
  singularOf,
  useElementWidth,
  useMediaQuery,
  writeGridPreferences,
  type GridGroup,
} from "./dataGrid/gridState";
import {
  ColumnMenu,
  GridToolbar,
  SelectionActions,
} from "./dataGrid/GridToolbar";
import type {
  ConsoleDataGridAction,
  ConsoleDataGridColumn,
  ConsoleDataGridGroup,
  ConsoleDataGridRemote,
  ConsoleDataGridSearchState,
  GridCardState,
} from "./dataGrid/types";
import { SearchExpressionInput } from "./SearchExpressionInput";
import { searchProblem } from "../searchProblem";
import {
  buildParseableSearchValueSuggestions,
  searchFieldsForSearchValues,
} from "./searchSuggestions";

export { reconcileColumnOrder, useMediaQuery } from "./dataGrid/gridState";
export type {
  ConsoleDataGridAction,
  ConsoleDataGridColumn,
  ConsoleDataGridGroup,
  ConsoleDataGridRemote,
  ConsoleDataGridRemoteRequest,
  ConsoleDataGridSearchState,
  GridCardState,
} from "./dataGrid/types";

const GROUP_COLUMN = "__group";
const DEFAULT_PAGE_SIZE = 50;
/** Fewer columns than this are not worth a column menu. */
const COLUMN_MENU_FROM = 4;

export type ConsoleDataGridProps<T> = {
  /** Actions on the selected rows, shown in the toolbar while selecting. */
  actions?: ConsoleDataGridAction<T>[];
  columns: ConsoleDataGridColumn<T>[];
  defaultColumnVisibility?: VisibilityState;
  defaultPageSize?: number;
  defaultSorting?: SortingState;
  /** Width of the side sheet that shows `renderExpandedRow`. */
  detailSize?: "lg" | "md" | "xl";
  detailTitle?: (row: T) => ReactNode;
  empty?: ReactNode;
  /** Fills the page height: rows scroll, header and paging stay in view. */
  fill?: boolean;
  getRowId: (row: T) => string;
  groupBy?: (row: T) => ConsoleDataGridGroup | null;
  itemLabel?: string;
  /** First load only. A refresh keeps the current rows on screen. */
  loading?: boolean;
  onExpandedRowChange?: (row: T | null) => void;
  onOpenRow?: (row: T) => void;
  onSearchChange?: (search: string) => void;
  onSearchStateChange?: (state: ConsoleDataGridSearchState) => void;
  onSelectedIdsChange?: (ids: string[]) => void;
  onSelectionChange?: (rows: T[]) => void;
  onSortingChange?: (sorting: SortingState) => void;
  /** Change only when this mounted grid switches to a different logical list. */
  pageResetKey?: string | number | null;
  remote?: ConsoleDataGridRemote;
  /** Draws one card for `view="cards"`. */
  renderCard?: (row: T, state: GridCardState) => ReactNode;
  /** Details of one row. Opens in a side sheet with next and previous. */
  renderExpandedRow?: (row: T) => ReactNode;
  /** Page controls acting on all search matches, across pages. */
  renderMatchingActions?: (rows: T[], selected: T[]) => ReactNode;
  renderSelectionPanel?: (rows: T[]) => ReactNode;
  /** Actions on one row: its "…" menu and its right-click menu. */
  rowActions?: ConsoleDataGridAction<T>[];
  /** Makes the name a real link, so it can open in a new tab. */
  rowHref?: (row: T) => string;
  rows: T[];
  rowsTruncated?: boolean;
  /** Controlled search text. Without it the grid keeps its own. */
  search?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  selectable?: boolean;
  selectedIds?: string[];
  sorting?: SortingState;
  storageKey: string;
  /** Names the grid for assistive technology. The page shows the heading. */
  title: string;
  /** Filters that belong to this table, placed after the search box. */
  toolbarActions?: ReactNode;
  truncatedEmpty?: ReactNode;
  truncatedSearchEmpty?: ReactNode;
  truncatedStatus?: ReactNode;
  view?: "cards" | "table";
};

export function ConsoleDataGrid<T>(props: ConsoleDataGridProps<T>) {
  const {
    actions = [],
    columns,
    defaultColumnVisibility,
    defaultPageSize = DEFAULT_PAGE_SIZE,
    defaultSorting,
    detailSize = "lg",
    detailTitle,
    empty,
    fill = false,
    getRowId,
    groupBy,
    itemLabel = "rows",
    loading = false,
    onExpandedRowChange,
    onOpenRow,
    onSearchChange,
    onSearchStateChange,
    onSelectedIdsChange,
    onSelectionChange,
    onSortingChange,
    pageResetKey,
    remote,
    renderCard,
    renderExpandedRow,
    renderSelectionPanel,
    rowActions = [],
    rowHref,
    rows,
    rowsTruncated = false,
    searchable = true,
    searchPlaceholder,
    selectable = actions.length > 0 || Boolean(onSelectionChange),
    storageKey,
    title,
    toolbarActions,
    truncatedEmpty,
    truncatedSearchEmpty,
    truncatedStatus,
    view = "table",
  } = props;
  const isRemote = Boolean(remote);
  const controlId = gridControlId(storageKey);
  const preferenceKey = `${storageKey}:v2`;
  const rootRef = useRef<HTMLDivElement>(null);
  const width = useElementWidth(rootRef);
  const phone = useMediaQuery("(max-width: 720px)");

  /* What the person arranged ------------------------------------------------ */
  const [preferences] = useState(() => readGridPreferences(preferenceKey));
  const [phoneTable, setPhoneTable] = useState(preferences.phoneTable === true);
  const phoneCards = phone && !phoneTable;
  const [columnSizing, setColumnSizing] = useState<ColumnSizingState>(
    preferences.columnSizing ?? {},
  );
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>(
    preferences.columnVisibility ?? {},
  );
  const [columnOrder, setColumnOrder] = useState<string[]>(
    preferences.columnOrder ?? [],
  );
  const [pageSize, setPageSize] = useState(
    preferences.pageSize ?? defaultPageSize,
  );
  const [ownSorting, setOwnSorting] = useState<SortingState>(
    preferences.sorting ?? defaultSorting ?? [],
  );
  const sorting = props.sorting ?? ownSorting;
  function changeSorting(updater: Updater<SortingState>) {
    const next = functionalUpdate(updater, sorting).filter(
      (entry) => entry.id !== GROUP_COLUMN,
    );
    setOwnSorting(next);
    onSortingChange?.(next);
  }

  /* Search: Back restores it, and opening a row keeps the list as it is ------- */
  const [ownSearch, setOwnSearch] = useHistoryEntryState<string>(
    `grid:${storageKey}:search`,
    (shown = "") => shown,
  );
  const search = props.search ?? ownSearch;
  const changeSearch = (next: string) => {
    if (props.search === undefined) setOwnSearch(next);
    onSearchChange?.(next);
  };
  const searchValues = (row: T) =>
    columns.map((column) => searchedValue(column, row));
  const searchFields = (row: T): SearchFields =>
    searchFieldsForSearchValues(searchValues(row));
  const found = useMemo(
    () =>
      isRemote
        ? { error: remote?.queryError ?? null, items: rows }
        : filterBySearchExpression(rows, search, searchFields),
    // The field builders depend on the columns only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columns, isRemote, remote?.queryError, rows, search],
  );
  const suggestions = useCallback(
    () =>
      buildParseableSearchValueSuggestions(rows, searchValues, searchFields),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columns, rows],
  );

  /* Groups -------------------------------------------------------------------- */
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const groups = useMemo(
    () => collectGroups(found.items, groupBy),
    [found.items, groupBy],
  );
  // A collapsed group keeps one row, which only carries its heading.
  const tableRows = useMemo(() => {
    if (!groups || collapsed.size === 0) return found.items;
    return found.items.filter((row) => {
      const group = groups.get(row);
      return !group || !collapsed.has(group.id) || group.rows[0] === row;
    });
  }, [collapsed, found.items, groups]);

  /* Columns ------------------------------------------------------------------- */
  const columnById = useMemo(
    () => new Map(columns.map((column) => [column.id, column])),
    [columns],
  );
  const primaryId =
    columns.find((column) => column.mobilePrimary)?.id ?? columns[0]?.id;
  const defaultOrder = useMemo(
    () => columns.map((column) => column.id),
    [columns],
  );
  const order = useMemo(
    () => reconcileColumnOrder(columnOrder, defaultOrder),
    [columnOrder, defaultOrder],
  );
  const visibility = useMemo<VisibilityState>(() => {
    const shown: VisibilityState = {
      ...defaultColumnVisibility,
      ...columnVisibility,
      [GROUP_COLUMN]: false,
    };
    for (const column of columns) {
      if (
        column.hideBelow &&
        width < column.hideBelow &&
        columnVisibility[column.id] !== true
      ) {
        shown[column.id] = false;
      }
    }
    return shown;
  }, [columnVisibility, columns, defaultColumnVisibility, width]);
  const tableColumns = useMemo<ColumnDef<T>[]>(
    () => [
      ...(groups
        ? [
            {
              accessorFn: (row: T) => groups.get(row)?.index ?? 0,
              id: GROUP_COLUMN,
            },
          ]
        : []),
      ...columns.map((column) => ({
        accessorFn: (row: T) =>
          column.sortValue?.(row) ?? column.searchValue?.(row) ?? "",
        enableHiding: column.enableHiding ?? column.id !== primaryId,
        header: column.header,
        id: column.id,
        minSize: column.resizeMinSize ?? 56,
        size: Math.max(
          column.size ?? DEFAULT_COLUMN_SIZE,
          column.minSize ?? DEFAULT_COLUMN_MIN_SIZE,
        ),
      })),
    ],
    [columns, groups, primaryId],
  );

  /* Selection: by id, so it survives paging, searching and refreshes ---------- */
  const [ownSelected, setOwnSelected] = useState<string[]>([]);
  const selectedIds = props.selectedIds ?? ownSelected;
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const rowSelection = useMemo(
    () => Object.fromEntries(selectedIds.map((id) => [id, true])),
    [selectedIds],
  );
  const lastSelectedRef = useRef<string | null>(null);
  function select(ids: Iterable<string>, selected: boolean) {
    const next = new Set(selectedIds);
    for (const id of ids) {
      if (selected) next.add(id);
      else next.delete(id);
    }
    const list = [...next];
    if (props.selectedIds === undefined) setOwnSelected(list);
    onSelectedIdsChange?.(list);
  }
  // Remote pages come and go; keep the selected records, not every page seen.
  const selectedRecords = useRef(new Map<string, T>());
  const selectedRows = useMemo(() => {
    const known = isRemote
      ? new Map(selectedRecords.current)
      : new Map<string, T>();
    for (const row of rows) known.set(getRowId(row), row);
    const list = selectedIds.flatMap((id) => {
      const row = known.get(id);
      return row === undefined ? [] : [row];
    });
    selectedRecords.current = new Map(list.map((row) => [getRowId(row), row]));
    return list;
  }, [getRowId, isRemote, rows, selectedIds]);

  const table = useReactTable({
    // A refresh of the same list must not send the person back to page one.
    autoResetPageIndex: false,
    columnResizeMode: "onChange",
    columns: tableColumns,
    data: tableRows,
    enableRowSelection: selectable,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getRowId,
    getSortedRowModel: getSortedRowModel(),
    manualPagination: isRemote,
    manualSorting: isRemote,
    onColumnOrderChange: setColumnOrder,
    onColumnSizingChange: setColumnSizing,
    onSortingChange: changeSorting,
    state: {
      columnOrder: order,
      columnSizing,
      columnVisibility: visibility,
      rowSelection,
      sorting: groups
        ? [{ desc: false, id: GROUP_COLUMN }, ...sorting]
        : sorting,
    },
  });

  useEffect(() => {
    table.setPageSize(pageSize);
  }, [pageSize, table]);
  useEffect(() => {
    if (!isRemote) table.setPageIndex(0);
  }, [groupBy, isRemote, pageResetKey, search, sorting, storageKey, table]);
  useEffect(() => {
    if (isRemote) return;
    const pages = Math.ceil(tableRows.length / pageSize);
    if (table.getState().pagination.pageIndex >= pages) {
      table.setPageIndex(Math.max(0, pages - 1));
    }
  }, [isRemote, pageSize, table, tableRows.length]);
  useEffect(() => {
    writeGridPreferences(preferenceKey, {
      phoneTable,
      columnOrder: order,
      columnSizing,
      columnVisibility,
      pageSize,
      sorting: ownSorting,
    });
  }, [
    columnSizing,
    columnVisibility,
    order,
    ownSorting,
    pageSize,
    phoneTable,
    preferenceKey,
  ]);

  /* Tell the page what changed --------------------------------------------------- */
  const latest = useRef({
    onExpandedRowChange,
    onSearchStateChange,
    onSelectionChange,
  });
  latest.current = {
    onExpandedRowChange,
    onSearchStateChange,
    onSelectionChange,
  };
  const requestRef = useRef(remote?.onRequest);
  requestRef.current = remote?.onRequest;
  useEffect(() => {
    requestRef.current?.({ pageSize, query: search, sorting });
  }, [isRemote, pageSize, search, sorting]);
  useEffect(() => {
    latest.current.onSearchStateChange?.({
      error: found.error,
      matchingCount: found.items.length,
      pageSize,
      query: search,
    });
  }, [found.error, found.items.length, pageSize, search]);
  const selectionKey = selectedRows.map(getRowId).join("\u001f");
  useEffect(() => {
    latest.current.onSelectionChange?.(selectedRows);
    // Fresh row objects with the same ids are not a new selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionKey]);

  /* Rows on this page -------------------------------------------------------------- */
  const placedRows = table.getRowModel().rows;
  // The row that carries the heading of a collapsed group is not drawn. It
  // can neither be selected with the page nor reached with the keyboard.
  const pageRows =
    groups && collapsed.size > 0
      ? placedRows.filter((row) => {
          const group = groups.get(row.original);
          return !group || !collapsed.has(group.id);
        })
      : placedRows;
  const total = remote ? remote.total : tableRows.length;
  const pageIndex = remote?.pageIndex ?? table.getState().pagination.pageIndex;
  const remoteIdle = !remote || (!remote.loading && !remote.error);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const detailIndex = pageRows.findIndex((row) => row.id === detailId);
  const detailRow = pageRows[detailIndex] ?? null;
  const actionable = Boolean(renderExpandedRow || onOpenRow || rowHref);

  const openDetail = useCallback((row: Row<T> | null) => {
    setDetailId(row?.id ?? null);
    latest.current.onExpandedRowChange?.(row?.original ?? null);
  }, []);

  function activate(row: Row<T>) {
    if (onOpenRow) onOpenRow(row.original);
    else if (renderExpandedRow) openDetail(row);
    else if (rowHref) window.location.hash = rowHref(row.original);
  }

  function invoke(action: ConsoleDataGridAction<T>, targets: T[]) {
    if (targets.length === 0 || action.disabled?.(targets)) return;
    if (action.expandRow && renderExpandedRow && targets.length === 1) {
      const id = getRowId(targets[0]);
      openDetail(pageRows.find((row) => row.id === id) ?? null);
    }
    action.onSelect(targets);
  }

  const menuItems = (
    source: ConsoleDataGridAction<T>[],
    targets: T[],
  ): MenuItem[] =>
    source
      .filter((action) => !action.hidden?.(targets))
      .map((action) => {
        const disabled = action.disabled?.(targets) ?? false;
        return {
          disabled,
          disabledReason: disabled ? action.description?.(targets) : null,
          label: action.label,
          onSelect: () => invoke(action, targets),
          separatorBefore: action.separatorBefore,
          tone: action.tone,
        };
      });
  const ownActions = rowActions.length > 0 ? rowActions : actions;
  const hasMenu = ownActions.length > 0;

  function selectRow(row: Row<T>, extend: boolean) {
    const selected = !selectedSet.has(row.id);
    const from = pageRows.findIndex(
      (candidate) => candidate.id === lastSelectedRef.current,
    );
    const to = pageRows.indexOf(row);
    const range =
      extend && from >= 0
        ? pageRows.slice(Math.min(from, to), Math.max(from, to) + 1)
        : [row];
    select(
      range.map((entry) => entry.id),
      selected,
    );
    lastSelectedRef.current = row.id;
  }

  function handleRowKey(event: KeyboardEvent<HTMLElement>, row: Row<T>) {
    if (event.target !== event.currentTarget) return;
    const index = pageRows.indexOf(row);
    const steps: Partial<Record<string, number>> = {
      ArrowDown: index + 1,
      ArrowUp: index - 1,
      End: pageRows.length - 1,
      Home: 0,
    };
    const step = steps[event.key];
    if (step !== undefined) {
      const next = pageRows[Math.max(0, Math.min(pageRows.length - 1, step))];
      if (!next) return;
      event.preventDefault();
      setFocusedId(next.id);
      event.currentTarget
        .closest(".gridBody")
        ?.querySelector<HTMLElement>(
          `[data-row-id="${window.CSS.escape(next.id)}"]`,
        )
        ?.focus();
    } else if (event.key === "Enter" && actionable) {
      event.preventDefault();
      activate(row);
    } else if (event.key === " " && selectable) {
      event.preventDefault();
      selectRow(row, event.shiftKey);
    }
  }

  const selecting = selectable && selectedRows.length > 0;
  const pageSelected = pageRows.filter((row) => selectedSet.has(row.id)).length;
  // Checked rows survive a search. The number selected says nothing about
  // the overlap, even when two searches return exactly the same count.
  // For a remote query the only known membership is the loaded page.
  const outside = useMemo(() => {
    if (!selecting || !remoteIdle || found.error) return [];
    if (!isRemote && found.items.length === rows.length) return [];
    const matches = new Set(found.items.map(getRowId));
    return selectedRows.map(getRowId).filter((id) => !matches.has(id));
  }, [
    found,
    getRowId,
    isRemote,
    remoteIdle,
    rows.length,
    selectedRows,
    selecting,
  ]);
  const model: GridRowModel<T> = {
    actionable,
    activate,
    collapsed,
    columnOf: (id) => columnById.get(id),
    controlId,
    groupOf: (row) => groups?.get(row.original) ?? null,
    hasMenu,
    menuItems: (row) => menuItems(ownActions, [row.original]),
    onFocusRow: setFocusedId,
    onKeyDown: handleRowKey,
    onSelectGroup: (group, selected) =>
      select(group.rows.map(getRowId), selected),
    onSelectRow: selectRow,
    onToggleGroup: (id) =>
      setCollapsed((current) => {
        const next = new Set(current);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    openId: detailId,
    primaryId,
    rowHref,
    rows: placedRows,
    selectable,
    selectedInGroup: (group: GridGroup<T>) =>
      group.rows.filter((row) => selectedSet.has(getRowId(row))).length,
    tabStopId:
      (pageRows.find((row) => row.id === focusedId) ?? pageRows[0])?.id ?? null,
    title,
  };

  const headers =
    table
      .getHeaderGroups()[0]
      ?.headers.filter((header) => header.column.id !== GROUP_COLUMN) ?? [];
  const template = [
    ...(selectable ? ["44px"] : []),
    ...headers.map(({ column }) =>
      // Keep the name in sight while swiping across the other columns.
      phone && column.id === primaryId
        ? "min(40vw, 22ch)"
        : columnTrack(
            columnById.get(column.id),
            column.id === primaryId,
            hasOwn(columnSizing, column.id) ? column.getSize() : null,
          ),
    ),
    ...(hasMenu ? ["48px"] : []),
  ].join(" ");

  const clearSearch = (
    <Button icon={X} onClick={() => changeSearch("")}>
      Clear search
    </Button>
  );
  const showsRows = placedRows.length > 0;
  return (
    <div
      aria-label={`${title} data grid`}
      className="consoleDataGrid dataTable"
      data-fill={fill || undefined}
      data-view={view}
      onKeyDown={(event) => {
        const typing = (event.target as HTMLElement).closest("input, textarea");
        if (event.key === "Escape" && selecting && !typing) {
          event.stopPropagation();
          select(selectedIds, false);
        }
      }}
      ref={rootRef}
      role="group"
    >
      {props.renderMatchingActions?.(found.items, selectedRows)}
      {(searchable ||
        toolbarActions ||
        selecting ||
        (phone && view === "table" && columns.length >= COLUMN_MENU_FROM)) && (
        <GridToolbar
          columnMenu={
            view === "table" &&
            columns.length >= COLUMN_MENU_FROM && (
              <ColumnMenu
                phoneTable={phoneTable}
                onPhoneTable={phone ? setPhoneTable : undefined}
                choices={order.flatMap((id) => {
                  const column = table.getColumn(id);
                  const definition = columnById.get(id);
                  return column && definition
                    ? [
                        {
                          canHide: column.getCanHide(),
                          id,
                          label: definition.header,
                          visible: column.getIsVisible(),
                        },
                      ]
                    : [];
                })}
                customized={
                  (phone && phoneTable) ||
                  Object.keys(columnSizing).length > 0 ||
                  Object.keys(columnVisibility).length > 0 ||
                  order.some((id, index) => id !== defaultOrder[index])
                }
                onMove={(id, step) => {
                  const from = order.indexOf(id);
                  setColumnOrder(arrayMove(order, from, from + step));
                }}
                onReset={() => {
                  if (phone) setPhoneTable(false);
                  setColumnOrder([]);
                  setColumnSizing({});
                  setColumnVisibility({});
                }}
                onToggle={(id, shown) =>
                  setColumnVisibility((current) => ({
                    ...current,
                    [id]: shown,
                  }))
                }
                title={title}
              />
            )
          }
          count={gridCount(props, found.items.length, search)}
          search={
            searchable && (
              <SearchExpressionInput
                ariaLabel={`Search ${itemLabel}`}
                className="gridSearch"
                completionProvider={remote?.completionProvider}
                inputId={`${controlId}-search`}
                metaDescription={remote?.help}
                onChange={changeSearch}
                onCompletionLookup={remote?.onCompletionLookup}
                placeholder={searchPlaceholder ?? `Search ${itemLabel}`}
                showVerificationMessage={!isRemote}
                suggestions={isRemote ? undefined : suggestions}
                tooltipMessage={
                  remote
                    ? (searchProblem(found.error) ??
                      remote.error ??
                      remote.help)
                    : null
                }
                value={search}
                verification={
                  found.error
                    ? "invalid"
                    : remote?.loading
                      ? "checking"
                      : "neutral"
                }
                verificationMessage={
                  searchProblem(found.error) ?? remote?.error
                }
              />
            )
          }
          selection={
            selecting && (
              <SelectionActions
                actions={[
                  ...actions,
                  ...(selectedRows.length === 1
                    ? rowActions.filter(
                        (own) =>
                          !actions.some((bulk) => bulk.label === own.label),
                      )
                    : []),
                ].filter((action) => !action.hidden?.(selectedRows))}
                matching={isRemote || found.error ? null : found.items.length}
                menuItems={menuItems}
                onClear={() => select(selectedIds, false)}
                onInvoke={invoke}
                onSelectAll={() => select(found.items.map(getRowId), true)}
                outside={
                  outside.length
                    ? {
                        count: outside.length,
                        label: isRemote
                          ? "outside this page"
                          : "outside this search",
                        onDeselect: () => select(outside, false),
                      }
                    : undefined
                }
                rows={selectedRows}
              />
            )
          }
        >
          {toolbarActions}
        </GridToolbar>
      )}
      {selecting && renderSelectionPanel && (
        <div className="gridSelectionPanel">
          {renderSelectionPanel(selectedRows)}
        </div>
      )}
      {!showsRows && (
        <div className="gridEmpty">
          <GridEmpty
            clearSearch={clearSearch}
            empty={empty}
            itemLabel={itemLabel}
            loading={loading}
            remote={remote}
            rowCount={rows.length}
            rowsTruncated={rowsTruncated}
            search={search}
            searchError={searchProblem(found.error)}
            truncatedEmpty={truncatedEmpty}
            truncatedSearchEmpty={truncatedSearchEmpty}
          />
        </div>
      )}
      {showsRows && view === "cards" && renderCard && (
        <GridBoard model={model} renderCard={renderCard} />
      )}
      {showsRows && view === "table" && phoneCards && (
        <GridPhoneRows model={model} />
      )}
      {showsRows && view === "table" && !phoneCards && (
        <ColumnOrdering
          onMoveColumn={(id, overId) =>
            setColumnOrder(
              arrayMove(order, order.indexOf(id), order.indexOf(overId)),
            )
          }
        >
          <div
            aria-label={title}
            className="gridTable"
            onMouseOver={revealCutText}
            role="grid"
            style={
              {
                "--grid-columns": template,
                "--grid-pinned": selectable ? "44px" : "0px",
              } as CSSProperties
            }
          >
            <GridHeader
              columnOf={model.columnOf}
              controlId={controlId}
              headers={headers}
              onSeedSize={(id, size) =>
                setColumnSizing((current) =>
                  hasOwn(current, id) ? current : { ...current, [id]: size },
                )
              }
              onSelectPage={(selected) =>
                select(
                  pageRows.map((row) => row.id),
                  selected,
                )
              }
              primaryId={primaryId}
              selectState={
                !selectable
                  ? undefined
                  : pageSelected === 0
                    ? "none"
                    : pageSelected === pageRows.length
                      ? "all"
                      : "some"
              }
              title={title}
              trailing={hasMenu}
            />
            <GridTableRows model={model} />
          </div>
        </ColumnOrdering>
      )}
      {(remote
        ? pageIndex > 0 || remote.hasNextPage || total > pageSize
        : total > Math.min(pageSize, PAGE_SIZES[0])) && (
        <GridFooter
          canNext={
            remote ? remote.hasNextPage && remoteIdle : table.getCanNextPage()
          }
          canPrevious={
            remote ? pageIndex > 0 && remoteIdle : table.getCanPreviousPage()
          }
          controlId={controlId}
          defaultPageSize={defaultPageSize}
          onPageChange={(index) =>
            remote ? remote.onPageChange(index) : table.setPageIndex(index)
          }
          onPageSizeChange={setPageSize}
          pageIndex={pageIndex}
          pageSize={pageSize}
          shown={placedRows.length}
          title={title}
          total={total}
        />
      )}
      {renderExpandedRow && (
        <Sheet
          actions={
            detailRow && (
              <>
                {pageRows.length > 1 && (
                  <>
                    <IconButton
                      disabled={detailIndex === 0}
                      icon={ArrowUp}
                      label="Previous"
                      onClick={() => openDetail(pageRows[detailIndex - 1])}
                    />
                    <IconButton
                      disabled={detailIndex === pageRows.length - 1}
                      icon={ArrowDown}
                      label="Next"
                      onClick={() => openDetail(pageRows[detailIndex + 1])}
                    />
                  </>
                )}
                {hasMenu && (
                  <Menu
                    items={menuItems(ownActions, [detailRow.original])}
                    label="Actions"
                    trigger={<Button iconRight={ChevronDown}>Actions</Button>}
                  />
                )}
              </>
            )
          }
          onClose={() => openDetail(null)}
          open={detailRow !== null}
          size={detailSize}
          title={
            detailRow &&
            (detailTitle?.(detailRow.original) ??
              columnById.get(primaryId ?? "")?.cell(detailRow.original))
          }
        >
          {detailRow && renderExpandedRow(detailRow.original)}
        </Sheet>
      )}
    </div>
  );
}

const ISO_TIME = /^\d{4}-\d\d-\d\d[T ]\d/;

/**
 * What a search finds in a column: its words. The number or the time a column
 * is sorted by reads differently on screen, so a match there has no reason
 * anybody could see.
 */
function searchedValue<T>(column: ConsoleDataGridColumn<T>, row: T) {
  if (column.searchValue) return column.searchValue(row);
  const sorted = column.sortValue?.(row);
  return typeof sorted === "string" && !ISO_TIME.test(sorted)
    ? sorted
    : undefined;
}

/**
 * "12 of 104 servers" while a search hides some. Nothing when all of them are
 * there: the page has already said how many.
 */
function gridCount<T>(
  props: ConsoleDataGridProps<T>,
  matching: number,
  search: string,
): ReactNode {
  const { itemLabel = "rows", remote, rows, rowsTruncated } = props;
  const named = (count: number) =>
    `${count.toLocaleString()} ${count === 1 ? singularOf(itemLabel) : itemLabel}`;
  if (remote) {
    if (remote.loading) return "Searching…";
    if (remote.error) {
      return remote.queryError ? "Previous results" : "Search unavailable";
    }
    return named(remote.total);
  }
  if (rowsTruncated) {
    if (props.truncatedStatus !== undefined) return props.truncatedStatus;
    return search.trim()
      ? `${matching} of the newest ${rows.length} match`
      : `Newest ${rows.length} ${itemLabel}`;
  }
  return matching === rows.length
    ? null
    : `${matching.toLocaleString()} of ${named(rows.length)}`;
}

/** Why there is nothing to see, and what to do about it. */
function GridEmpty({
  clearSearch,
  empty,
  itemLabel,
  loading,
  remote,
  rowCount,
  rowsTruncated,
  search,
  searchError,
  truncatedEmpty,
  truncatedSearchEmpty,
}: {
  clearSearch: ReactNode;
  empty: ReactNode;
  itemLabel: string;
  loading: boolean;
  remote?: ConsoleDataGridRemote;
  rowCount: number;
  rowsTruncated: boolean;
  search: string;
  searchError: string | null;
  truncatedEmpty: ReactNode;
  truncatedSearchEmpty: ReactNode;
}) {
  if (remote?.loading || (loading && rowCount === 0)) {
    return <LoadingRows label={`Loading ${itemLabel}`} />;
  }
  if (searchError) {
    return (
      <Empty actions={clearSearch} title="This search is not complete">
        {searchError}
      </Empty>
    );
  }
  if (remote?.error) {
    return <Empty title="Search unavailable">{remote.error}</Empty>;
  }
  if (search.trim() && (rowCount > 0 || remote)) {
    if (rowsTruncated && truncatedSearchEmpty !== undefined) {
      return <div className="empty">{truncatedSearchEmpty}</div>;
    }
    return (
      <Empty actions={clearSearch} title={`No matching ${itemLabel}`}>
        {rowsTruncated &&
          "Only the newest records are loaded, so older ones may still match."}
      </Empty>
    );
  }
  if (rowsTruncated && truncatedEmpty !== undefined) {
    return <div className="empty">{truncatedEmpty}</div>;
  }
  if (empty === undefined || typeof empty === "string") {
    return <Empty title={empty ?? `No ${itemLabel} yet`} />;
  }
  return empty;
}
