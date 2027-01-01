import { useCallback, useRef } from "react";

/**
 * For a control that holds a different kind of value depending on a choice:
 * the last value of each kind, so that choosing a kind again brings back what
 * was entered for it.
 */
export function useLastOf<T>(
  value: T,
  kind: string,
): (kind: string) => T | undefined {
  const last = useRef(new Map<string, T>());
  last.current.set(kind, value);
  return useCallback((wanted) => last.current.get(wanted), []);
}
