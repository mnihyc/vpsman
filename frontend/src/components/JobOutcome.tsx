import { X } from "lucide-react";
import { JobLink, useServers } from "../console/navigation";
import { useErrorLines } from "../hooks/useErrorLines";
import { useJobProgress } from "../hooks/useJobProgress";
import { countOutcomes, outcomeText, outcomeTone } from "../jobLabels";
import { groupResults, waitingForServer } from "../jobResults";
import { HeldBack } from "../panels/jobs/HeldBack";
import { serverReach } from "../runTargets";
import type { JobTargetRecord } from "../types";
import { IconButton } from "../ui/controls";
import { Dot } from "../ui/display";
import "../ui/pages/jobs.css";

/** Reasons listed here before the rest is left to the job's page. */
const REASONS_SHOWN = 3;

/**
 * Follows a job right where it was started: one line that counts up, the
 * reasons when something failed, and the way to the job's own page.
 */
export function JobOutcome({
  jobId,
  label,
  onDismiss,
  onFinished,
  targetCount,
}: {
  jobId: string;
  /** What was started, for example "Restart 3 agents". */
  label: string;
  onDismiss?: () => void;
  /** Called once, when the last server has a result. */
  onFinished?: (targets: JobTargetRecord[]) => void;
  /** `target_count` of the answer that accepted the job. */
  targetCount: number;
}) {
  const { byId, name } = useServers();
  const { error, finished, targets } = useJobProgress(
    jobId,
    targetCount,
    onFinished,
  );
  const isOffline = (clientId: string) => {
    const server = byId.get(clientId);
    return server !== undefined && serverReach(server) === "offline";
  };
  const counts = countOutcomes(
    targets.map((target) => target.status),
    targetCount,
  );
  const errors = useErrorLines(jobId, targets);
  const groups = groupResults(targets, isOffline, { errors });
  const problems = groups.filter(({ look }) => look.tone === "bad");
  const only = targetCount === 1 ? groups[0] : undefined;
  const text = only
    ? only.look.label
    : outcomeText(counts, waitingForServer(targets, isOffline).length);
  const tone = only ? only.look.tone : outcomeTone(counts);
  return (
    <div aria-label={label} className="jobOutcome" role="group">
      <div className="jobOutcomeLine">
        <Dot pulse={!finished} tone={tone} />
        <span aria-live="polite" className="jobOutcomeText">
          <strong>{label}</strong> {error ? "Result not known yet" : text}
        </span>
        <JobLink id={jobId}>Open job</JobLink>
        {onDismiss && (
          <IconButton icon={X} label="Dismiss" onClick={onDismiss} size="sm" />
        )}
      </div>
      {error && <p className="muted">{error} Still trying.</p>}
      <HeldBack
        clientIds={targets
          .filter(
            ({ client_id, status }) =>
              status === "queued" && !isOffline(client_id),
          )
          .map(({ client_id }) => client_id)}
        jobId={jobId}
        version={targets}
      />
      {problems.length > 0 && (
        <ul className="jobOutcomeReasons">
          {problems.slice(0, REASONS_SHOWN).map((group) => (
            <li key={group.key}>
              {targetCount > 1 && (
                <strong>
                  {group.clientIds.length === 1
                    ? name(group.clientIds[0])
                    : `${group.clientIds.length} servers`}
                  :{" "}
                </strong>
              )}
              {group.reason ?? (group.preview ? "" : group.look.label)}{" "}
              {group.preview && <code>{group.preview}</code>}
            </li>
          ))}
          {problems.length > REASONS_SHOWN && (
            <li className="muted">
              {problems.length - REASONS_SHOWN} more reasons on the job's page
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
