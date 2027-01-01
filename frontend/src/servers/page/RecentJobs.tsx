import { useNavigation } from "../../console/navigation";
import { useRecentJobs } from "../../hooks/useRecentJobs";
import { baseJobType, jobTypeLabel } from "../../jobLabels";
import {
  composeJobQuery,
  serverCondition,
  withoutBackgroundSteps,
} from "../../panels/jobs/jobQuery";
import { useServerResults } from "../../panels/jobs/useServerResults";
import { Button, followInApp } from "../../ui/controls";
import { LoadingRows, Notice, Status, Time } from "../../ui/display";
import { Section } from "../../ui/page";
import type { ServerTabs } from "./serverTabs";

const SHOWN = 5;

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
  const results = useServerResults(jobs, serverId);
  return (
    <Section
      actions={
        jobs &&
        jobs.length > 0 && (
          <a
            className="srvMore"
            href={tabs.href("activity", { show: "jobs" })}
            onClick={(event) =>
              followInApp(event, () => tabs.open("activity", { show: "jobs" }))
            }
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
      {results.error && (
        <Notice
          title="Cannot read results for this server"
          tone="bad"
          action={
            <Button size="sm" onClick={results.retry}>
              Try again
            </Button>
          }
        >
          {results.error}
        </Notice>
      )}
      {!jobs ? (
        !error && <LoadingRows label="Loading jobs" rows={3} />
      ) : jobs.length === 0 ? (
        <p className="muted">Nothing has run on this server yet.</p>
      ) : (
        <div className="listRows">
          {jobs.map((job) => {
            const look = results.statusOf(job.id);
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
