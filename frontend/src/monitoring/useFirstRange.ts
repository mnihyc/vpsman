import { useCallback, useState } from "react";
import { sameRange, type ChartRange } from "../components/charts/range";
import { DEFAULT_RANGE, firstRange } from "./historyQuery";
import { rangeQuery, useChosenRange, useQueryParams } from "./queryState";

type First = { range: ChartRange; settled: boolean; subject: string };

/**
 * A page nobody chose a time range for begins with the shortest one that holds
 * everything measured so far, so a server of today does not show an empty day.
 * `settled` is false until that range is found and loaded. Draw nothing before:
 * a chart that changes its range by itself looks like a mistake.
 */
export function useFirstRange(
  chosen: ChartRange | null,
  /** What the page is about, such as one server. */
  subject: string,
): {
  /** Call it when everything for `range` has arrived. */
  loaded: (startUnix: number | null, endUnix: number) => void;
  range: ChartRange;
  settled: boolean;
} {
  const [first, setFirst] = useState<First>(() => unsettled(subject));
  const current = first.subject === subject ? first : unsettled(subject);
  const open = chosen === null;
  const loaded = useCallback(
    (startUnix: number | null, endUnix: number) => {
      if (!open) return;
      setFirst((before) => {
        const now = before.subject === subject ? before : unsettled(subject);
        if (now.settled) return now;
        // The second answer is for the shorter range and only confirms it.
        const range = sameRange(now.range, DEFAULT_RANGE)
          ? firstRange(startUnix, endUnix)
          : now.range;
        return { range, settled: sameRange(range, now.range), subject };
      });
    },
    [open, subject],
  );
  return {
    loaded,
    range: chosen ?? current.range,
    settled: !open || current.settled,
  };
}

/** The same for a page that keeps its range in the address. */
export function usePageRange(subject: string): ReturnType<
  typeof useFirstRange
> & {
  /** Names the shown range in the address, so that Back returns to it. */
  pinRange: () => void;
  setRange: (range: ChartRange) => void;
} {
  const [chosen, choose] = useChosenRange();
  const [, changeParams] = useQueryParams();
  const first = useFirstRange(chosen, subject);
  const { range, settled } = first;
  const setRange = useCallback(
    (next: ChartRange) => choose(next, range),
    [choose, range],
  );
  const pinRange = useCallback(() => {
    // One that is not found yet stays open.
    if (settled) changeParams(rangeQuery(range), { replace: true });
  }, [changeParams, range, settled]);
  return { ...first, pinRange, setRange };
}

function unsettled(subject: string): First {
  return { range: DEFAULT_RANGE, settled: false, subject };
}

/** When the first value of some lines was measured. Null when there is none. */
export function firstValueAt(
  times: readonly number[],
  lines: ReadonlyArray<{ values: ReadonlyArray<number | null | undefined> }>,
): number | null {
  const index = times.findIndex((_, at) =>
    lines.some((line) => (line.values[at] ?? null) !== null),
  );
  return index < 0 ? null : times[index];
}
