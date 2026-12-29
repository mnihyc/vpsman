import { useCallback, useMemo, useSyncExternalStore } from "react";
import { RANGE_OPTIONS, type ChartRange } from "../components/charts/range";
import { pushHistoryEntry, replaceHistoryEntry } from "../historyEntryState";
import { DEFAULT_RANGE } from "./historyQuery";

/**
 * What a monitoring page shows is part of its address, so it can be linked,
 * reloaded and undone with Back. The router drops these parameters when
 * another page opens.
 */
export type QueryPatch = Record<string, string | null>;

const listeners = new Set<() => void>();

export function patchQuery(search: string, patch: QueryPatch): string {
  const params = new URLSearchParams(search);
  for (const [name, value] of Object.entries(patch)) {
    if (value === null || value === "") params.delete(name);
    else params.set(name, value);
  }
  const next = params.toString();
  return next ? `?${next}` : "";
}

export function useQueryParams(): [
  URLSearchParams,
  (patch: QueryPatch, options?: { replace?: boolean }) => void,
] {
  const search = useSyncExternalStore(subscribe, () => window.location.search);
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const change = useCallback(
    (patch: QueryPatch, options: { replace?: boolean } = {}) => {
      const next = patchQuery(window.location.search, patch);
      if (next === window.location.search) return;
      const url = `${window.location.pathname}${next}${window.location.hash}`;
      if (options.replace) replaceHistoryEntry(url);
      else pushHistoryEntry(url);
      listeners.forEach((notify) => notify());
    },
    [],
  );
  return [params, change];
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
  };
}

/* Time range -------------------------------------------------------------------- */

const RANGE_STORAGE_KEY = "vpsman.chartRange";

/** Reads the range of a link. Null when it names none or an impossible one. */
export function rangeFromQuery(params: URLSearchParams): ChartRange | null {
  const startUnix = unixSeconds(params.get("start_at"));
  const endUnix = unixSeconds(params.get("end_at"));
  if (startUnix !== null) {
    const end = endUnix ?? Math.floor(Date.now() / 1000);
    return startUnix < end
      ? { endUnix: end, startUnix, window: "custom" }
      : null;
  }
  return presetRange(params.get("window"));
}

export function rangeQuery(range: ChartRange): QueryPatch {
  return range.window === "custom"
    ? {
        end_at: isoTime(range.endUnix),
        start_at: isoTime(range.startUnix),
        window: null,
      }
    : { end_at: null, start_at: null, window: range.window };
}

/**
 * The range somebody chose for the current page, or null. The last one chosen
 * anywhere is used again, because people look at the same evening on one
 * server after the other. The setter also takes the range shown until then.
 */
export function useChosenRange(): [
  ChartRange | null,
  (range: ChartRange, shown?: ChartRange) => void,
] {
  const [params, change] = useQueryParams();
  const fromLink = useMemo(() => rangeFromQuery(params), [params]);
  const remembered = useMemo(rememberedRange, [params]);
  const chosen = fromLink ?? remembered;
  const setRange = useCallback(
    (range: ChartRange, shown: ChartRange = chosen ?? DEFAULT_RANGE) => {
      if (range.window !== "custom") rememberRange(range.window);
      // The entry left behind names its range, so that Back returns to it.
      change(rangeQuery(shown), { replace: true });
      change(rangeQuery(range));
    },
    [change, chosen],
  );
  return [chosen, setRange];
}

/** The range of the current page: a day until somebody chooses another one. */
export function useChartRange(): [ChartRange, (range: ChartRange) => void] {
  const [chosen, setRange] = useChosenRange();
  return [chosen ?? DEFAULT_RANGE, setRange];
}

function rememberedRange(): ChartRange | null {
  try {
    return presetRange(window.localStorage.getItem(RANGE_STORAGE_KEY));
  } catch {
    return null;
  }
}

function rememberRange(name: string): void {
  try {
    window.localStorage.setItem(RANGE_STORAGE_KEY, name);
  } catch {
    // Remembering is a convenience; the range itself is in the address.
  }
}

function presetRange(name: string | null): ChartRange | null {
  const option = RANGE_OPTIONS.find((candidate) => candidate.value === name);
  return option ? { window: option.value } : null;
}

function unixSeconds(iso: string | null): number | null {
  const millis = Date.parse(iso?.trim() ?? "");
  return Number.isFinite(millis) ? Math.floor(millis / 1000) : null;
}

function isoTime(unix: number): string {
  return new Date(unix * 1000).toISOString().replace(".000Z", "Z");
}
