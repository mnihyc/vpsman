import { useEffect } from "react";
import { useNavigation, useServers } from "../../console/navigation";
import { useRecentJobs } from "../../hooks/useRecentJobs";
import { jobStatusLook, jobTypeLabel } from "../../jobLabels";
import { stagePosition, stagesLook } from "../../jobStages";
import { serverCount } from "../../runTargets";
import { Button } from "../../ui/controls";
import type { JobHistoryRecord } from "../../types";
import { LoadingRows, Notice, Status, Time } from "../../ui/display";
import { tookText } from "../jobs/jobColumns";
import { useServerResults } from "../jobs/useServerResults";
import { ListRow } from "../../ui/page";

const RUNS_SHOWN = 10;

/** The newest jobs of something, each one a link to its result. */
export function RecentRuns({
  empty = "It has not run yet.",
  failure = null,
  hrefOf,
  limit = RUNS_SHOWN,
  query,
  runsStarted = 0,
  showType = false,
  targetClientIds,
  clientId = null,
}: {
  empty?: string;
  /** Why no job exists although a run was due. */
  failure?: string | null;
  /** Where a result is read, when that is not on the page of its job. */
  hrefOf?: (job: JobHistoryRecord) => string;
  limit?: number;
  query: string;
  /** Goes up when a run was started here, which is then shown at once. */
  runsStarted?: number;
  showType?: boolean;
  targetClientIds?: readonly string[];
  /** A server detail shows its own result, even for jobs on many servers. */
  clientId?: string | null;
}) {
  const { jobHref, href } = useNavigation();
  const { name } = useServers();
  const { error, jobs, reload, stages } = useRecentJobs(
    query,
    limit,
    clientId ?? targetClientIds,
  );
  const server =
    clientId ?? (targetClientIds?.length === 1 ? targetClientIds[0] : null);
  const results = useServerResults(jobs, server);
  useEffect(() => {
    if (runsStarted > 0) reload();
    // `reload` is new on every render.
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
  /** One server by its name; the one the list is about goes without saying. */
  const where = (job: JobHistoryRecord) => {
    const [only] = job.preview_target_client_ids ?? [];
    if (job.target_count === 1 && only) return clientId ? null : name(only);
    const all = serverCount(job.target_count);
    return (targetClientIds || clientId) && job.target_count > 1
      ? `${all} total`
      : all;
  };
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
        const rollout = server ? undefined : stages.get(job.id);
        const look = server
          ? results.statusOf(job.id)
          : rollout
            ? stagesLook(rollout)
            : jobStatusLook(job.status);
        return (
          <ListRow
            href={
              server
                ? href("Jobs", "history", { item: job.id, tab: server })
                : // Only the page of the job can continue its stages.
                  hrefOf && !rollout
                  ? hrefOf(job)
                  : jobHref(job.id)
            }
            key={job.id}
            meta={
              <>
                {tookText(job) && `took ${tookText(job)}, `}
                <Time value={job.created_at} />
              </>
            }
            detail={[
              showType && jobTypeLabel(job.command_type),
              where(job),
              rollout && stagePosition(rollout),
            ]
              .filter(Boolean)
              .join(", ")}
            title={
              <Status pulse={look.active} tone={look.tone}>
                {look.label}
              </Status>
            }
          />
        );
      })}
    </div>
  );
}
