import { useState } from "react";
import { JobOutcome } from "../../../components/JobOutcome";
import { useConsole } from "../../../console/ConsoleContext";
import { useServers } from "../../../console/navigation";
import { useRunReview } from "../../../hooks/useRunReview";
import { selectorExpressionForClientIds } from "../../../searchExpression";
import { ALL_SERVERS } from "../../../serverChoice";
import type { CreateJobResponse, JobOperation } from "../../../types";
import { remotePermissionsOf, useServerAccess } from "../access";
import { Freshness, ToolNotice } from "../ToolNotices";

const READ_STATE: JobOperation = { type: "process_status", name: null };
const READ_TIMEOUT_SECS = 60;

/**
 * Asks the agents what their managed processes are doing. This needs the
 * unlock, so it never happens by itself. Offline servers are left out.
 */
export function useReadStates(
  clientId: string | null,
  reload: () => Promise<void>,
) {
  const { scope } = useConsole();
  const { name } = useServers();
  const [job, setJob] = useState<CreateJobResponse | null>(null);
  const [waiting, setWaiting] = useState(false);
  const { error, prepare, step } = useRunReview((accepted) => {
    setJob(accepted);
    setWaiting(true);
  });
  const read = (selected?: string[]) =>
    prepare({
      buildOperation: () => READ_STATE,
      forceUnprivileged: false,
      leaveOutOffline: true,
      maxTimeoutSecs: READ_TIMEOUT_SECS,
      fixedClientIds: selected,
      selectorExpression: selected
        ? selectorExpressionForClientIds(selected)
        : scope.active
          ? scope.fleetQuery.trim()
          : ALL_SERVERS,
      stages: null,
      unlockReason:
        selected?.length === 1
          ? `to read the managed processes of ${name(selected[0])}`
          : selected
            ? `to read managed processes on ${selected.length} servers`
            : "to read managed processes",
    });
  return {
    busy: waiting || step !== "idle",
    notice: (
      <>
        {error && (
          <ToolNotice title="Could not read the states" tone="bad">
            {error}
          </ToolNotice>
        )}
        {job && (
          <div className="remNotice">
            <JobOutcome
              jobId={job.job_id}
              key={job.job_id}
              label="Read managed processes"
              onDismiss={() => {
                setJob(null);
                setWaiting(false);
              }}
              onFinished={(targets) => {
                setWaiting(false);
                void reload();
                // Everything answered: the new states say it all.
                if (targets.every((target) => target.status === "completed")) {
                  setJob(null);
                }
              }}
              targetCount={job.target_count}
            />
          </div>
        )}
      </>
    ),
    read: () => read(clientId ? [clientId] : undefined),
    readMissing: (ids: string[]) => {
      if (ids.length) read(ids);
    },
  };
}

export function ReadStatesButton({
  clientId,
  observedAt,
  reading,
}: {
  clientId: string | null;
  observedAt: string | null;
  reading: ReturnType<typeof useReadStates>;
}) {
  const { dashboard } = useConsole();
  const one = useServerAccess(clientId ?? "");
  const { operate } = remotePermissionsOf(dashboard.operator);
  return (
    <Freshness
      access={
        clientId
          ? one
          : {
              ...one,
              blocked: operate ? null : "Your account may only look here",
            }
      }
      observedAt={observedAt}
      onRefresh={reading.read}
      refreshing={reading.busy}
    />
  );
}
