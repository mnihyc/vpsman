import { ChevronRight } from "lucide-react";
import { useState, type ReactNode } from "react";
import { exactRequest } from "../operationText";
import type { JobOperation, JsonValue } from "../types";
import { CodeBlock, Facts, type Fact } from "../ui/display";
import "../ui/pages/jobs.css";

/**
 * A closed "Technical details" whose content is only built once somebody
 * opens it: requests can carry whole files, and most people never look.
 */
export function LazyDetails({
  children,
  label = "Technical details",
  onOpen,
}: {
  children: ReactNode | (() => ReactNode);
  label?: string;
  onOpen?: () => void;
}) {
  const [seen, setSeen] = useState(false);
  return (
    <details
      className="disclosure"
      onToggle={(event) => {
        if (!event.currentTarget.open) return;
        setSeen(true);
        onOpen?.();
      }}
    >
      <summary>
        <ChevronRight aria-hidden />
        {label}
      </summary>
      <div>
        {seen && (typeof children === "function" ? children() : children)}
      </div>
    </details>
  );
}

/** Ids and hashes, then exactly what was or will be submitted. */
export function RequestDetails({
  facts = [],
  operation,
}: {
  facts?: Array<Fact | false | null>;
  operation: JobOperation | JsonValue;
}) {
  const request = exactRequest(operation);
  return (
    <div className="jobRequest">
      {facts.length > 0 && <Facts items={facts} />}
      <figure>
        <figcaption>{request.label}</figcaption>
        <CodeBlock copyLabel={request.copyLabel} wrap>
          {request.text}
        </CodeBlock>
      </figure>
    </div>
  );
}
