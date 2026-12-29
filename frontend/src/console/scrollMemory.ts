import { useEffect, useRef, type RefObject } from "react";
import { ensureHistoryEntryId } from "../historyEntryState";

type Position = { list: number; page: number };

/** Scroll positions by history entry, so Back returns to the same place. */
const positions = new Map<string, Position>();
/** A list that is there gets this long to reach the place it was left at. */
const SETTLE_MS = 1_500;
/** One that has not loaded by then stays at the top: the reader has moved on. */
const WAIT_MS = 15_000;

/**
 * A new page starts at the top; Back and Forward return to where the page was
 * left, including the scroll position inside its table.
 */
export function useScrollMemory(
  mainRef: RefObject<HTMLElement | null>,
  routeKey: string,
): void {
  const entryRef = useRef<string | null>(null);

  useEffect(() => {
    const main = mainRef.current;
    if (!main) return undefined;
    const entry = ensureHistoryEntryId();
    entryRef.current = entry;
    const wanted = positions.get(entry) ?? { list: 0, page: 0 };
    const list = () =>
      main.querySelector<HTMLElement>(".gridTable, .gridBoard");
    main.scrollTop = wanted.page;

    // The control that led here may be gone; keep the keyboard on the page.
    if (document.activeElement === document.body) {
      main.focus({ preventScroll: true });
    }

    let frame = 0;
    let shownAt = 0;
    const openedAt = performance.now();
    const canScroll = (element: HTMLElement | null) =>
      Boolean(element && element.scrollHeight > element.clientHeight);
    const restore = () => {
      const table = list();
      const now = performance.now();
      if (!shownAt && canScroll(wanted.list > 0 ? table : main)) shownAt = now;
      if (table && wanted.list > 0) table.scrollTop = wanted.list;
      if (wanted.page > 0) main.scrollTop = wanted.page;
      const settled =
        Math.abs(main.scrollTop - wanted.page) < 2 &&
        (wanted.list === 0 ||
          Math.abs((table?.scrollTop ?? 0) - wanted.list) < 2);
      const inTime = shownAt
        ? now - shownAt < SETTLE_MS
        : now - openedAt < WAIT_MS;
      if (!settled && inTime) frame = window.requestAnimationFrame(restore);
    };
    if (wanted.page > 0 || wanted.list > 0) restore();

    const stopRestoring = () => window.cancelAnimationFrame(frame);
    const remember = () => {
      if (entryRef.current !== entry) return;
      positions.set(entry, {
        list: list()?.scrollTop ?? 0,
        page: main.scrollTop,
      });
    };
    main.addEventListener("scroll", remember, { capture: true, passive: true });
    main.addEventListener("wheel", stopRestoring, { passive: true });
    main.addEventListener("pointerdown", stopRestoring);
    main.addEventListener("keydown", stopRestoring);
    return () => {
      stopRestoring();
      main.removeEventListener("scroll", remember, { capture: true });
      main.removeEventListener("wheel", stopRestoring);
      main.removeEventListener("pointerdown", stopRestoring);
      main.removeEventListener("keydown", stopRestoring);
    };
  }, [mainRef, routeKey]);
}
