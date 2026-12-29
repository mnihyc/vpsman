import { JobOutcome } from "../components/JobOutcome";
import { ServerLink } from "../console/navigation";
import { Button } from "../ui/controls";
import { Notice } from "../ui/display";
import { actionWords, groupProblems, partialTitle } from "./actionWords";
import { useServerActions, type ServerOutcome } from "./useServerActions";

/**
 * What the last actions led to, as long as there is something to follow or to
 * repeat. Actions that simply worked only leave a toast.
 */
export function ServerOutcomes({
  serverId,
}: {
  /** Only answers about this one server. */
  serverId?: string;
}) {
  const { backups, dismiss, outcomes } = useServerActions();
  const shown = outcomes.filter(
    ({ serverIds }) =>
      serverId === undefined ||
      (serverIds.length === 1 && serverIds[0] === serverId),
  );
  if (shown.length === 0 && !backups) return null;
  return (
    <div className="srvOutcomes">
      {backups}
      {shown.map((outcome) =>
        outcome.kind === "job" ? (
          <JobOutcome
            jobId={outcome.jobId}
            key={outcome.id}
            label={outcome.label}
            onDismiss={() => dismiss(outcome.id)}
            targetCount={outcome.targetCount}
          />
        ) : (
          <PartialResult
            key={outcome.id}
            onDismiss={() => dismiss(outcome.id)}
            outcome={outcome}
          />
        ),
      )}
    </div>
  );
}

function PartialResult({
  onDismiss,
  outcome: { action, id, names, result, retry },
}: {
  onDismiss: () => void;
  outcome: Extract<ServerOutcome, { kind: "result" }>;
}) {
  const { repeated, start } = useServerActions();
  const { done, failed, followUps, notes } = result;
  const only = done.length === 1 ? (names.get(done[0]) ?? done[0]) : null;
  return (
    <Notice
      action={
        retry.length > 0 && (
          <Button
            onClick={async () => {
              if (await start(action, retry)) repeated(id);
            }}
            size="sm"
          >
            Try again for {retry.length}
          </Button>
        )
      }
      onDismiss={onDismiss}
      title={
        failed.length > 0
          ? partialTitle(action, done.length, failed.length)
          : actionWords(action, done.length, only).done
      }
      tone={failed.length > 0 ? "bad" : "warn"}
    >
      <ul className="srvProblems">
        {groupProblems([...failed, ...followUps]).map(
          ({ clientIds, detail, text }) => (
            <li key={`${text}${detail}`}>
              {clientIds.map((clientId, index) => (
                <span key={clientId}>
                  {index > 0 && ", "}
                  <ServerLink id={clientId}>{names.get(clientId)}</ServerLink>
                </span>
              ))}
              {clientIds.length > 0 && ": "}
              {text}
              {detail && <span className="muted"> ({detail})</span>}
            </li>
          ),
        )}
      </ul>
      {notes.length > 0 && <p className="muted">{notes.join(", ")}.</p>}
    </Notice>
  );
}
