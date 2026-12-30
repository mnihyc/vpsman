import { useCallback, useLayoutEffect, useRef } from "react";
import { OperationDetail } from "../components/OperationDetail";
import { RunReviewDialog } from "../components/RunReviewDialog";
import { useConsole } from "../console/ConsoleContext";
import { useNavigation } from "../console/navigation";
import { useBrowserFlag } from "../hooks/useBrowserFlag";
import { useRunReview } from "../hooks/useRunReview";
import { runWords } from "../panels/run/runWords";
import { agentMay, serverCount } from "../runTargets";
import type { AgentView } from "../types";
import { Button, ButtonGroup } from "../ui/controls";
import { LoadingRows, Notice } from "../ui/display";
import { Dialog } from "../ui/overlays";
import { updateAgentsRun } from "./agentBuilds";

/** The same action from a server, a selection, or the agent builds list. */
export function useAgentUpdate() {
  const { openRun, permissions, privilege } = useConsole();
  const { openJob, route } = useNavigation();
  const [leaveOutOffline] = useBrowserFlag("vpsman.run.leaveOutOffline", false);
  const review = useRunReview((job) => openJob(job.job_id));
  const { close, error, prepare, review: current, step } = review;
  const selected = useRef<ReturnType<typeof updateAgentsRun> | null>(null);
  // The Servers page keeps its provider when navigating between servers.
  useLayoutEffect(close, [close, route]);

  const updateAgents = useCallback(
    (servers: readonly AgentView[]) => {
      if (!permissions.runJobs || step !== "idle") return;
      const preset = updateAgentsRun(servers);
      if (!servers.length) {
        openRun(preset);
        return;
      }
      selected.current = preset;
      prepare({
        buildOperation: () => preset.operation,
        fixedClientIds: preset.fixedClientIds,
        forceUnprivileged: false,
        leaveOutOffline,
        maxTimeoutSecs: preset.maxTimeoutSecs,
        selectorExpression: preset.selectorExpression,
        stages: null,
        suggestedLimit: preset.suggestedLimit,
        unlockReason: `to update the agent on ${serverCount(servers.length)}`,
      });
    },
    [leaveOutOffline, openRun, permissions.runJobs, prepare, step],
  );

  function edit(stages = false) {
    if (!selected.current) return;
    close();
    openRun({ ...selected.current, stages, focusOrder: stages });
  }

  const skipped =
    current &&
    !current.draft.forceUnprivileged &&
    current.run.servers.every((server) => !agentMay(server, "update-agent"));
  const dialog = (
    <>
      {!current && (error || (step === "preparing" && privilege.material)) && (
        <Dialog open onClose={close} title="Update agents">
          {error ? (
            <Notice
              action={<Button onClick={() => edit()}>Update options</Button>}
              tone="bad"
              title="Could not prepare the update"
            >
              {error}
            </Notice>
          ) : (
            <LoadingRows label="Checking selected servers" rows={2} />
          )}
        </Dialog>
      )}
      <RunReviewDialog
        confirmDisabled={!!skipped}
        confirmLabel={(run) =>
          runWords(run.operation, run.servers.length).confirmLabel
        }
        detail={(run) => (
          <>
            <p>{runWords(run.operation, run.servers.length).effect}</p>
            <OperationDetail operation={run.operation} />
          </>
        )}
        onForceChange={(forceUnprivileged) => {
          if (current) prepare({ ...current.draft, forceUnprivileged });
        }}
        review={review}
        title={(run) => runWords(run.operation, run.servers.length).title}
      >
        <ButtonGroup label="Change update">
          <Button onClick={() => edit()} size="sm">
            Update options
          </Button>
          {current && current.run.servers.length > 1 && (
            <Button onClick={() => edit(true)} size="sm">
              Set up stages
            </Button>
          )}
        </ButtonGroup>
      </RunReviewDialog>
    </>
  );
  return { updateAgents, dialog };
}
