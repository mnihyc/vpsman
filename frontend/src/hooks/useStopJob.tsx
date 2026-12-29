import { useCallback } from "react";
import { useConfirm } from "../console/confirm";
import { useConsole } from "../console/ConsoleContext";
import { useServers } from "../console/navigation";
import { serverCount } from "../runTargets";
import type { CancelJobResponse } from "../types";
import { toast } from "../ui/display";

export type StopJobRequest = {
  /** Servers without a result yet; unknown in a list. */
  active?: number;
  jobId: string;
  /** Servers that are waited for because they are offline. */
  offline?: number;
  /** The remaining stages are given up, not only the current one. */
  staged?: boolean;
};

/**
 * Asks once, then stops a job. Resolves with what went wrong on some servers,
 * with null when all of them confirmed, or with undefined when nothing was
 * stopped.
 */
export function useStopJob(): (
  request: StopJobRequest,
) => Promise<string | null | undefined> {
  const { dashboard } = useConsole();
  const { cancelJob } = dashboard;
  const { name } = useServers();
  const confirm = useConfirm();
  return useCallback(
    async ({ active = 0, jobId, offline = 0, staged = false }) => {
      let refused: string | null = null;
      const stopped = await confirm({
        confirmLabel: "Stop job",
        detail: (
          <>
            <p>
              Servers that have not started are taken out. On those where it
              runs it is interrupted, and what it has already changed there
              stays.
            </p>
            {offline > 0 && (
              <p>
                {offline === 1
                  ? "The offline server will not get the command when it comes back."
                  : `The ${offline} offline servers will not get the command when they come back.`}
              </p>
            )}
          </>
        ),
        run: async () => {
          refused = refusedText(
            await cancelJob(
              jobId,
              staged ? "operator_aborted_rollout" : "operator_stopped_job",
            ),
            name,
          );
        },
        title:
          active > 0
            ? `Stop this job on ${serverCount(active)}?`
            : "Stop this job?",
        tone: "danger",
      });
      if (!stopped) return undefined;
      if (!refused) toast({ title: "Job stopped", tone: "info" });
      return refused;
    },
    [cancelJob, confirm, name],
  );
}

/** Which servers did not confirm that they stopped, and why. */
function refusedText(
  { cancel_acks }: CancelJobResponse,
  name: (clientId: string) => string,
): string | null {
  const refused = cancel_acks.filter(({ applied }) => !applied);
  if (refused.length === 0) return null;
  const [first] = refused;
  const others = refused.length - 1;
  return `${name(first.client_id)}${others > 0 ? ` and ${serverCount(others)} more` : ""} did not confirm the stop${first.message ? `: ${first.message}` : ""}. The command may still be running there.`;
}
