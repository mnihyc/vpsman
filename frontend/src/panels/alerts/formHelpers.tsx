import { Button } from "../../ui/controls";
import { Notice } from "../../ui/display";

/** Saving has no lock, so the last one wins. This says so in time. */
export function ChangedMeanwhile({
  noun,
  onLoad,
}: {
  noun: string;
  onLoad: () => void;
}) {
  return (
    <Notice
      action={
        <Button onClick={onLoad} size="sm">
          Load their version
        </Button>
      }
      title={`Someone changed this ${noun} while you were editing`}
      tone="warn"
    >
      Saving yours replaces their changes.
    </Notice>
  );
}

/** The same function every time, so that it only runs when the message appears. */
export function intoView(node: HTMLElement | null) {
  node?.scrollIntoView({ block: "nearest" });
}

/** A refused save, scrolled into view because forms can be long. */
export function SaveProblem({ text, title }: { text: string; title: string }) {
  return (
    <div ref={intoView}>
      <Notice title={title} tone="bad">
        {text}
      </Notice>
    </div>
  );
}
