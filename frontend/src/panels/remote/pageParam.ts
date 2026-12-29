import { useCallback, useEffect, useState } from "react";
import { pushHistoryEntry, replaceHistoryEntry } from "../../historyEntryState";

/**
 * A choice inside one page that Back, reload and a copied link should keep,
 * such as the open folder. The console drops these when another page opens.
 */
export function usePageParam(
  name: string,
): [
  string | null,
  (value: string | null, options?: { replace?: boolean }) => void,
] {
  const [value, setValue] = useState(() => readPageParam(name));
  useEffect(() => {
    const follow = () => setValue(readPageParam(name));
    window.addEventListener("popstate", follow);
    return () => window.removeEventListener("popstate", follow);
  }, [name]);
  const change = useCallback(
    (next: string | null, { replace = false }: { replace?: boolean } = {}) => {
      setValue(next);
      if (readPageParam(name) === next) return;
      const url = pageUrl({ [name]: next });
      if (replace) replaceHistoryEntry(url);
      else pushHistoryEntry(url);
    },
    [name],
  );
  return [value, change];
}

/** Several of them that change together, as one step for Back. */
export function usePageParams<Name extends string>(
  names: readonly Name[],
): [
  Record<Name, string | null>,
  (
    changes: Partial<Record<Name, string | null>>,
    options?: { replace?: boolean },
  ) => void,
] {
  const [known] = useState(names);
  const read = useCallback(
    () =>
      Object.fromEntries(
        known.map((name) => [name, readPageParam(name)]),
      ) as Record<Name, string | null>,
    [known],
  );
  const [values, setValues] = useState(read);
  useEffect(() => {
    const follow = () => setValues(read());
    window.addEventListener("popstate", follow);
    return () => window.removeEventListener("popstate", follow);
  }, [read]);
  const change = useCallback(
    (
      changes: Partial<Record<Name, string | null>>,
      { replace = false }: { replace?: boolean } = {},
    ) => {
      const before = read();
      const next = { ...before, ...changes };
      if (known.every((name) => next[name] === before[name])) return;
      const url = pageUrl(next);
      if (replace) replaceHistoryEntry(url);
      else pushHistoryEntry(url);
      setValues(next);
    },
    [known, read],
  );
  return [values, change];
}

export function readPageParam(name: string): string | null {
  return new URLSearchParams(window.location.search).get(name)?.trim() || null;
}

/** The address of this page with some parameters changed, for links. */
export function pageUrl(changes: Record<string, string | null>): string {
  const url = new URL(window.location.href);
  for (const [name, value] of Object.entries(changes)) {
    if (value === null) url.searchParams.delete(name);
    else url.searchParams.set(name, value);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}
