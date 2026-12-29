import type { ReactNode } from "react";
import { Button } from "../../ui/controls";
import { SaveBar } from "../../ui/page";

/**
 * The bar below a long form. What came of the review or the save is said right
 * here, because the top of the page may be far away.
 */
export function ChangeBar({
  disabledReason,
  message,
  notice,
  onDiscard,
  onReview,
  open,
  reviewing,
}: {
  disabledReason: string | null;
  /** How much has changed, for example "2 changes". */
  message: string;
  notice: ReactNode;
  onDiscard: () => void;
  onReview: () => void;
  /** There is something to save. */
  open: boolean;
  reviewing: boolean;
}) {
  if (!open) return notice ? <div className="saveBar">{notice}</div> : null;
  return (
    <SaveBar
      message={
        <span className="cfgBarMessage">
          {notice}
          <span>
            {message}
            {/* The field may be out of sight, and a phone shows no tooltip. */}
            {disabledReason && (
              <span className="fieldError"> {disabledReason}</span>
            )}
          </span>
        </span>
      }
      open
    >
      <Button onClick={onDiscard}>Discard</Button>
      <Button
        busy={reviewing}
        disabledReason={disabledReason}
        onClick={onReview}
        variant="primary"
      >
        Review changes
      </Button>
    </SaveBar>
  );
}

/** Why the review cannot start while some of the values are wrong. */
export function wrongValues(count: number): string | null {
  if (count === 0) return null;
  return count === 1
    ? "Correct the marked setting first"
    : `Correct the ${count} marked settings first`;
}
