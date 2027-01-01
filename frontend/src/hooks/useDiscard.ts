import { useConfirm } from "../console/confirm";
import { useUnsavedGuard } from "../console/navigation";
import type { ConsoleRoute } from "../console/routes";

/**
 * Asks before something typed is thrown away. Use the result for Cancel, Esc
 * and the close button; Back and reload are covered as well.
 */
export function useDiscard({
  detail = "What you entered is lost.",
  dirty,
  stays,
  title,
  unsaved,
}: {
  detail?: string;
  dirty: boolean;
  /** Addresses that keep the form and what was entered in it. */
  stays?: (next: ConsoleRoute) => boolean;
  /** The question, such as "Discard this schedule?". */
  title: string;
  /** What a person who is about to leave the page reads. */
  unsaved: string;
}): (leave: () => void) => Promise<void> {
  const confirm = useConfirm();
  const giveUp = useUnsavedGuard(dirty, unsaved, stays);
  return async (leave) => {
    if (dirty) {
      const discard = await confirm({
        cancelLabel: "Keep editing",
        confirmLabel: "Discard",
        detail,
        run: () => undefined,
        title,
        tone: "danger",
      });
      if (!discard) return;
      giveUp();
    }
    leave();
  };
}
