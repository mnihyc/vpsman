import { useCallback, useState } from "react";
import { readListView, writeListView, type ListView } from "./listView";

/** Table or cards, grouping and order, as this browser last used them. */
export function useListView(): [ListView, (patch: Partial<ListView>) => void] {
  const [view, setView] = useState(() => readListView(window.localStorage));
  const change = useCallback((patch: Partial<ListView>) => {
    setView((current) => {
      const next = { ...current, ...patch };
      writeListView(window.localStorage, next);
      return next;
    });
  }, []);
  return [view, change];
}
