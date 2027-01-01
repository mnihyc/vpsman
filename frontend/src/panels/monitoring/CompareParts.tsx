import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Button } from "../../ui/controls";

/** Says what the chart shows and leads back to its own choice. */
export function PickHint({
  actions,
  charts = "The chart shows",
  children,
  count,
  onClear,
  thing,
}: {
  /** What can be done with the whole list. */
  actions?: ReactNode;
  /** How the sentence about the charts begins. */
  charts?: string;
  children: ReactNode;
  count: number;
  onClear: () => void;
  thing: string;
}) {
  return (
    <div className="monListHint">
      <p>
        {count > 0 ? (
          <>
            {count === 1
              ? `${charts} the ${thing} you ticked.`
              : `${charts} the ${count} ${thing}s you ticked.`}{" "}
            <Button onClick={onClear} variant="link">
              Show the top {thing}s
            </Button>
          </>
        ) : (
          children
        )}
      </p>
      {actions}
    </div>
  );
}

export function NoRows({
  children,
  onClear,
}: {
  children: ReactNode;
  onClear?: () => void;
}) {
  return (
    <p className="monListNone">
      {children}
      {onClear && (
        <Button onClick={onClear} variant="link">
          Clear search
        </Button>
      )}
    </p>
  );
}

/**
 * Values keep moving, but a row must not move away under the pointer. The
 * order is held while the pointer is over the list, until the question changes.
 */
export function useHeldOrder(question: string) {
  const [held, setHeld] = useState<{
    ids: readonly string[];
    question: string;
  } | null>(null);
  const place = useMemo(
    () =>
      held?.question === question
        ? new Map(held.ids.map((id, index) => [id, index]))
        : null,
    [held, question],
  );
  const inOrder = useCallback(
    <T,>(entries: readonly T[], idOf: (entry: T) => string): readonly T[] => {
      if (!place) return entries;
      // Entries that appeared meanwhile go to the end.
      const at = (entry: T) => place.get(idOf(entry)) ?? place.size;
      return [...entries].sort((left, right) => at(left) - at(right));
    },
    [place],
  );
  return {
    hold: (ids: readonly string[]) => setHeld({ ids, question }),
    inOrder,
    letGo: () => setHeld(null),
  };
}
