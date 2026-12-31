import { useSyncExternalStore } from "react";

/** What Home shows, in which order and how often; kept in this browser. */

export const HOME_BLOCKS = [
  { id: "board", label: "Fleet board" },
  { id: "attention", label: "Needs attention" },
  { id: "jobs", label: "Jobs" },
  { id: "busiest", label: "Busiest servers" },
  { id: "traffic", label: "Traffic near its limit" },
  { id: "renewals", label: "Renewals" },
  { id: "schedules", label: "Next scheduled runs" },
] as const;

export type HomeBlockId = (typeof HOME_BLOCKS)[number]["id"];
export type BoardGroup = "country" | "none" | "provider" | "state";
export type BoardColor = "cpu" | "disk" | "memory" | "state" | "traffic";

/** Seconds between two reads of the server metrics. */
export const HOME_REFRESH_SECS = [5, 15, 30, 60] as const;

export type HomeLayout = {
  boardColor: BoardColor;
  boardGroup: BoardGroup;
  hidden: HomeBlockId[];
  order: HomeBlockId[];
  refreshSecs: (typeof HOME_REFRESH_SECS)[number];
};

const STORAGE_KEY = "vpsman.home";
const DEFAULT_LAYOUT: HomeLayout = {
  boardColor: "state",
  boardGroup: "country",
  hidden: [],
  order: HOME_BLOCKS.map((block) => block.id),
  refreshSecs: 15,
};

const listeners = new Set<() => void>();
let current: HomeLayout | null = null;

export function useHomeLayout(): HomeLayout {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => (current ??= read()),
  );
}

export function changeHomeLayout(patch: Partial<HomeLayout>): void {
  save({ ...(current ??= read()), ...patch });
}

export function resetHomeLayout(): void {
  save(DEFAULT_LAYOUT);
}

export function isDefaultHomeLayout(layout: HomeLayout): boolean {
  return (
    layout.hidden.length === 0 &&
    layout.refreshSecs === DEFAULT_LAYOUT.refreshSecs &&
    layout.order.every((id, index) => id === DEFAULT_LAYOUT.order[index])
  );
}

function save(next: HomeLayout): void {
  current = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // The layout then lasts until the page is reloaded.
  }
  listeners.forEach((listener) => listener());
}

function read(): HomeLayout {
  try {
    const stored = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "{}",
    ) as Partial<HomeLayout>;
    const known = new Set<string>(DEFAULT_LAYOUT.order);
    const kept = (stored.order ?? []).filter((id) => known.has(id));
    return {
      boardColor: oneOf(
        ["state", "cpu", "memory", "disk", "traffic"],
        stored.boardColor,
        DEFAULT_LAYOUT.boardColor,
      ),
      boardGroup: oneOf(
        ["country", "provider", "state", "none"],
        stored.boardGroup,
        DEFAULT_LAYOUT.boardGroup,
      ),
      hidden: (stored.hidden ?? []).filter((id) => known.has(id)),
      order: [
        ...new Set([...kept, ...DEFAULT_LAYOUT.order]),
      ],
      refreshSecs: oneOf(
        HOME_REFRESH_SECS,
        stored.refreshSecs,
        DEFAULT_LAYOUT.refreshSecs,
      ),
    };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

function oneOf<T extends number | string>(
  options: readonly T[],
  value: unknown,
  fallback: T,
): T {
  return options.find((option) => option === value) ?? fallback;
}
