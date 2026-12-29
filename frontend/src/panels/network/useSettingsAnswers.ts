import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConsole } from "../../console/ConsoleContext";
import { readSettingsAnswer, type SettingsAnswer } from "../../settingsAnswer";
import type { AnswerOf } from "../../tunnelEnds";
import type { TunnelPlanRecord } from "../../types";

/** Failures on more servers than this have one cause, which these show too. */
const SERVERS_ASKED = 30;
const AT_ONCE = 4;

/**
 * Why servers refused their settings. Each server has one such job for all of
 * its tunnels; it is read once, because a finished job never changes.
 */
export function useSettingsAnswers(
  plans: readonly TunnelPlanRecord[],
): AnswerOf {
  const { loadJobOutputs } = useConsole().dashboard;
  const load = useRef(loadJobOutputs);
  load.current = loadJobOutputs;
  const asked = useRef(new Set<string>());
  const [answers, setAnswers] = useState<
    ReadonlyMap<string, SettingsAnswer | null>
  >(new Map());
  const wanted = useMemo(() => refusedJobs(plans), [plans]);

  useEffect(() => {
    const waiting = [...wanted].filter(([key]) => !asked.current.has(key));
    for (const [key] of waiting) asked.current.add(key);
    const readNext = async (): Promise<void> => {
      const next = waiting.shift();
      if (!next) return;
      const [key, { clientId, jobId }] = next;
      const answer = await load
        .current(jobId, clientId)
        .then(readSettingsAnswer)
        // The page then says that it was refused and links to the job.
        .catch(() => null);
      setAnswers((current) => new Map(current).set(key, answer));
      await readNext();
    };
    for (let reader = 0; reader < AT_ONCE; reader += 1) void readNext();
  }, [wanted]);

  return useCallback(
    (clientId, jobId) => {
      const key = keyOf(clientId, jobId);
      return answers.get(key) ?? (wanted.has(key) && !answers.has(key) ? "loading" : null);
    },
    [answers, wanted],
  );
}

type RefusedJob = { clientId: string; jobId: string };

function refusedJobs(
  plans: readonly TunnelPlanRecord[],
): ReadonlyMap<string, RefusedJob> {
  const jobs = new Map<string, RefusedJob>();
  for (const plan of plans) {
    for (const { client_id: clientId, job_id: jobId, status } of [
      plan.left_runtime_config,
      plan.right_runtime_config,
    ]) {
      if (status !== "failed" || !jobId || jobs.size >= SERVERS_ASKED) continue;
      jobs.set(keyOf(clientId, jobId), { clientId, jobId });
    }
  }
  return jobs;
}

function keyOf(clientId: string, jobId: string | null): string {
  return `${jobId} ${clientId}`;
}
