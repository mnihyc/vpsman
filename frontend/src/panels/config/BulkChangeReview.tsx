import { Fragment } from "react";
import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { ServerLink, useServers } from "../../console/navigation";
import { serverCount } from "../../runTargets";
import { Button, Field, TextInput } from "../../ui/controls";
import { CodeBlock, CopyValue, Facts, Notice } from "../../ui/display";
import { Disclosure } from "../../ui/page";
import { agentValueText, settingName } from "./agentSettings";
import { ChangeList } from "./ChangeList";
import { ServerCount } from "./ServerCount";
import { serverIsConnected } from "./syncState";
import type { BulkChangeFlow } from "./useBulkChange";

/** Servers with many different old values would otherwise fill the dialog. */
const GROUPS_SHOWN = 40;

/** What changes where: exceptions first, then one line per effect. */
export function BulkChangeReview({ flow }: { flow: BulkChangeFlow }) {
  const { byId } = useServers();
  const { review } = flow;
  const summary = review?.summary;
  const written = [
    ...(summary?.changing ?? []),
    ...(summary?.savedOnly ?? []),
  ];
  const offline = (summary?.changing ?? []).filter(
    (id) => !serverIsConnected(byId.get(id)?.status),
  );
  const where = serverCount(written.length);
  return (
    <ConfirmationPrompt
      confirmLabel={`Change ${where}`}
      error={flow.applyError}
      onCancel={flow.close}
      onConfirm={() => void flow.apply()}
      open={review !== null}
      pending={flow.applying}
      size="lg"
      title={`Change the settings of ${where}?`}
    >
      {review && summary && (
        <>
          {offline.length > 0 && (
            <Notice tone="info">
              <ServerCount ids={offline} />{" "}
              {offline.length === 1
                ? "is not connected and gets the settings when it connects."
                : "are not connected and get the settings when they connect."}
            </Notice>
          )}
          {summary.savedOnly.length > 0 && (
            <Notice tone="info">
              <ServerCount ids={summary.savedOnly} />{" "}
              {summary.savedOnly.length === 1 ? "runs" : "run"} these values
              already. Only what is saved changes there.
            </Notice>
          )}
          {summary.unchanged.length > 0 && (
            <Notice tone="info">
              <ServerCount ids={summary.unchanged} />{" "}
              {summary.unchanged.length === 1 ? "stays" : "stay"} as{" "}
              {summary.unchanged.length === 1 ? "it is" : "they are"}: the same
              values are set there already.
            </Notice>
          )}
          {summary.groups.length > 0 && (
            <ChangeList
              items={summary.groups.slice(0, GROUPS_SHOWN).map((group) => ({
                after: agentValueText(group.path, group.after),
                before: agentValueText(group.path, group.before),
                id: JSON.stringify([group.path, group.before]),
                name: settingName(group.path),
                servers: <ServerCount ids={group.clientIds} />,
              }))}
              label="Changes"
            />
          )}
          {summary.groups.length > GROUPS_SHOWN && (
            <p className="muted">
              {summary.groups.length - GROUPS_SHOWN} more changes of the same
              kind.
            </p>
          )}
          <Field
            hint="Shown beside the saved settings and in Activity"
            label="Note"
            optional
          >
            <TextInput
              maxLength={512}
              onChange={(event) => flow.setNote(event.target.value)}
              placeholder={review.change.reason ?? undefined}
              value={flow.note}
            />
          </Field>
          <Disclosure label="Technical details">
            <Facts
              items={[
                {
                  label: "Servers",
                  value: (
                    <span className="code cfgWrap">
                      {review.change.expression}
                    </span>
                  ),
                },
                {
                  label: "Review",
                  value: (
                    <CopyValue
                      label="review hash"
                      value={review.preview.preview_hash}
                    />
                  ),
                },
              ]}
            />
            <CodeBlock>{review.change.patch}</CodeBlock>
          </Disclosure>
        </>
      )}
    </ConfirmationPrompt>
  );
}

const NAMES_SHOWN = 4;

function ServerNameList({ ids }: { ids: readonly string[] }) {
  return (
    <>
      {ids.slice(0, NAMES_SHOWN).map((id, index) => (
        <Fragment key={id}>
          {index > 0 && ", "}
          <ServerLink id={id} tab="configuration" />
        </Fragment>
      ))}
      {ids.length > NAMES_SHOWN && ` and ${ids.length - NAMES_SHOWN} more`}
    </>
  );
}

/** Why the change could not be reviewed, and which servers are the reason. */
export function BulkChangeProblem({
  clientIds,
  flow,
  onLeaveOut,
}: {
  /** The servers the choice matches right now. */
  clientIds: readonly string[];
  flow: BulkChangeFlow;
  onLeaveOut: (clientIds: string[]) => void;
}) {
  const { blockers, error } = flow;
  if (!error) return null;
  // When every server refuses, the change itself is the reason.
  if (blockers && blockers.length > 0 && blockers.length < clientIds.length) {
    const reasons = new Map<string, string[]>();
    for (const { clientId, reason } of blockers) {
      reasons.set(reason, [...(reasons.get(reason) ?? []), clientId]);
    }
    return (
      <Notice
        action={
          <Button
            onClick={() =>
              onLeaveOut(blockers.map((blocker) => blocker.clientId))
            }
            size="sm"
          >
            Go on without {blockers.length === 1 ? "it" : "them"}
          </Button>
        }
        title={`${serverCount(blockers.length)} ${blockers.length === 1 ? "blocks" : "block"} this change`}
        tone="bad"
      >
        {[...reasons].map(([reason, ids]) => (
          <span className="cfgReason" key={reason}>
            <ServerNameList ids={ids} />: {reason}
          </span>
        ))}
      </Notice>
    );
  }
  return (
    <Notice
      action={
        error.blocked &&
        !blockers &&
        clientIds.length > 1 && (
          <Button
            busy={flow.searching}
            onClick={() => void flow.searchBlockers(clientIds)}
            size="sm"
          >
            Find the server
          </Button>
        )
      }
      title="The change cannot be reviewed"
      tone="bad"
    >
      {error.text}
    </Notice>
  );
}
