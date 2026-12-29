import { useMemo, useSyncExternalStore } from "react";

/**
 * Jobs that a connected server has not started, although it was asked seconds
 * ago. Usually another job has the server for itself, for example new settings
 * that wait for an open terminal. The tools then say what is in the way.
 */
export type WaitingJob = {
  /** The servers that have not started. */
  clientIds: readonly string[];
  jobId: string;
};

/** A server that is free starts within a second or two. */
const WAITING_AFTER_MS = 4_000;

let waiting: readonly WaitingJob[] = [];
const listeners = new Set<() => void>();

function note(jobId: string, clientIds: readonly string[]) {
  const known = waiting.find((job) => job.jobId === jobId);
  if ((known?.clientIds ?? []).join("\n") === clientIds.join("\n")) return;
  const others = waiting.filter((job) => job !== known);
  waiting =
    clientIds.length > 0 ? [...others, { clientIds, jobId }] : others;
  listeners.forEach((listener) => listener());
}

export type JobWatch = {
  /** Call it when nobody waits for the job any more, whatever came of it. */
  end: () => void;
  /** Tell it, after every look at the job, who has not started. */
  notStarted: (clientIds: readonly string[]) => void;
};

/** For everything that waits for a job of its own. */
export function watchJob(jobId: string): JobWatch {
  const startedAt = Date.now();
  return {
    end: () => note(jobId, []),
    notStarted: (clientIds) =>
      note(jobId, Date.now() - startedAt < WAITING_AFTER_MS ? [] : clientIds),
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useWaitingJobs(): ReadonlyMap<string, WaitingJob> {
  const jobs = useSyncExternalStore(subscribe, () => waiting);
  return useMemo(() => new Map(jobs.map((job) => [job.jobId, job])), [jobs]);
}
