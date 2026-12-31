import { useRef } from "react";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { LazyDetails, RequestDetails } from "../../components/RequestDetails";
import { useServers } from "../../console/navigation";
import type { SaveReview } from "../../hooks/useSaveReview";
import { commandLine } from "../../operationText";
import { serverCount } from "../../runTargets";
import { describeCronInSentence, nextCronRuns } from "../../schedules/cadence";
import {
  snapshotOperation,
  type ScheduleSnapshot,
} from "../../schedules/scheduleDraft";
import { serverListDelta } from "../../schedules/serverLists";
import { describeOperation, scheduleProgram } from "../../schedules/whatRuns";
import type {
  EventScheduleTemplatePreviewResponse,
  ScheduleRecord,
} from "../../types";
import { CodeBlock, CopyValue, Facts } from "../../ui/display";
import { formatMoment } from "../../utils";
import { runOptionsText } from "./RunOptions";

/** The frozen schedule in words, before it is signed and saved. */
export function ScheduleReview({
  base,
  review,
}: {
  base: ScheduleRecord | null;
  review: SaveReview<ScheduleSnapshot>;
}) {
  // The dialog keeps its words while it closes.
  const last = useRef<ScheduleSnapshot | null>(null);
  if (review.snapshot) last.current = review.snapshot;
  const snapshot = last.current;
  if (!snapshot) return null;
  const operation = snapshotOperation(snapshot);
  const what = describeOperation(operation);
  const program = scheduleProgram(operation);
  const event = snapshot.triggerKind === "event";
  return (
    <ConfirmationPrompt
      confirmLabel={confirmLabel(snapshot, base)}
      detail={`${whenText(snapshot)} ${stateText(snapshot, base)}`}
      error={review.problem}
      onCancel={review.cancel}
      onConfirm={review.confirm}
      open={review.snapshot !== null}
      pending={review.step === "saving"}
      size="lg"
      title={
        base ? `Save changes to ${base.name}?` : `Create ${snapshot.name}?`
      }
    >
      <Facts
        items={[
          {
            label: operation.type === "shell_script" ? "Script" : "Runs",
            value:
              event && !snapshot.eventArgvTemplate ? (
                "Nothing (test)"
              ) : program !== null ? (
                <CodeBlock wrap>{program}</CodeBlock>
              ) : (
                what.text
              ),
          },
          operation.type === "shell" &&
            operation.pty && {
              label: "Terminal",
              value: "The command gets one",
            },
          event && {
            label: "On",
            value: <CodeBlock wrap>{snapshot.eventExpression ?? ""}</CodeBlock>,
          },
          event &&
            snapshot.eventArgvTemplate !== null &&
            snapshot.eventPreview && {
              label: "For example",
              value: <FilledInCommands preview={snapshot.eventPreview} />,
            },
          {
            label: "Servers",
            value: (
              <SavedServers
                before={base?.target_client_ids ?? null}
                now={snapshot.targetClientIds}
              />
            ),
          },
          {
            label: "Options",
            value: runOptionsText(
              {
                maxFailures: snapshot.maxFailures,
                missedRuns:
                  snapshot.catchUpPolicy === "run_once" ||
                  snapshot.catchUpPolicy === "run_all_limited"
                    ? snapshot.catchUpPolicy
                    : "skip_missed",
                missedRunsLimit: snapshot.catchUpLimit ?? 1,
                retryDelaySecs: snapshot.retryDelaySecs ?? 0,
              },
              snapshot.triggerKind,
              snapshot.maxTimeoutSecs,
            ),
          },
        ]}
      />
      <LazyDetails>
        {() => (
          <RequestDetails
            facts={[
              {
                label: "Server filter",
                value: <code>{snapshot.selectorExpression}</code>,
              },
              snapshot.cronExpr !== null && {
                label: "Cron, UTC",
                value: <code>{snapshot.cronExpr}</code>,
              },
              snapshot.eventPreview !== null && {
                label: "Command hash",
                value: (
                  <CopyValue
                    label="command hash"
                    value={snapshot.eventPreview.template_hash}
                  />
                ),
              },
            ]}
            operation={snapshotOperation(snapshot)}
          />
        )}
      </LazyDetails>
    </ConfirmationPrompt>
  );
}

function confirmLabel(
  snapshot: ScheduleSnapshot,
  base: ScheduleRecord | null,
): string {
  if (base) return "Save changes";
  return snapshot.enabled ? "Create and turn on" : "Create, paused";
}

function whenText(snapshot: ScheduleSnapshot): string {
  const servers = serverCount(snapshot.targetClientIds.length);
  if (snapshot.cronExpr !== null) {
    return `Runs on ${servers} ${describeCronInSentence(snapshot.cronExpr)}.`;
  }
  if (snapshot.runOn !== "triggered_only") {
    return `Runs on ${servers} when an alert changes.`;
  }
  return snapshot.targetClientIds.length === 1
    ? "Runs on 1 server when one of its alerts changes."
    : `Runs when an alert changes, on the server that raised it if it is one of the ${servers}.`;
}

function stateText(
  snapshot: ScheduleSnapshot,
  base: ScheduleRecord | null,
): string {
  if (!snapshot.enabled) {
    return base && !base.enabled
      ? "It stays paused."
      : "It is saved paused and does not run until you resume it.";
  }
  if (snapshot.cronExpr === null) return "It starts listening right away.";
  const first = nextCronRuns(snapshot.cronExpr, 1);
  return first?.[0]
    ? `The first run is ${formatMoment(first[0].toISOString())}, your time.`
    : "The control plane works out the first run when it is saved.";
}

/** The command as it looks for a sample alert, filled in by the control plane. */
function FilledInCommands({
  preview,
}: {
  preview: EventScheduleTemplatePreviewResponse;
}) {
  return (
    <ul className="autoExamples">
      {preview.previews.map((edge) => (
        <li key={edge.context.event_kind}>
          <span className="muted">
            {edge.context.event_kind === "alert.resolved"
              ? "When it clears"
              : "When it starts"}
          </span>
          <code>{commandLine(edge.rendered_argv ?? [])}</code>
        </li>
      ))}
    </ul>
  );
}

/** The servers that get saved, and how that differs from what was saved. */
export function SavedServers({
  before,
  now,
}: {
  /** Null for something new. */
  before: readonly string[] | null;
  now: readonly string[];
}) {
  const { name } = useServers();
  const { added, removed } = serverListDelta(before ?? now, now);
  return (
    <>
      <span>{nameList(now.map(name))}</span>
      {added.length > 0 && (
        <span className="autoDelta">New: {nameList(added.map(name))}</span>
      )}
      {removed.length > 0 && (
        <span className="autoDelta">
          No longer: {nameList(removed.map(name))}
        </span>
      )}
    </>
  );
}

const NAMES_SHOWN = 6;

/** "edge-01, edge-02 and 12 more". */
export function nameList(names: readonly string[]): string {
  const rest = names.length - NAMES_SHOWN;
  return rest > 0
    ? `${names.slice(0, NAMES_SHOWN).join(", ")} and ${rest} more`
    : names.join(", ");
}
