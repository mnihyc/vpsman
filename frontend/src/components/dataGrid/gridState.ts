import {
  useEffect,
  useLayoutEffect,
  useState,
  type RefObject,
} from "react";
import type {
  ColumnSizingState,
  SortingState,
  VisibilityState,
} from "@tanstack/react-table";
import type {
  ConsoleDataGridAction,
  ConsoleDataGridColumn,
  ConsoleDataGridGroup,
} from "./types";

export const DEFAULT_COLUMN_SIZE = 160;
export const DEFAULT_COLUMN_MIN_SIZE = 88;
export const PAGE_SIZES = [25, 50, 100, 250, 500, 1000];

/** What a person arranged. Search text is left out: it must not return later. */
export type GridPreferences = {
  phoneTable?: boolean;
  columnOrder?: string[];
  columnSizing?: ColumnSizingState;
  columnVisibility?: VisibilityState;
  pageSize?: number;
  sorting?: SortingState;
};

export function readGridPreferences(storageKey: string): GridPreferences {
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(storageKey) ?? "{}",
    );
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as GridPreferences)
      : {};
  } catch {
    return {};
  }
}

export function writeGridPreferences(
  storageKey: string,
  preferences: GridPreferences,
): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(preferences));
  } catch {
    // The arrangement is a convenience; a blocked store changes nothing else.
  }
}

/** Keeps the saved order, drops columns that are gone, appends new ones. */
export function reconcileColumnOrder(
  saved: string[],
  defaults: string[],
): string[] {
  const known = new Set(defaults);
  const kept = [...new Set(saved)].filter((id) => known.has(id));
  const keptSet = new Set(kept);
  return [...kept, ...defaults.filter((id) => !keptSet.has(id))];
}

export function hasOwn(record: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

/** A value usable inside an element id. */
export function gridControlId(value: string): string {
  return (
    value.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "grid"
  );
}

export function singularOf(label: string): string {
  const separator = label.lastIndexOf(" ");
  const prefix = label.slice(0, separator + 1);
  const noun = label.slice(separator + 1);
  if (noun.endsWith("ies")) return `${prefix}${noun.slice(0, -3)}y`;
  if (noun.endsWith("sses")) return `${prefix}${noun.slice(0, -2)}`;
  if (noun.endsWith("s") && !noun.endsWith("ss")) {
    return `${prefix}${noun.slice(0, -1)}`;
  }
  return label;
}

/**
 * The grid-template track of one column. `tight` says that the columns do not
 * fit although all that can step aside did. Then the longest texts are cut,
 * and numbers stay whole.
 */
export function columnTrack<T>(
  column: ConsoleDataGridColumn<T> | undefined,
  primary: boolean,
  userSize: number | null,
  tight = false,
): string {
  if (userSize !== null) return `${Math.round(userSize)}px`;
  const share = column?.size ?? DEFAULT_COLUMN_SIZE;
  const floor = column?.minSize ?? DEFAULT_COLUMN_MIN_SIZE;
  const whole = primary ? column?.width !== "grow" : column?.width === "fit";
  if (!whole) return `minmax(${floor}px, ${share}fr)`;
  // The row's own name is what people read first, so it gets spare room too.
  // An `auto` track does, but only once every text is whole.
  if (tight && column?.align !== "end") {
    return primary ? "minmax(0, auto)" : "minmax(0, max-content)";
  }
  return primary ? `minmax(max-content, ${share}fr)` : "max-content";
}

/**
 * What the bar offers for a single ticked row: all that its own menu has, then
 * what is left of the actions for several rows. Nothing stands there twice.
 */
export function actionsForOne<T>(
  own: readonly ConsoleDataGridAction<T>[],
  several: readonly ConsoleDataGridAction<T>[],
): readonly ConsoleDataGridAction<T>[] {
  // A page that puts both together by itself keeps its order.
  if (own.every(({ label }) => several.some((bulk) => bulk.label === label))) {
    return several;
  }
  return [
    ...own,
    ...several.filter(
      (bulk) => !own.some(({ label }) => label === (bulk.sameAs ?? bulk.label)),
    ),
  ];
}

export type GridGroup<T> = ConsoleDataGridGroup & { index: number; rows: T[] };

/** Groups in display order, each with all of its matching rows. */
export function collectGroups<T>(
  rows: T[],
  groupBy: ((row: T) => ConsoleDataGridGroup | null) | undefined,
): Map<T, GridGroup<T>> | null {
  if (!groupBy) return null;
  const byId = new Map<string, GridGroup<T>>();
  const ofRow = new Map<T, GridGroup<T>>();
  for (const row of rows) {
    const found = groupBy(row) ?? { id: "", label: "Other", order: "\uffff" };
    let group = byId.get(found.id);
    if (!group) {
      group = { ...found, index: 0, rows: [] };
      byId.set(found.id, group);
    }
    group.rows.push(row);
    ofRow.set(row, group);
  }
  [...byId.values()]
    .sort((left, right) => compareOrder(left.order ?? left.id, right.order ?? right.id))
    .forEach((group, index) => {
      group.index = index;
    });
  return ofRow;
}

function compareOrder(left: number | string, right: number | string): number {
  return typeof left === "number" && typeof right === "number"
    ? left - right
    : String(left).localeCompare(String(right), undefined, { numeric: true });
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(
    () => window.matchMedia(query).matches,
  );
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
}

/** In steps of 20 px, so that a drag does not draw a table for every pixel. */
export function widthInSteps(element: HTMLElement): number {
  return Math.round(element.clientWidth / 20) * 20;
}

export function useWidthInSteps(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(Number.POSITIVE_INFINITY);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const measure = () => setWidth(widthInSteps(element));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
