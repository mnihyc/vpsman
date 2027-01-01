import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  type ReactNode,
  type SetStateAction,
} from "react";
import { keptInStep, useHistoryEntryState } from "./historyEntryState";

type Memory = Readonly<{
  /** By name. What is missing here is as its list starts: nothing is left out. */
  kept: Readonly<Record<string, unknown>>;
  /**
   * Names in `kept` from before a page was asked to show everything. Those that
   * the page uses are forgotten, the others belong to other pages of the area.
   */
  outdated: ReadonlySet<string>;
}>;

type MemoryAccess = {
  change: (slot: string, first: unknown, next: SetStateAction<unknown>) => void;
  memory: Memory;
};

const MEMORY = "list-memory";
const EMPTY: Memory = { kept: {}, outdated: new Set() };
const MemoryContext = createContext<MemoryAccess | null>(null);
/** What can narrow the page on screen, by name. */
const onScreen = new Map<string, number>();

/** Ticked rows leave nothing out. Nor does a form or the zoom of a map. */
const narrows = (slot: string) =>
  !slot.endsWith(":selected") && !slot.startsWith("stays:");

/**
 * Keeps what somebody searched for, filtered by and ticked in the lists of an
 * area, while they move between its pages, parts and details. It lies around
 * the page, with the area as its `key`: leaving that starts afresh. Back brings
 * back what belonged to a step.
 */
export function ListMemory({ children }: { children: ReactNode }) {
  const [memory, setMemory] = useHistoryEntryState<Memory>(
    MEMORY,
    (shown = EMPTY, fresh) => ({
      kept: shown.kept,
      outdated: new Set(fresh ? Object.keys(shown.kept).filter(narrows) : []),
    }),
  );
  const change = useCallback<MemoryAccess["change"]>(
    (slot, first, next) =>
      setMemory((current) => {
        const before = valueIn(current, slot, first);
        const value = typeof next === "function" ? next(before) : next;
        if (Object.is(before, value) && !current.outdated.has(slot)) {
          return current;
        }
        const kept = { ...current.kept, [slot]: value };
        if (isFirst(value, first)) delete kept[slot];
        const outdated = new Set(current.outdated);
        outdated.delete(slot);
        return { kept, outdated };
      }),
    [setMemory],
  );
  const access = useMemo(() => ({ change, memory }), [change, memory]);
  return (
    <MemoryContext.Provider value={access}>{children}</MemoryContext.Provider>
  );
}

function valueIn(
  { kept, outdated }: Memory,
  slot: string,
  first: unknown,
): unknown {
  return slot in kept && !outdated.has(slot) ? kept[slot] : first;
}

function isFirst(value: unknown, first: unknown): boolean {
  return (
    Object.is(value, first) ||
    (Array.isArray(value) &&
      Array.isArray(first) &&
      value.length + first.length === 0)
  );
}

/** Whether something is searched for or filtered by on this page. */
export function pageNarrowed(): boolean {
  const { kept } = (keptInStep(MEMORY) as Memory | undefined) ?? EMPTY;
  return [...onScreen.keys()].some((slot) => slot in kept);
}

const NONE: string[] = [];

/** Search and ticked rows of one table, to spread into it. */
export function useTableMemory(name: string) {
  const [search, onSearchChange] = useListMemory(`${name}:search`, "");
  const [selectedIds, onSelectedIdsChange] = useListMemory(
    `${name}:selected`,
    NONE,
  );
  return { onSearchChange, onSelectedIdsChange, search, selectedIds };
}

/**
 * One filter, search or selection of a list. Pages that use the same name
 * share it: what narrows the current alerts also narrows the past ones. When a
 * page is asked to show everything, ticked rows stay, and so does what has a
 * name that starts with "stays:", such as a form or the zoom of a map.
 */
export function useListMemory<T>(
  slot: string,
  first: T,
): [T, (next: SetStateAction<T>) => void] {
  const access = useContext(MemoryContext);
  if (!access) throw new Error("useListMemory needs a ListMemory");
  const { change, memory } = access;
  const set = useCallback(
    (next: SetStateAction<T>) =>
      change(slot, first, next as SetStateAction<unknown>),
    // `first` is a constant of the call site, often written in place.
    [change, slot],
  );
  const outdated = memory.outdated.has(slot);
  useLayoutEffect(() => {
    if (outdated) set(first);
  }, [outdated, set]);
  useEffect(() => {
    if (!narrows(slot)) return undefined;
    onScreen.set(slot, (onScreen.get(slot) ?? 0) + 1);
    return () => {
      const others = (onScreen.get(slot) ?? 1) - 1;
      if (others > 0) onScreen.set(slot, others);
      else onScreen.delete(slot);
    };
  }, [slot]);
  return [valueIn(memory, slot, first) as T, set];
}

/**
 * The open page of a list. It belongs to the question: to what the list is
 * searched, filtered and sorted by, or null while that is not known yet.
 * Another one starts at the first page, also one that was asked before. Only
 * Back leads to the page somebody was on.
 */
export function useListPage(
  name: string,
  question: string | null,
): [number, (page: number) => void] {
  const [held, hold] = useHistoryEntryState(
    `page:${name}`,
    (shown?: { page: number; question: string | null }, fresh?: boolean) =>
      (!fresh && shown) || { page: 0, question },
  );
  const asked = held.question === question;
  useLayoutEffect(() => {
    if (!asked && question !== null) hold({ page: 0, question });
  }, [asked, hold, question]);
  const turnTo = useCallback(
    (page: number) => hold({ page, question }),
    [hold, question],
  );
  return [asked ? held.page : 0, turnTo];
}

/**
 * The choice above a list that its address names. An opened row takes its
 * place there, so the list keeps the last one: behind the row, after a look at
 * another page, and for Back. `asked` is undefined while a row is open.
 */
export function useAskedChoice<T>(
  slot: string,
  asked: T | undefined,
  first: T,
): T {
  const [last, setLast] = useListMemory(slot, first);
  useLayoutEffect(() => {
    if (asked !== undefined) setLast(asked);
  }, [asked, setLast]);
  return asked === undefined ? last : asked;
}
