import { useCallback, useEffect, useRef, useState } from "react";
import { useConsole } from "../console/ConsoleContext";
import { errorText } from "../errorText";
import type { PrivilegeMaterial } from "../privilege";
import { toast } from "../ui/display";
import {
  useReviewGenerationGuard,
  waitForReviewRender,
} from "./useReviewGenerationGuard";

export type SaveReview<S> = {
  /** Closes the review, and ignores one that is still being prepared. */
  cancel: () => void;
  /** Signs the frozen copy and sends it. The review stays until the answer. */
  confirm: () => void;
  /** Why no review could be prepared. */
  error: string | null;
  /** Asks for the unlock if needed, freezes the values and opens the review. */
  prepare: () => void;
  /** Why the reviewed save did not work. It can be repeated as it is. */
  problem: string | null;
  snapshot: S | null;
  step: "idle" | "preparing" | "saving";
};

/**
 * The path from a form to a signed save. What is shown is what is sent, a
 * change to the form closes the review (call `cancel`), and answers to an
 * older review are ignored. It is signed when it is sent, because a signature
 * is only valid for a few minutes.
 */
export function useSaveReview<S>({
  freeze,
  onSaved,
  save,
  savedText,
  unlockReason,
}: {
  freeze: () => Promise<S>;
  onSaved: (snapshot: S) => void;
  save: (snapshot: S, privilegeMaterial: PrivilegeMaterial) => Promise<unknown>;
  /** Shown once it is saved, e.g. "Schedule created". */
  savedText: (snapshot: S) => string;
  /** Completes "Needed ...", e.g. "to save this schedule". */
  unlockReason: string;
}): SaveReview<S> {
  const { ensure } = useConsole().privilege;
  const {
    captureReviewGeneration,
    invalidateReviewGeneration,
    isReviewGenerationCurrent,
  } = useReviewGenerationGuard();
  const [state, setState] = useState<{
    error: string | null;
    problem: string | null;
    snapshot: S | null;
    step: SaveReview<S>["step"];
  }>({ error: null, problem: null, snapshot: null, step: "idle" });
  const saving = useRef(false);
  const handlers = useRef({ freeze, onSaved, save, savedText });
  handlers.current = { freeze, onSaved, save, savedText };

  const cancel = useCallback(() => {
    // A request that is on its way cannot be taken back by closing.
    if (saving.current) return;
    invalidateReviewGeneration();
    setState({ error: null, problem: null, snapshot: null, step: "idle" });
  }, [invalidateReviewGeneration]);

  const prepare = useCallback(async () => {
    if (saving.current) return;
    const generation = captureReviewGeneration();
    setState({ error: null, problem: null, snapshot: null, step: "preparing" });
    try {
      const material = await ensure(unlockReason);
      if (!isReviewGenerationCurrent(generation)) return;
      if (!material) {
        setState({ error: null, problem: null, snapshot: null, step: "idle" });
        return;
      }
      await waitForReviewRender();
      const snapshot = await handlers.current.freeze();
      if (!isReviewGenerationCurrent(generation)) return;
      setState({ error: null, problem: null, snapshot, step: "idle" });
    } catch (error) {
      if (!isReviewGenerationCurrent(generation)) return;
      setState({
        error: errorText(error),
        problem: null,
        snapshot: null,
        step: "idle",
      });
    }
  }, [captureReviewGeneration, ensure, isReviewGenerationCurrent, unlockReason]);

  const { snapshot } = state;
  const confirm = useCallback(async () => {
    if (!snapshot || saving.current) return;
    saving.current = true;
    const generation = captureReviewGeneration();
    setState({ error: null, problem: null, snapshot, step: "saving" });
    try {
      const material = await ensure(unlockReason);
      if (material) await handlers.current.save(snapshot, material);
      saving.current = false;
      if (material) {
        toast({ title: handlers.current.savedText(snapshot), tone: "ok" });
      }
      if (!isReviewGenerationCurrent(generation)) return;
      setState({
        error: null,
        problem: null,
        snapshot: material ? null : snapshot,
        step: "idle",
      });
      if (material) handlers.current.onSaved(snapshot);
    } catch (error) {
      saving.current = false;
      if (!isReviewGenerationCurrent(generation)) {
        // The page was left while it was being saved.
        toast({
          detail: errorText(error),
          title: "Your last change was not saved",
          tone: "bad",
        });
        return;
      }
      setState({
        error: null,
        problem: errorText(error),
        snapshot,
        step: "idle",
      });
    }
  }, [
    captureReviewGeneration,
    ensure,
    isReviewGenerationCurrent,
    snapshot,
    unlockReason,
  ]);

  useEffect(
    () => () => {
      saving.current = false;
      invalidateReviewGeneration();
    },
    [invalidateReviewGeneration],
  );

  return {
    cancel,
    confirm: () => void confirm(),
    prepare: () => void prepare(),
    ...state,
  };
}
