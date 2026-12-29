import { useEffect, useState } from "react";
import { JobLink } from "../../console/navigation";
import { HeldBack } from "../jobs/HeldBack";
import { ToolNotice } from "./ToolNotices";
import { useWaitingJobs, type WaitingJob } from "./waitingJobs";

/** What is in the way may change without the waiting job changing. */
const LOOK_AGAIN_MS = 10_000;

/** Says what this server does first, while a tool waits for its answer. */
export function WaitingNote({ clientId }: { clientId: string }) {
  const job = [...useWaitingJobs().values()].find(({ clientIds }) =>
    clientIds.includes(clientId),
  );
  return job ? (
    <WaitingReason job={{ ...job, clientIds: [clientId] }} key={job.jobId} />
  ) : null;
}

/** The same for one job, on all servers that have not started it. */
export function WaitingReason({ job }: { job: WaitingJob }) {
  const [looks, setLooks] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(
      () => setLooks((count) => count + 1),
      LOOK_AGAIN_MS,
    );
    return () => window.clearInterval(timer);
  }, []);
  return (
    <ToolNotice
      action={
        <span className="remLinkAlone">
          <JobLink id={job.jobId}>Show the job</JobLink>
        </span>
      }
      title={
        job.clientIds.length === 1
          ? "The server has not started this yet"
          : `${job.clientIds.length} servers have not started this yet`
      }
      tone="info"
    >
      <HeldBack clientIds={job.clientIds} jobId={job.jobId} version={looks} />
    </ToolNotice>
  );
}
