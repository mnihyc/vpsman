import { useMemo } from "react";

/** Stable membership across fleet refreshes. An empty set matches nothing.
 * Omitting the filter includes every job the operator can see. */
export function useJobTargets(ids: readonly string[] | undefined) {
  const key =
    ids === undefined ? null : JSON.stringify([...new Set(ids)].sort());
  return useMemo(
    () => ({
      key,
      ids: key === null ? undefined : (JSON.parse(key) as string[]),
    }),
    [key],
  );
}
