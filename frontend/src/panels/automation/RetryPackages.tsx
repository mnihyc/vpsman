import { useRef, useState } from "react";
import { JobOutcome } from "../../components/JobOutcome";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { errorText } from "../../errorText";
import { useJobAttempt } from "../../hooks/useJobAttempt";
import { failedServers } from "../../jobResults";
import { freezeChecks, serverUpdates } from "../../osUpdates/packagePlans";
import type { CreateJobResponse, JobTargetRecord } from "../../types";
import { Button } from "../../ui/controls";
import { Notice } from "../../ui/display";
import { Dialog } from "../../ui/overlays";
import {
  InstallReview,
  installSelection,
  type InstallSelection,
} from "./InstallReview";

/** Applying a stale plan again cannot repair drift. Ask only the servers
 * that failed for a current cached plan before offering another install. */
export function RetryPackages({
  targets,
}: {
  targets: readonly JobTargetRecord[];
}) {
  const { dashboard, permissions } = useConsole();
  const { byId, name } = useServers();
  const failed = failedServers(targets);
  const [check, setCheck] = useState<{
    job: CreateJobResponse;
    ids: string[];
  } | null>(null);
  const [review, setReview] = useState<InstallSelection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const version = useRef(0);
  const attempt = useJobAttempt();
  if (
    !permissions.runJobs ||
    (!failed.length && !check && !busy && !error && !review)
  )
    return null;

  function close() {
    version.current++;
    setBusy(false);
    setError(null);
    setReview(null);
    setCheck(null);
  }
  function servers(ids: string[]) {
    return ids.flatMap((id) => byId.get(id) ?? []);
  }
  async function start() {
    if (busy) return;
    const generation = ++version.current;
    setError(null);
    setBusy(true);
    try {
      const [job] = freezeChecks(serverUpdates(servers(failed), []), false);
      if (!job) throw new Error("None of the servers that failed is online.");
      const accepted = await dashboard.createJob(attempt.of(job));
      if (generation !== version.current) return;
      attempt.answered();
      setCheck({ job: accepted, ids: failed });
    } catch (reason) {
      if (generation === version.current) setError(errorText(reason));
    } finally {
      if (generation === version.current) setBusy(false);
    }
  }
  async function checked(outcomes: JobTargetRecord[]) {
    if (!check) return;
    const current = version.current;
    try {
      const plans = await dashboard.loadHostPackageUpdatePlans();
      if (version.current !== current) return;
      const succeeded = new Set(
        outcomes
          .filter((t) => t.status === "completed")
          .map((t) => t.client_id),
      );
      const rows = serverUpdates(servers(check.ids), plans);
      const selection = installSelection(
        rows.filter(
          ({ server, plan }) =>
            succeeded.has(server.id) && plan.source_job_id === check.job.job_id,
        ),
        () => false,
      );
      const included = new Set([
        ...selection.ready.map((x) => x.server.id),
        ...selection.excluded.map((x) => x.id),
      ]);
      for (const id of check.ids)
        if (!included.has(id)) {
          selection.excluded.push({
            id,
            reason: succeeded.has(id)
              ? "The list changed again. Check it before installing."
              : "No current list was received.",
          });
        }
      setReview(selection);
    } catch (reason) {
      if (version.current === current) setError(errorText(reason));
    }
  }
  return (
    <>
      {failed.length > 0 && (
        <Button busy={busy} onClick={() => void start()}>
          Recheck {failed.length} failed
        </Button>
      )}
      {review?.ready.length ? (
        <InstallReview selection={review} onClose={close} />
      ) : (
        <Dialog
          open={!!check || !!error}
          onClose={close}
          title="Recheck failed servers"
          footer={
            <>
              <Button onClick={close}>Close</Button>
              {error && (
                <Button
                  onClick={() => {
                    close();
                    void start();
                  }}
                >
                  Check again
                </Button>
              )}
            </>
          }
        >
          {check && (
            <JobOutcome
              key={check.job.job_id}
              jobId={check.job.job_id}
              targetCount={check.job.target_count}
              label="Checking packages"
              onFinished={checked}
            />
          )}
          {error && <Notice tone="bad">{error}</Notice>}
          {review && (
            <>
              <p>No updates are ready to install.</p>
              {review.excluded.map(({ id, reason }) => (
                <p key={id}>
                  <strong>{name(id)}</strong> {reason}
                </p>
              ))}
            </>
          )}
        </Dialog>
      )}
    </>
  );
}
