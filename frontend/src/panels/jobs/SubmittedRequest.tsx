import { useState, type ReactNode } from "react";
import { LazyDetails, RequestDetails } from "../../components/RequestDetails";
import { errorText } from "../../errorText";
import type { JobOperation } from "../../types";
import { Button } from "../../ui/controls";
import { LoadingRows, Notice } from "../../ui/display";

/**
 * Exactly what was submitted, with the facts around it. Closed until somebody
 * asks for it, and only then read.
 */
export function SubmittedRequest({
  children,
  load,
}: {
  /** The facts around the request. */
  children: ReactNode;
  load: () => Promise<JobOperation | null>;
}) {
  const [request, setRequest] = useState<JobOperation | null>();
  const [error, setError] = useState<string | null>(null);

  async function read() {
    if (request !== undefined) return;
    setError(null);
    try {
      setRequest(await load());
    } catch (failure) {
      setError(errorText(failure));
    }
  }

  return (
    <LazyDetails label="Submitted request" onOpen={() => void read()}>
      {() => (
        <div className="jobRequest">
          {error ? (
            <Notice
              action={
                <Button onClick={() => void read()} size="sm">
                  Try again
                </Button>
              }
              tone="bad"
            >
              {error}
            </Notice>
          ) : request === undefined ? (
            <LoadingRows label="Loading the request" rows={2} />
          ) : request === null ? (
            <p className="muted">The control plane did not keep this request.</p>
          ) : (
            <RequestDetails operation={request} />
          )}
          {children}
        </div>
      )}
    </LazyDetails>
  );
}
