import { useCallback, useEffect, useRef, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { errorText } from "../../errorText";
import { useRecentJobs } from "../../hooks/useRecentJobs";
import { DEFAULT_MAX_JOB_TIMEOUT_SECS } from "../../jobMaxTimeout";
import { composeJobQuery, serverCondition } from "../../panels/jobs/jobQuery";
import {
  runServerJob,
  ServerJobAbandoned,
  ServerJobError,
} from "../../panels/remote/serverJob";
import { readInterfaces, type InterfaceReading } from "./interfaces";

export type ReadingProblem = { jobId: string | null; text: string };

/**
 * State, addresses and MAC of the interfaces. The server only tells them when
 * it is asked, so the answer of the newest job is shown until somebody asks
 * again.
 */
export function useInterfaceReading(clientId: string): {
  asking: boolean;
  /** Asks the server. Unlocks first when needed. */
  ask: () => Promise<void>;
  problem: ReadingProblem | null;
  reading: InterfaceReading | null;
} {
  const { dashboard, privilege, permissions } = useConsole();
  const { name } = useServers();
  const [reading, setReading] = useState<InterfaceReading | null>(null);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<ReadingProblem | null>(null);
  const latest = useRef({ dashboard, privilege });
  latest.current = { dashboard, privilege };
  const left = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    left.current = controller;
    return () => controller.abort();
  }, []);

  // An answer may be incomplete, which the agent reports as a failed job.
  const { jobs } = useRecentJobs(
    permissions.readJobDetails
      ? composeJobQuery("", [
          "type = network_interfaces",
          "status in [completed, failed, partial_success]",
          serverCondition(clientId),
        ])
      : null,
    1,
    clientId,
  );
  const newest = jobs?.[0]?.id ?? null;
  /** The job whose answer was asked for last; earlier ones come too late. */
  const wanted = useRef<string | null>(null);
  const show = useCallback(
    async (jobId: string): Promise<InterfaceReading | null> => {
      const { signal } = left.current;
      wanted.current = jobId;
      const answer = readInterfaces(
        await latest.current.dashboard.loadJobOutputs(jobId, clientId),
      );
      if (answer && wanted.current === jobId && !signal.aborted) {
        setReading(answer);
      }
      return answer;
    },
    [clientId],
  );
  useEffect(() => {
    if (!newest || newest === wanted.current) return;
    // Without it the page only misses what nobody has asked for yet.
    show(newest).catch(() => undefined);
  }, [newest, show]);

  const ask = useCallback(async () => {
    const { signal } = left.current;
    setProblem(null);
    const material = await latest.current.privilege.ensure(
      `to read the interfaces of ${name(clientId)}`,
    );
    if (!material || signal.aborted) return;
    setAsking(true);
    let jobId: string | null = null;
    try {
      await runServerJob(
        latest.current.dashboard,
        {
          clientId,
          confirmed: false,
          maxTimeoutSecs: DEFAULT_MAX_JOB_TIMEOUT_SECS,
          operation: { type: "network_interfaces" },
          privilegeMaterial: material,
        },
        {
          onStarted: (job) => {
            jobId = job.job_id;
          },
          signal,
        },
      );
      if (jobId && !(await show(jobId))) {
        setProblem({ jobId, text: "The server sent no list of interfaces." });
      }
    } catch (error) {
      if (error instanceof ServerJobAbandoned) return;
      // It failed for one part of the answer; the rest is still worth showing.
      const partial =
        jobId !== null && (await show(jobId).catch(() => null)) !== null;
      if (!partial) {
        setProblem({
          jobId,
          text:
            error instanceof ServerJobError
              ? `${error.message}.`
              : errorText(error),
        });
      }
    } finally {
      if (!signal.aborted) setAsking(false);
    }
  }, [clientId, name, show]);

  return { ask, asking, problem, reading };
}
