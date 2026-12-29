import { useRef } from "react";

const NONE: readonly string[] = [];

/**
 * The first entries of a live ranking, held until the question changes or one
 * of them disappears. Without this, two neighbors trading places would swap
 * their lines in the chart every few seconds and load a history each time.
 */
export function useSteadyTop(
  ids: readonly string[],
  count: number,
  question: string,
): readonly string[] {
  const kept = useRef({ ids: NONE, question: "" });
  const asked = `${question}|${count}`;
  const available = new Set(ids);
  if (
    kept.current.question !== asked ||
    kept.current.ids.length < Math.min(count, ids.length) ||
    kept.current.ids.some((id) => !available.has(id))
  ) {
    kept.current = { ids: ids.slice(0, count), question: asked };
  }
  return kept.current.ids;
}
