import { useEffect, useState } from "react";

/**
 * Servers chosen on one page for the page that opens next. Used once and never
 * stored, so an old choice cannot turn up later or replace somebody's draft.
 */
let handed: { expression: string; pageId: string } | null = null;

/** Call it right before opening the page. `pageId` is its id in routes.ts. */
export function handServersTo(pageId: string, expression: string): void {
  handed = { expression, pageId };
}

/**
 * The servers another page chose for this one, as a selector expression, or
 * null. Use it as the first value of the page's own choice.
 */
export function useHandedServers(pageId: string): string | null {
  const [expression] = useState(() =>
    handed?.pageId === pageId ? handed.expression : null,
  );
  // Only once the page is really there: a render can be thrown away.
  useEffect(() => {
    if (handed?.pageId === pageId) handed = null;
  }, [pageId]);
  return expression;
}
