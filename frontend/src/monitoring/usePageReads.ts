import { useEffect, useMemo, useRef, useState } from "react";
import {
  NOTHING_READ,
  PageReader,
  type ReadEntry,
  type ReadRequest,
} from "./pageReader";

export type PageReads<T> = {
  /** Something shown is being read. */
  busy: boolean;
  /** Entry of one request, by the key it was given. */
  entry: (key: string) => ReadEntry<T>;
  refresh: () => void;
};

/**
 * Reads what a page shows and keeps it fresh while the page is visible. The
 * previous data stays until the new one is there, so nothing goes blank.
 */
export function usePageReads<T>({
  cacheKey,
  parallel,
  read,
  refreshMs,
  requests,
}: {
  /** Invalidate previous answers when settings outside the URL change. */
  cacheKey?: string;
  /** Requests at a time. */
  parallel: number;
  /** Must change with the session, so that no answer outlives its reader. */
  read: (path: string) => Promise<T>;
  /** Null when the data cannot change any more. */
  refreshMs: number | null;
  /** By key. Pass a new map only when a request changed. */
  requests: ReadonlyMap<string, ReadRequest>;
}): PageReads<T> {
  const [, setVersion] = useState(0);
  const reader = useMemo(
    () =>
      new PageReader(
        read,
        () => setVersion((version) => version + 1),
        parallel,
      ),
    [cacheKey, parallel, read],
  );
  useEffect(() => () => reader.close(), [reader]);

  useEffect(() => {
    reader.show([...requests.values()], refreshMs ?? Number.POSITIVE_INFINITY);
    if (refreshMs === null || requests.size === 0) return undefined;
    let missed = false;
    const refresh = () => {
      missed = document.hidden;
      if (!missed) reader.refresh();
    };
    const timer = window.setInterval(refresh, refreshMs);
    const catchUp = () => {
      if (missed) refresh();
    };
    document.addEventListener("visibilitychange", catchUp);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", catchUp);
    };
  }, [reader, refreshMs, requests]);

  const latest = useRef(requests);
  latest.current = requests;
  return {
    busy: reader.busy,
    entry: (key) => {
      const request = latest.current.get(key);
      return request ? reader.entry(request) : NOTHING_READ;
    },
    refresh: () => reader.refresh(),
  };
}
