import { useEffect, useRef, useState } from "react";
import { SEARCH_TYPING_DELAY_MS } from "../constants";

/**
 * A value once it has stopped changing, so that nothing is asked for with
 * every key. `key` says when two values are the same.
 */
export function useSettled<T>(value: T, key: string): T {
  const [settled, setSettled] = useState(value);
  const latest = useRef(value);
  latest.current = value;
  useEffect(() => {
    const timer = window.setTimeout(
      () => setSettled(latest.current),
      SEARCH_TYPING_DELAY_MS,
    );
    return () => window.clearTimeout(timer);
  }, [key]);
  return settled;
}
