import { Button } from "../../ui/controls";
import { Notice } from "../../ui/display";
import { intoView } from "./formHelpers";

export type Failure = {
  /** What helps now; null when there is nothing to press. */
  action: { label: string; onClick: () => void } | null;
  text: string;
  title: string;
};

/** Why something was not done and what to do about it, scrolled into view. */
export function ActionFailure({
  failure,
  onDismiss,
}: {
  failure: Failure;
  onDismiss: () => void;
}) {
  return (
    <div ref={intoView}>
      <Notice
        action={
          failure.action && (
            <Button onClick={failure.action.onClick} size="sm">
              {failure.action.label}
            </Button>
          )
        }
        onDismiss={onDismiss}
        title={failure.title}
        tone="bad"
      >
        {failure.text}
      </Notice>
    </div>
  );
}
