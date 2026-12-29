import { useCallback, useRef, useState } from "react";
import { useConfirm, type ConfirmRequest } from "../../console/confirm";
import { useConsole } from "../../console/ConsoleContext";
import { errorText } from "../../errorText";
import {
  beginSubmission,
  createSubmissionGuard,
  finishSubmission,
} from "../../submissionGuard";
import type { JobOperation } from "../../types";
import { toast } from "../../ui/display";
import {
  finishServerJob,
  ServerJobError,
  startServerJob,
} from "./serverJob";

/** One change to one thing on one server, such as "restart nginx on edge-1". */
export type ServerAction = {
  clientId: string;
  confirmation: Omit<ConfirmRequest, "run">;
  /** Puts the agent's own message into words; null uses the general text. */
  describe?: (detail: string | null) => string | null;
  /** Shown in the row while it runs, such as "Restarting". */
  doing: string;
  /** The toast, such as "nginx restarted". */
  done: string;
  /** The heading when it failed, such as "Could not restart nginx". */
  failed: string;
  maxTimeoutSecs: number;
  operation: JobOperation;
  /** Completes "Needed ..." when the console has to be unlocked first. */
  reason: string;
  rowId: string;
};

export type ActionProblem = {
  action: ServerAction;
  jobId: string | null;
  text: string;
};

/**
 * Asks once, signs when it is sent, sends one job, and follows it in the row.
 * The question stays open until the control plane has accepted the job and
 * shows there why it did not.
 */
export function useServerActions(onSettled: () => Promise<unknown>) {
  const { dashboard, privilege } = useConsole();
  const confirm = useConfirm();
  const guard = useRef(createSubmissionGuard());
  const [running, setRunning] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );
  const [problem, setProblem] = useState<ActionProblem | null>(null);
  const latest = useRef({ dashboard, onSettled, privilege });
  latest.current = { dashboard, onSettled, privilege };

  const start = useCallback(
    async (action: ServerAction) => {
      const { clientId, operation, reason, rowId } = action;
      if (!(await latest.current.privilege.ensure(reason))) return;
      // The same request twice in a row is a double click, not two wishes.
      const key = `${clientId}:${JSON.stringify(operation)}`;

      const follow = async (job: Awaited<ReturnType<typeof startServerJob>>) => {
        let done = false;
        try {
          await finishServerJob(latest.current.dashboard, job, clientId);
          done = true;
          toast({ title: action.done });
        } catch (error) {
          setProblem({
            action,
            jobId: job.job_id,
            text:
              error instanceof ServerJobError
                ? (action.describe?.(error.detail) ?? `${error.message}.`)
                : errorText(error),
          });
        }
        // After a refusal the list is outdated, after a success it changed.
        await latest.current.onSettled();
        finishSubmission(guard.current, key, done);
        setRunning((current) => {
          const next = new Map(current);
          next.delete(rowId);
          return next;
        });
      };

      await confirm({
        ...action.confirmation,
        run: async () => {
          // Signed only now: the console may have been locked meanwhile.
          const material = await latest.current.privilege.ensure(reason);
          if (!material) throw new Error("The console is still locked.");
          if (!beginSubmission(guard.current, key)) return;
          setProblem(null);
          try {
            const job = await startServerJob(latest.current.dashboard, {
              clientId,
              confirmed: true,
              maxTimeoutSecs: action.maxTimeoutSecs,
              operation,
              privilegeMaterial: material,
            });
            setRunning((current) => new Map(current).set(rowId, action.doing));
            void follow(job);
          } catch (error) {
            finishSubmission(guard.current, key, false);
            throw error;
          }
        },
      });
    },
    [confirm],
  );

  return {
    clearProblem: useCallback(() => setProblem(null), []),
    problem,
    /** What is being done right now, by row. */
    running,
    start,
  };
}
