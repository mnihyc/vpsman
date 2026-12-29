import { useRef } from "react";
import { keepsText } from "../../backups/cleanup";
import type { PlanSnapshot } from "../../backups/planDraft";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { LazyDetails, RequestDetails } from "../../components/RequestDetails";
import type { SaveReview } from "../../hooks/useSaveReview";
import { serverCount } from "../../runTargets";
import {
  describeCronInSentence,
  nextCronRuns,
} from "../../schedules/cadence";
import { missedRunsOf } from "../../schedules/scheduleDraft";
import type { BackupPolicyRecord } from "../../types";
import { Facts } from "../../ui/display";
import { formatMoment } from "../../utils";
import { runOptionsText } from "../automation/RunOptions";
import { SavedServers } from "../automation/ScheduleReview";
import { PlanContents } from "./PlanSheet";

/** The frozen plan in words, before it is signed and saved. */
export function PlanReview({
  base,
  review,
}: {
  base: BackupPolicyRecord | null;
  review: SaveReview<PlanSnapshot>;
}) {
  // The dialog keeps its words while it closes.
  const last = useRef<PlanSnapshot | null>(null);
  if (review.snapshot) last.current = review.snapshot;
  const snapshot = last.current;
  if (!snapshot) return null;
  const { body } = snapshot;
  return (
    <ConfirmationPrompt
      confirmLabel={
        base
          ? "Save changes"
          : body.enabled
            ? "Create and turn on"
            : "Create, paused"
      }
      detail={`Backs up ${serverCount(body.target_client_ids.length)} ${describeCronInSentence(body.cron_expr)}. ${stateText(snapshot, base)}`}
      error={review.problem}
      onCancel={review.cancel}
      onConfirm={review.confirm}
      open={review.snapshot !== null}
      pending={review.step === "saving"}
      size="lg"
      title={base ? `Save changes to ${base.name}?` : `Create ${body.name}?`}
    >
      <Facts
        items={[
          { label: "Backs up", value: <PlanContents plan={body} /> },
          {
            label: "Servers",
            value: (
              <SavedServers
                before={base?.target_client_ids ?? null}
                now={body.target_client_ids}
              />
            ),
          },
          { label: "Keeps", value: keepsText(body) },
          {
            label: "Options",
            value: runOptionsText(
              {
                maxFailures: body.max_failures,
                missedRuns: missedRunsOf(body.catch_up_policy),
                missedRunsLimit: body.catch_up_limit,
                retryDelaySecs: body.retry_delay_secs,
              },
              "cron",
            ),
          },
          body.rotation_generation
            ? { label: "Label", value: body.rotation_generation }
            : null,
        ]}
      />
      <LazyDetails>
        {() => (
          <RequestDetails
            facts={[
              {
                label: "Server filter",
                value: <code>{body.selector_expression}</code>,
              },
              { label: "Cron, UTC", value: <code>{body.cron_expr}</code> },
            ]}
            operation={snapshot.operation}
          />
        )}
      </LazyDetails>
    </ConfirmationPrompt>
  );
}

function stateText(
  { body }: PlanSnapshot,
  base: BackupPolicyRecord | null,
): string {
  if (!body.enabled) {
    return base && !base.enabled
      ? "It stays paused."
      : "It is saved paused and does not run until you resume it.";
  }
  const first = nextCronRuns(body.cron_expr, 1)?.[0];
  return first
    ? `The first run is ${formatMoment(first.toISOString())}, your time.`
    : "The control plane works out the first run when it is saved.";
}
