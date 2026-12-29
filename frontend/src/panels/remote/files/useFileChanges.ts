import { useCallback, useRef, useState } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import type { FileOperationStatus } from "../../../fileBrowser";
import type { JobOperation } from "../../../types";
import { toast } from "../../../ui/display";
import { ServerJobError } from "../serverJob";
import { describeTransferError } from "../transfers/transferErrors";
import { fileResultText, wasSkipped } from "./fileActions";
import { runFileOperation } from "./fileJobs";

export type FileChange = { name: string; operation: JobOperation };

export type FailedChange = FileChange & {
  /** The agent's own words. */
  detail: string | null;
  jobId: string | null;
  text: string;
};

export type ChangeRequest = {
  changes: readonly FileChange[];
  /** While it runs: "Deleting". */
  doing: string;
  /** For several items: "Deleted 3 items". */
  done: (count: number) => string;
  /** Called after each change that worked. */
  onChanged: (
    change: FileChange,
    status: FileOperationStatus | null,
  ) => void;
  /** Completes "Needed ..." when the console has to be unlocked first. */
  reason: string;
};

export type ChangeProblem = {
  failed: readonly FailedChange[];
  request: ChangeRequest;
};

/**
 * Changes files one after the other, goes on after a failure, and says at the
 * end what did not work.
 */
export function useFileChanges(clientId: string) {
  const { dashboard, privilege } = useConsole();
  const [running, setRunning] = useState<{
    doing: string;
    done: number;
    total: number;
  } | null>(null);
  const [problem, setProblem] = useState<ChangeProblem | null>(null);
  const latest = useRef({ dashboard, ensure: privilege.ensure });
  latest.current = { dashboard, ensure: privilege.ensure };
  const busy = useRef(false);

  const run = useCallback(
    async (request: ChangeRequest): Promise<boolean> => {
      const { changes, doing, done, onChanged, reason } = request;
      if (busy.current || changes.length === 0) return false;
      busy.current = true;
      try {
        const material = await latest.current.ensure(reason);
        if (!material) return false;
        setProblem(null);
        const failed: FailedChange[] = [];
        let last: string | null = null;
        for (const [index, change] of changes.entries()) {
          setRunning({ doing, done: index, total: changes.length });
          try {
            const status = await runFileOperation(
              { clientId, dashboard: latest.current.dashboard, material },
              change.operation,
            );
            last = fileResultText(change.operation, status);
            if (wasSkipped(status)) {
              failed.push({
                ...change,
                detail: null,
                jobId: null,
                text: `${last}.`,
              });
            } else {
              onChanged(change, status);
            }
          } catch (error) {
            failed.push({
              ...change,
              ...describeTransferError(error),
              jobId: error instanceof ServerJobError ? error.jobId : null,
            });
          }
        }
        const worked = changes.length - failed.length;
        if (failed.length > 0) setProblem({ failed, request });
        if (worked > 0) {
          toast({
            title: changes.length === 1 && last ? last : done(worked),
          });
        }
        return failed.length === 0;
      } finally {
        busy.current = false;
        setRunning(null);
      }
    },
    [clientId],
  );

  return {
    clearProblem: useCallback(() => setProblem(null), []),
    problem,
    run,
    /** Repeats only what did not work. */
    retry: useCallback(
      () =>
        problem
          ? run({ ...problem.request, changes: problem.failed })
          : Promise.resolve(false),
      [problem, run],
    ),
    running,
  };
}
