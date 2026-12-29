import { useNavigation } from "../../console/navigation";
import { useRecentJobs } from "../../hooks/useRecentJobs";
import {
  baseJobType,
  jobStatusLook,
  jobTypeLabel,
  targetStatusLook,
} from "../../jobLabels";
import {
  composeJobQuery,
  serverCondition,
  withoutBackgroundSteps,
} from "../../panels/jobs/jobQuery";
import { useServerResults } from "../../panels/jobs/useServerResults";
import type { JobHistoryRecord } from "../../types";
import { Button, followInApp } from "../../ui/controls";
import { LoadingRows, Notice, Status, Time } from "../../ui/display";
import { Section } from "../../ui/page";
import type { ServerTabs } from "./serverTabs";

const SHOWN = 5;
const NO_JOBS: readonly JobHistoryRecord[] = [];

/** The newest jobs on this server, each with its result here. */
export function RecentJobs({
  serverId,
  tabs,
}: {
  serverId: string;
  tabs: ServerTabs;
}) {
  const { go, href } = useNavigation();
  const { error, jobs, reload } = useRecentJobs(
    composeJobQuery("", [serverCondition(serverId), withoutBackgroundSteps()]),
    SHOWN,
    serverId,
  );
  const results = useServerResults(jobs ?? NO_JOBS, serverId);
  return (
    <Section
      actions={
        jobs &&
        jobs.length > 0 && (
          <a
            className="srvMore"
            href={tabs.href("activity")}
            onClick={(event) => followInApp(event, () => tabs.open("activity"))}
          >
            All jobs
          </a>
        )
      }
      title="Recent jobs"
    >
      {error && (
        <Notice
          action={
            <Button onClick={reload} size="sm">
              Try again
            </Button>
          }
          title={
            jobs
              ? "The jobs could not be refreshed"
              : "The jobs could not be loaded"
          }
          tone="bad"
        >
          {error}
        </Notice>
      )}
      {!jobs ? (
        !error && <LoadingRows label="Loading jobs" rows={3} />
      ) : jobs.length === 0 ? (
        <p className="muted">Nothing has run on this server yet.</p>
      ) : (
        <div className="listRows">
          {jobs.map((job) => {
            const result = results.get(job.id);
            const look = result
              ? targetStatusLook(result.status)
              : jobStatusLook(job.status);
            const address = { item: job.id, tab: serverId };
            return (
              <a
                className="listRow srvJobRow"
                href={href("Jobs", "history", address)}
                key={job.id}
                onClick={(event) =>
                  followInApp(event, () => go("Jobs", "history", address))
                }
              >
                <strong>{jobTypeLabel(baseJobType(job.command_type))}</strong>
                <Status pulse={look.active} tone={look.tone}>
                  {look.label}
                </Status>
                <span className="listRowMeta">
                  <Time value={job.created_at} />
                </span>
              </a>
            );
          })}
        </div>
      )}
    </Section>
  );
}
