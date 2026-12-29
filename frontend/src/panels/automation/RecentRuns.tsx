import { useEffect } from "react";
import { useNavigation } from "../../console/navigation";
import { useRecentJobs } from "../../hooks/useRecentJobs";
import { jobStatusLook, jobTypeLabel } from "../../jobLabels";
import { serverCount } from "../../runTargets";
import { Button } from "../../ui/controls";
import { LoadingRows, Notice, Status, Time } from "../../ui/display";
import { useServerResults } from "../jobs/useServerResults";
import { ListRow } from "../../ui/page";

const RUNS_SHOWN = 10;

/** The newest jobs of something, each one a link to its result. */
export function RecentRuns({
  empty = "It has not run yet.",
  failure = null,
  query,
  runsStarted = 0,
  showType = false,
  targetClientIds,
  clientId = null,
}: {
  empty?: string;
  /** Why no job exists although a run was due. */
  failure?: string | null;
  query: string;
  /** Goes up when a run was started here, which is then shown at once. */
  runsStarted?: number;
  showType?: boolean;
  targetClientIds?: readonly string[];
  /** A server detail shows its own result, even for jobs on many servers. */
  clientId?: string | null;
}) {
  const { jobHref, href } = useNavigation();
  const { error, jobs, reload } = useRecentJobs(
    query,
    RUNS_SHOWN,
    clientId ?? targetClientIds,
  );
  const server =
    clientId ?? (targetClientIds?.length === 1 ? targetClientIds[0] : null);
  const results = useServerResults(jobs, server);
  useEffect(() => {
    if (runsStarted > 0) reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `reload` is new on every render
  }, [runsStarted]);
  const problem = error && (
    <Notice
      action={
        <Button onClick={reload} size="sm">
          Try again
        </Button>
      }
      title={
        jobs
          ? "Could not refresh the recent runs"
          : "Cannot load the recent runs"
      }
      tone="bad"
    >
      {error}
    </Notice>
  );
  if (!jobs)
    return problem || <LoadingRows label="Loading recent runs" rows={3} />;
  if (jobs.length === 0) {
    return (
      problem || <p className="muted">{failure ? `${failure}.` : empty}</p>
    );
  }
  return (
    <div className="listRows">
      {problem}
      {results.error && (
        <Notice
          tone="bad"
          title="Cannot read results for this server"
          action={
            <Button onClick={results.retry} size="sm">
              Try again
            </Button>
          }
        >
          {results.error}
        </Notice>
      )}
      {jobs.map((job) => {
        const look = server
          ? results.statusOf(job.id)
          : jobStatusLook(job.status);
        return (
          <ListRow
            href={
              server
                ? href("Jobs", "history", { item: job.id, tab: server })
                : jobHref(job.id)
            }
            key={job.id}
            meta={<Time value={job.created_at} />}
            title={
              <Status pulse={look.active} tone={look.tone}>
                {look.label}
              </Status>
            }
            trailing={
              <span className="muted">
                {showType && `${jobTypeLabel(job.command_type)}, `}
                {serverCount(job.target_count)}
                {(targetClientIds || clientId) &&
                  job.target_count > 1 &&
                  " total"}
              </span>
            }
          />
        );
      })}
    </div>
  );
}
