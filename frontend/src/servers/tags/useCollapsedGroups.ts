import { useCallback, useState } from "react";

const STORAGE_KEY = "vpsman.tags.collapsed";

/** Groups of tags this browser keeps closed, by the word before the colon. */
export function useCollapsedGroups() {
  const [collapsed, setCollapsed] =
    useState<ReadonlySet<string>>(readCollapsed);
  const collapseAll = useCallback((groups: readonly string[]) => {
    const next = new Set(groups);
    setCollapsed(next);
    storeCollapsed(next);
  }, []);
  const toggle = useCallback((group: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(group)) next.add(group);
      storeCollapsed(next);
      return next;
    });
  }, []);
  return { collapseAll, collapsed, toggle };
}

function readCollapsed(): ReadonlySet<string> {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "[]",
    );
    return new Set(
      Array.isArray(stored)
        ? stored.filter((group): group is string => typeof group === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}

function storeCollapsed(groups: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...groups]));
  } catch {
    // Only a convenience: every group can still be closed again.
  }
}
