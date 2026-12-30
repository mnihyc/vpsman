import type { ReactNode } from "react";
import type { SortingState } from "@tanstack/react-table";
import type {
  SearchCompletion,
  SearchCompletionProvider,
} from "../SearchExpressionInput";

type CellValue = string | number | boolean | null | undefined;

export type ConsoleDataGridColumn<T> = {
  align?: "end" | "start";
  cell: (row: T) => ReactNode;
  enableHiding?: boolean;
  header: string;
  headerTitle?: string;
  /**
   * Steps aside while the table is narrower than this many pixels, unless the
   * person switched the column on.
   */
  hideBelow?: number;
  id: string;
  /** Narrowest width, in pixels, at which the column still reads well. */
  minSize?: number;
  /** Heads the card on a phone. Defaults to the first column. */
  mobilePrimary?: boolean;
  /** Sits beside the heading of the card on a phone. */
  mobileState?: boolean;
  /** Optional floor while the operator drags the column edge. */
  resizeMinSize?: number;
  /** What the search finds here. Without it, the text it is sorted by. */
  searchValue?: (row: T) => CellValue;
  /** Relative share of the spare width. */
  size?: number;
  sortValue?: (row: T) => CellValue;
  /**
   * Supplemental detail on hover. Return `undefined` for the default (full
   * text of a truncated cell) or `null` to never show a tooltip, which is
   * required for cells that can hold sensitive values.
   */
  tooltip?: (row: T) => string | null | undefined;
  /**
   * "fit" sizes the column to its content and never truncates; use it for
   * names, states, numbers and times. "grow" shares spare width and truncates.
   */
  width?: "fit" | "grow";
};

export type ConsoleDataGridAction<T> = {
  /** Why the action is unavailable, or a hint about what it does. */
  description?: (rows: T[]) => string;
  disabled?: (rows: T[]) => boolean;
  expandRow?: boolean;
  hidden?: (rows: T[]) => boolean;
  icon?: ReactNode;
  /** Keep this action on the selection bar even if it would move into More. */
  keepVisible?: boolean;
  label: string;
  onSelect: (rows: T[]) => void;
  separatorBefore?: boolean;
  tone?: "danger" | "normal";
};

export type ConsoleDataGridSearchState = {
  error: string | null;
  matchingCount: number;
  pageSize: number;
  query: string;
};

export type ConsoleDataGridGroup = {
  /** Short facts shown after the count. */
  detail?: ReactNode;
  id: string;
  label: ReactNode;
  /** Sorts the groups. Defaults to the id. */
  order?: number | string;
};

export type ConsoleDataGridRemoteRequest = {
  pageSize: number;
  query: string;
  sorting: SortingState;
};

/** Opt-in remote ownership; all other grids filter, sort and page locally. */
export type ConsoleDataGridRemote = {
  completionProvider: SearchCompletionProvider;
  error: string | null;
  hasNextPage: boolean;
  help: string;
  loading: boolean;
  onCompletionLookup: (lookup: SearchCompletion["lookup"]) => void;
  onPageChange: (index: number) => void;
  onRequest: (request: ConsoleDataGridRemoteRequest) => void;
  pageIndex: number;
  queryError: string | null;
  total: number;
};

export type GridCardState = {
  /** The row's "…" menu, ready to place on the card. */
  menu: ReactNode;
  selected: boolean;
  /** Undefined when rows of this grid cannot be selected. */
  toggle?: () => void;
};
