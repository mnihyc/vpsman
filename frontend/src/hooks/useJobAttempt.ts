import { useCallback, useMemo, useRef } from "react";
import { sameJobOrNew, type FrozenJob } from "../frozenJob";

/**
 * Gives a repeated request the id of the attempt before it. When only the
 * answer was lost, the control plane then answers with the job it has started
 * instead of starting a second one.
 */
export function useJobAttempt(): {
  /** The request was accepted: the same one is a new job from now on. */
  answered: () => void;
  /** The job to send for this request. */
  of: (next: FrozenJob) => FrozenJob;
} {
  const last = useRef<FrozenJob | null>(null);
  const answered = useCallback(() => {
    last.current = null;
  }, []);
  const of = useCallback((next: FrozenJob) => {
    last.current = sameJobOrNew(last.current, next);
    return last.current;
  }, []);
  return useMemo(() => ({ answered, of }), [answered, of]);
}
