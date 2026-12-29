import { useCallback, useEffect, useRef, useState } from "react";
import type { ServerRow } from "./serverRow";

/**
 * Longer than it takes to find a row and click it, shorter than leaving the
 * page alone. New values arrive every 15 seconds.
 */
const IN_USE_MS = 10_000;

/**
 * Sorting by live values would move rows away under the pointer. Values always
 * update in place; the order follows only when nobody is using the list, or
 * when the person changes `arrangement` (sort, filter, groups). While the first
 * values are `arriving` it always follows, so that problems come out on top.
 */
export function useSteadyOrder(
  rows: readonly ServerRow[],
  {
    arrangement,
    arriving,
    selecting,
  }: { arrangement: string; arriving: boolean; selecting: boolean },
): {
  /** The row to sort by, for a row that is shown. */
  forOrder: (row: ServerRow) => ServerRow;
  /** Put these on the element around the list. */
  listeners: {
    onFocusCapture: () => void;
    onKeyDownCapture: () => void;
    onPointerDownCapture: () => void;
    onPointerMoveCapture: () => void;
    onWheelCapture: () => void;
  };
} {
  const [ordered, setOrdered] = useState(() => byRowId(rows));
  const lastUse = useRef(-Infinity);
  const latest = useRef(rows);
  latest.current = rows;
  // The rows that complete the picture are the last to be followed at once.
  const incomplete = useRef(true);

  useEffect(() => {
    const inUse = performance.now() - lastUse.current < IN_USE_MS;
    const mayMove = !selecting && (incomplete.current || !inUse);
    incomplete.current = arriving;
    if (mayMove) setOrdered(byRowId(rows));
  }, [arriving, rows, selecting]);
  useEffect(() => {
    setOrdered(byRowId(latest.current));
  }, [arrangement]);

  const touch = useCallback(() => {
    lastUse.current = performance.now();
  }, []);
  const [listeners] = useState(() => ({
    onFocusCapture: touch,
    onKeyDownCapture: touch,
    onPointerDownCapture: touch,
    onPointerMoveCapture: touch,
    onWheelCapture: touch,
  }));
  const forOrder = useCallback(
    (row: ServerRow) => ordered.get(row.id) ?? row,
    [ordered],
  );
  return { forOrder, listeners };
}

function byRowId(rows: readonly ServerRow[]): ReadonlyMap<string, ServerRow> {
  return new Map(rows.map((row) => [row.id, row]));
}
