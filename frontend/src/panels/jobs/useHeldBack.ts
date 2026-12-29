import { useEffect, useRef, useState } from "react";
import { apiPost } from "../../api";
import { useConsole } from "../../console/ConsoleContext";
import type { JobSearchPage } from "../../jobHistorySearch";
import {
  activeOnServer,
  jobsInTheWay,
  type ActiveJob,
} from "./jobsInTheWay";

/** Servers looked at; the job's page lists the rest. */
const SERVERS_ASKED = 3;
/** Jobs that are not finished on one server. More would be a different problem. */
const ACTIVE_AT_MOST = 50;

const NOTHING: ReadonlyMap<string, ActiveJob[]> = new Map();

/**
 * What a job waits for on these servers, by server. Pass the connected servers
 * where it is still queued. It asks again when `version` changes, for which the
 * results of the job are a good choice, and never by itself.
 */
export function useHeldBack(
  jobId: string,
  clientIds: readonly string[],
  version: unknown,
): ReadonlyMap<string, ActiveJob[]> {
  const { dashboard } = useConsole();
  const calls = useRef(dashboard);
  calls.current = dashboard;
  const [held, setHeld] = useState(NOTHING);
  const asked = clientIds.slice(0, SERVERS_ASKED).join("\n");
  useEffect(() => {
    if (!asked) {
      setHeld(NOTHING);
      return undefined;
    }
    let current = true;
    void waitsFor(calls.current, jobId, asked.split("\n"))
      .then((found) => {
        if (current) setHeld(found);
      })
      .catch(() => {
        // Without an answer the job is simply waiting.
      });
    return () => {
      current = false;
    };
  }, [asked, jobId, version]);
  return held;
}

type Dashboard = ReturnType<typeof useConsole>["dashboard"];

async function waitsFor(
  dashboard: Dashboard,
  jobId: string,
  clientIds: readonly string[],
): Promise<ReadonlyMap<string, ActiveJob[]>> {
  const job =
    dashboard.jobs.find(({ id }) => id === jobId) ??
    (await dashboard.loadJob(jobId));
  const found = await Promise.all(
    clientIds.map(async (clientId): Promise<[string, ActiveJob[]]> => [
      clientId,
      jobsInTheWay(job, await activeJobs(dashboard, clientId)),
    ]),
  );
  return new Map(found.filter(([, jobs]) => jobs.length > 0));
}

async function activeJobs(
  { apiToken, loadExactJobTargetStatuses }: Dashboard,
  clientId: string,
): Promise<ActiveJob[]> {
  const { rows } = await apiPost<JobSearchPage>(
    "/api/v1/jobs/search",
    apiToken,
    {
      cursor: null,
      limit: ACTIVE_AT_MOST,
      q: activeOnServer(clientId),
      sort: [{ desc: false, id: "created_at" }],
    },
  );
  if (rows.length === 0) return [];
  const targets = await loadExactJobTargetStatuses(
    rows.map((job) => ({ client_id: clientId, job_id: job.id })),
  );
  return rows.flatMap((job) => {
    const target = targets.find(({ job_id }) => job_id === job.id);
    return target ? [{ job, status: target.status }] : [];
  });
}
