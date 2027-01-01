import { forgetWithAccount } from "../../../accountMemory";
import type { JobOperation } from "../../../types";
import type { ManyFilesForm } from "./manyFilesForm";

/**
 * What was started from here, so that its results can name the file and the
 * same thing can be done again on other servers. Only in memory: the control
 * plane does not give a file back that was sent once.
 */
export type StartedRun = { form: ManyFilesForm; operation: JobOperation };

const RUNS_KEPT = 20;
const runs = new Map<string, StartedRun>();
forgetWithAccount(() => runs.clear());

export function rememberRun(jobId: string, run: StartedRun): void {
  runs.set(jobId, run);
  for (const oldest of runs.keys()) {
    if (runs.size <= RUNS_KEPT) break;
    runs.delete(oldest);
  }
}

export function startedRun(jobId: string): StartedRun | null {
  return runs.get(jobId) ?? null;
}
