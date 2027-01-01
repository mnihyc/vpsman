import { useEffect, useState, type ReactNode } from "react";
import { LazyDetails, RequestDetails } from "../../components/RequestDetails";
import { errorText } from "../../errorText";
import type { JobOperation } from "../../types";
import { Button } from "../../ui/controls";
import { LoadingRows, Notice } from "../../ui/display";
import { Disclosure } from "../../ui/page";

const LABEL = "Submitted request";

type LoadRequest = () => Promise<JobOperation | null>;

/**
 * Exactly what was submitted, with the facts around it. Requests can carry
 * whole files, so it is read when somebody asks for it. One that is worth
 * reading each time, such as a script of many lines, starts open.
 */
export function SubmittedRequest({
  children,
  load,
  open = false,
}: {
  /** The facts around the request. */
  children: ReactNode;
  load: LoadRequest;
  open?: boolean;
}) {
  const content = (
    <div className="jobRequest">
      <StoredRequest load={load} />
      {children}
    </div>
  );
  return open ? (
    <Disclosure daily="job.request" label={LABEL}>
      {content}
    </Disclosure>
  ) : (
    <LazyDetails label={LABEL}>{content}</LazyDetails>
  );
}

/** The request itself. It is read as soon as this is on the page. */
export function StoredRequest({ load }: { load: LoadRequest }) {
  const [request, setRequest] = useState<JobOperation | null>();
  const [error, setError] = useState<string | null>(null);

  async function read() {
    setError(null);
    try {
      setRequest(await load());
    } catch (failure) {
      setError(errorText(failure));
    }
  }

  useEffect(() => {
    void read();
    // Once, when it is there to be read.
  }, []);

  if (error) {
    return (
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
    );
  }
  if (request === undefined) {
    return <LoadingRows label="Loading the request" rows={2} />;
  }
  return request === null ? (
    <p className="muted">The control plane did not keep this request.</p>
  ) : (
    <RequestDetails operation={request} />
  );
}
