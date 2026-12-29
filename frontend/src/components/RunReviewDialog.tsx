import { useRef, type ReactNode } from "react";
import type { OpenReview, RunReview } from "../hooks/useRunReview";
import { durationText } from "../jobLabels";
import { isDangerous, type FrozenRun } from "../runRequest";
import { needOf, serverCount } from "../runTargets";
import type { JobRolloutPolicy } from "../types";
import { CopyValue, Facts, Notice } from "../ui/display";
import { useServers } from "../console/navigation";
import { ConfirmationPrompt } from "./ConfirmationPrompt";
import { LazyDetails, RequestDetails } from "./RequestDetails";
import { TargetSummary } from "./ServerPicker";

/**
 * Asks once before a job starts, and stays until the control plane answered.
 * Everything in it, the caller's words included, comes from the signed copy.
 */
export function RunReviewDialog({
  children,
  confirmDisabled,
  confirmLabel = (run) => `Run on ${serverCount(run.servers.length)}`,
  detail,
  onForceChange,
  review: { close, confirm, review, step },
  title = (run) => `Run on ${serverCount(run.servers.length)}?`,
}: {
  children?: ReactNode;
  confirmDisabled?: boolean;
  confirmLabel?: (run: FrozenRun) => string;
  /** What will happen there, in a line or a code block. */
  detail: (run: FrozenRun) => ReactNode;
  onForceChange?: (force: boolean) => void;
  review: RunReview;
  title?: (run: FrozenRun) => string;
}) {
  // The dialog keeps its words while it closes.
  const last = useRef<OpenReview | null>(null);
  if (review) last.current = review;
  const shown = last.current;
  if (!shown) return null;
  const { draft, problem, run, servers } = shown;
  const stale = problem?.kind === "expired" || problem?.kind === "refused";
  // An unanswered submission can only be retried under the existing job ID.
  const editable = step === "idle" && problem?.kind !== "unanswered";
  return (
    <ConfirmationPrompt
      confirmDisabled={!problem && confirmDisabled}
      confirmLabel={
        stale ? "Check again" : problem ? "Try again" : confirmLabel(run)
      }
      detail={detail(run)}
      error={
        problem && problem.kind !== "expired" ? (
          <>
            {problem.text}
            {problem.kind === "unanswered" &&
              " Trying again is safe: it is the same job and cannot start twice."}
          </>
        ) : null
      }
      onCancel={close}
      onConfirm={confirm}
      open={review !== null}
      pending={step !== "idle"}
      size="lg"
      title={title(run)}
      tone={!stale && isDangerous(run.operation) ? "danger" : "normal"}
    >
      <Facts
        items={[
          {
            label: "Servers",
            value: (
              <TargetSummary
                force={draft.forceUnprivileged}
                leaveOutOffline={draft.leaveOutOffline}
                need={needOf(run.operation)}
                onForceChange={editable ? onForceChange : undefined}
                servers={servers}
                staged={!!run.rollout}
                waitSecs={run.maxTimeoutSecs}
              />
            ),
          },
          run.rollout
            ? { label: "Stages", value: <StagesText policy={run.rollout} /> }
            : run.servers.length > 1 &&
              run.operation.type === "agent_update_check" && {
                label: "Order",
                value: "All at once",
              },
          { label: "Time limit", value: durationText(run.maxTimeoutSecs) },
        ]}
      />
      {editable && children}
      <LazyDetails>
        {() => (
          <RequestDetails
            facts={[
              {
                label: "Selector",
                value: <code>{run.selectorExpression}</code>,
              },
              {
                label: "Job ID",
                value: <CopyValue label="job ID" value={run.jobId} />,
              },
              {
                label: "Request hash",
                value: (
                  <CopyValue label="request hash" value={run.payloadHashHex} />
                ),
              },
            ]}
            operation={run.operation}
          />
        )}
      </LazyDetails>
      {problem?.kind === "expired" && (
        <Notice tone="warn">{problem.text}</Notice>
      )}
    </ConfirmationPrompt>
  );
}

/** "edge-01 first, then 5 at a time. Stops at the first failure." */
function StagesText({ policy }: { policy: JobRolloutPolicy }) {
  const { name } = useServers();
  const first = policy.canary_client_ids.map(name).join(", ");
  const pause =
    policy.batch_delay_secs > 0
      ? `, ${durationText(policy.batch_delay_secs)} apart`
      : "";
  const limit =
    policy.max_failures === 0
      ? "Pauses at the first failure"
      : `Pauses after more than ${policy.max_failures} failures`;
  return (
    <>
      {first} first{policy.pause_after_canary ? ", then waits for you" : ""}.
      Then {policy.batch_size} at a time{pause}. {limit}.
    </>
  );
}
