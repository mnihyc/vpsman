import { Pause, Play } from "lucide-react";
import { useState } from "react";
import { ServerNames } from "../../components/ServerPicker";
import { useConfirm } from "../../console/confirm";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { errorText } from "../../errorText";
import { useOneAtATime } from "../../hooks/useOneAtATime";
import {
  jobStages,
  newFailures,
  stagesEnded,
  queuedInCurrentStage,
  stageText,
  type JobStage,
} from "../../jobStages";
import { serverCount } from "../../runTargets";
import type { AgentView, JobRolloutRecord } from "../../types";
import { Button } from "../../ui/controls";
import { Notice, Time } from "../../ui/display";

/**
 * A job that runs one group of servers after the other: where it stands, why
 * it waits, and the one decision it is waiting for.
 */
export function StageStrip({
  onChange,
  rollout,
}: {
  onChange: (rollout: JobRolloutRecord) => void;
  rollout: JobRolloutRecord;
}) {
  const { dashboard, permissions } = useConsole();
  const confirm = useConfirm();
  const once = useOneAtATime();
  const [pausing, setPausing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stages = jobStages(rollout);

  async function pause() {
    setPausing(true);
    setError(null);
    try {
      onChange(
        await dashboard.updateJobRollout(rollout.job_id, "pause", {
          confirmed: false,
          reason: "operator_requested",
        }),
      );
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setPausing(false);
    }
  }

  function askToContinue() {
    const reviewHash = rollout.review_hash;
    if (!reviewHash) return;
    const servers = queuedInCurrentStage(rollout);
    const failures = rollout.failure_baseline + newFailures(rollout);
    setError(null);
    void confirm({
      confirmLabel: servers
        ? `Continue on ${serverCount(servers)}`
        : "Continue",
      detail: [
        failures > 0
          ? `${failures} ${failures === 1 ? "server" : "servers"} did not succeed so far. They stay as they are.`
          : "No failures have been reported so far.",
        `The job pauses again after ${rollout.max_failures + 1} more ${rollout.max_failures === 0 ? "failure" : "failures"}.`,
      ].join(" "),
      run: async () => {
        try {
          onChange(
            await dashboard.updateJobRollout(rollout.job_id, "resume", {
              confirmed: true,
              reason: "operator_reviewed_stage",
              review_hash: reviewHash,
            }),
          );
        } catch (failure) {
          // Stays beside the stages when the question is closed.
          setError(errorText(failure));
          throw failure;
        }
      },
      title: `Continue with ${stages[rollout.current_batch]?.label.toLowerCase() ?? "the next stage"}?`,
    }).then((continued) => {
      if (continued) setError(null);
    });
  }

  const waits =
    rollout.status === "running" &&
    Date.parse(rollout.next_batch_at) > Date.now();
  return (
    <section aria-label="Stages" className="jobStages">
      <ol>
        {stages.map((stage) => (
          <StageStep key={stage.index} stage={stage} />
        ))}
      </ol>
      <div className="jobStagesState">
        <span>
          {stageText(rollout)}
          {waits && (
            <>
              {" "}
              Next stage <Time value={rollout.next_batch_at} />.
            </>
          )}
        </span>
        {permissions.runJobs && rollout.status === "paused" && (
          <Button
            disabledReason={
              !rollout.review_hash && "Refresh to review the current pause"
            }
            icon={Play}
            onClick={askToContinue}
            size="sm"
            variant="primary"
          >
            Continue
          </Button>
        )}
        {permissions.runJobs && rollout.status === "running" && (
          <Button
            busy={pausing}
            icon={Pause}
            onClick={() => void once(pause)}
            size="sm"
          >
            Pause
          </Button>
        )}
      </div>
      {error && !stagesEnded(rollout) && (
        <Notice onDismiss={() => setError(null)} tone="bad">
          {error}
        </Notice>
      )}
    </section>
  );
}

function StageStep({ stage }: { stage: JobStage }) {
  const { byId } = useServers();
  const servers = stage.clientIds
    .map((id) => byId.get(id))
    .filter((server): server is AgentView => server !== undefined);
  return (
    <li
      aria-current={stage.state === "current" ? "step" : undefined}
      data-failed={stage.failed > 0 || undefined}
      data-state={stage.state}
    >
      <strong>{stage.label}</strong>
      <ServerNames servers={servers}>
        {stage.done} of {stage.clientIds.length}
      </ServerNames>
    </li>
  );
}
