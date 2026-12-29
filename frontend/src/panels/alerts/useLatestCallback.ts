import { useCallback, useRef } from "react";

/**
 * The same function on every render, which always runs the newest `work`.
 * Table columns that contain it stay as they are while the page refreshes.
 */
export function useLatestCallback<Args extends unknown[], Result>(
  work: (...args: Args) => Result,
): (...args: Args) => Result {
  const latest = useRef(work);
  latest.current = work;
  return useCallback((...args: Args) => latest.current(...args), []);
}
