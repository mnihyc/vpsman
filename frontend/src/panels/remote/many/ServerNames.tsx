import { ChevronDown, ChevronUp } from "lucide-react";
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { ServerLink, useServers } from "../../../console/navigation";
import { Button } from "../../../ui/controls";

const NAMES_SHOWN = 8;

/** Which servers a line is about: the first few, and the rest on request. */
export function ServerNames({ clientIds }: { clientIds: readonly string[] }) {
  const { name } = useServers();
  const [all, setAll] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const extra = useRef<HTMLSpanElement>(null);
  // The button moves past the new names. Keep keyboard travel at the
  // first one revealed, or at the returning button when folding the list.
  useLayoutEffect(() => {
    if (document.activeElement !== toggle.current) return;
    if (all) (extra.current?.querySelector("a") ?? extra.current)?.focus();
    else toggle.current?.scrollIntoView({ block: "nearest" });
  }, [all]);
  const sorted = [...clientIds].sort((left, right) =>
    name(left).localeCompare(name(right), undefined, { numeric: true }),
  );
  // Hiding a single name would take as much room as showing it.
  const collapsible = sorted.length > NAMES_SHOWN + 1;
  const names = (ids: string[]) =>
    ids.map((id, index) => (
      <Fragment key={id}>
        {index > 0 && ", "}
        <ServerLink id={id} />
      </Fragment>
    ));
  return (
    <span className="remNames">
      {names(collapsible ? sorted.slice(0, NAMES_SHOWN) : sorted)}
      {collapsible && (
        <>
          {all && (
            <span ref={extra} tabIndex={-1}>
              {", "}
              {names(sorted.slice(NAMES_SHOWN))}
            </span>
          )}{" "}
          <Button
            ref={toggle}
            aria-expanded={all}
            iconRight={all ? ChevronUp : ChevronDown}
            onClick={() => setAll(!all)}
            size="sm"
            variant="link"
          >
            {all ? "Show fewer" : `and ${sorted.length - NAMES_SHOWN} more`}
          </Button>
        </>
      )}
    </span>
  );
}
