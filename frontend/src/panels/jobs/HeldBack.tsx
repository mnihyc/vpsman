import { RouteLink, ServerLink } from "../../console/navigation";
import { baseJobType, jobTypeLabel } from "../../jobLabels";
import type { JobHistoryRecord } from "../../types";
import { Time } from "../../ui/display";
import "../../ui/pages/jobs.css";
import type { ActiveJob } from "./jobsInTheWay";
import { StartedBy } from "./startedBy";
import { useHeldBack } from "./useHeldBack";

/**
 * Says what a queued job waits for: "frankfurt-db-02 is busy: Terminal, opened
 * by you 12 min ago. This job starts when it ends." Shows nothing while there
 * is nothing in the way. For any page that follows a job.
 */
export function HeldBack({
  clientIds,
  jobId,
  version,
}: {
  /** Connected servers where the job is still queued. */
  clientIds: readonly string[];
  jobId: string;
  /** Asks again when it changes, for example the results of the job. */
  version?: unknown;
}) {
  return (
    <HeldBackLines
      held={useHeldBack(jobId, clientIds, version)}
      waiting={clientIds.length}
    />
  );
}

/** The same for a page that has read it already. */
export function HeldBackLines({
  held,
  waiting,
}: {
  held: ReadonlyMap<string, ActiveJob[]>;
  /** All servers that wait, also those nobody asked about. */
  waiting: number;
}) {
  if (held.size === 0) return null;
  const more = waiting - held.size;
  return (
    <div className="jobHeld">
      {[...held].map(([clientId, jobs]) => (
        <p key={clientId}>
          <HeldBackLine clientId={clientId} jobs={jobs} />
        </p>
      ))}
      {more > 0 && (
        <p>
          {more} more {more === 1 ? "server is" : "servers are"} waiting too.
        </p>
      )}
    </div>
  );
}

function HeldBackLine({
  clientId,
  jobs: [first, ...others],
}: {
  clientId: string;
  jobs: readonly ActiveJob[];
}) {
  const several = others.length > 0;
  return (
    <>
      <ServerLink id={clientId} />{" "}
      {first.status === "queued" ? "has a job before this one" : "is busy"}:{" "}
      <BlockerLink clientId={clientId} job={first.job} />,{" "}
      {isTerminal(first.job) ? "opened" : "started"} by{" "}
      <StartedBy inSentence job={first.job} />{" "}
      <Time value={first.job.created_at} />
      {several &&
        `, and ${others.length} more ${others.length === 1 ? "job" : "jobs"}`}
      . This job starts when {several ? "they end" : "it ends"}.
    </>
  );
}

/** A terminal is ended in the terminal, every other job on its own page. */
function BlockerLink({
  clientId,
  job,
}: {
  clientId: string;
  job: JobHistoryRecord;
}) {
  const label = jobTypeLabel(job.command_type);
  return isTerminal(job) ? (
    <RouteLink item={clientId} subpage="terminal" view="Remote Operations">
      {label}
    </RouteLink>
  ) : (
    <RouteLink item={job.id} subpage="history" view="Jobs">
      {label}
    </RouteLink>
  );
}

function isTerminal(job: JobHistoryRecord): boolean {
  return baseJobType(job.command_type) === "terminal_open";
}
