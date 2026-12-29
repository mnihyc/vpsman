import { useMemo, useRef } from "react";
import { ConfirmationPrompt } from "../../../components/ConfirmationPrompt";
import { useServers } from "../../../console/navigation";
import { Facts } from "../../../ui/display";
import { Disclosure } from "../../../ui/page";
import { changedLines } from "../describeTunnel";
import { saveLabel } from "../editor/TunnelReview";
import { SettingChanges } from "../SettingChanges";
import { useSettingNames } from "../useSettingNames";
import { describedRequest, forwardLines } from "./describeForward";
import type { ForwardEditorState, ForwardReviewState } from "./useForwardEditor";

/** Shows the exact rule once more before a server gets it. */
export function ForwardReview({ editor }: { editor: ForwardEditorState }) {
  const { byId, name } = useServers();
  const names = useSettingNames();
  const { editing, refusal } = editor;
  // The dialog keeps its words while it closes.
  const last = useRef<ForwardReviewState | null>(null);
  if (editor.review) last.current = editor.review;
  const review = last.current;
  const lines = useMemo(() => {
    if (!review) return null;
    const after = forwardLines(
      describedRequest(review.request, review.clientId),
      names,
    );
    return {
      after,
      changes: editing
        ? changedLines(
            forwardLines({ ...editing, pool: editing.pool ?? null }, names),
            after,
          )
        : [],
    };
  }, [editing, names, review]);
  if (!review || !lines) return null;
  const { request } = review;
  const server = name(review.clientId);
  const offline = byId.get(review.clientId)?.status !== "online";
  const turnsOff = editing?.enabled && !request.enabled;
  const byScript =
    request.mode === "custom_adapter" || editing?.mode === "custom_adapter";
  const replacesScript =
    editing !== null &&
    byScript &&
    (editing.mode !== request.mode ||
      editing.adapter_definition_id !== request.adapter_definition_id);
  const all = (
    <Facts
      items={lines.after.map((line) => ({
        label: line.label,
        value: <span className="netMultiline">{line.value}</span>,
      }))}
    />
  );
  return (
    <ConfirmationPrompt
      confirmLabel={saveLabel(
        editing !== null,
        editing?.enabled ?? false,
        request.enabled,
      )}
      detail={
        <>
          {offline && (
            <p>
              <strong>{server} is not connected</strong> and will get this when
              it is back.
            </p>
          )}
          <p>
            {turnsOff
              ? `${server} stops forwarding new connections, open ones may go on. The rule stays saved here.`
              : `${server} gets the rule now. New connections to ${request.mappings.length > 1 || (request.pool?.incoming.length ?? 0) > 1 ? "these ports follow" : "this port follow"} it, even if Docker or the system forwards the port too.`}
          </p>
          {byScript && (
            <p>
              {replacesScript
                ? "What was set up before is removed first. The new rule is applied even if that fails, so look at the job if something is left over."
                : "Your script runs on the server, and its status command has to confirm the result."}
            </p>
          )}
        </>
      }
      error={refusal?.message}
      onCancel={editor.closeReview}
      onConfirm={editor.save}
      open={editor.review !== null}
      pending={editor.saving}
      size="lg"
      title={
        editing
          ? turnsOff
            ? `Save ${editing.name} and turn it off?`
            : `Save the changes to ${editing.name}?`
          : `Create ${request.name} and turn it on?`
      }
      tone={turnsOff ? "danger" : "normal"}
    >
      {editing ? (
        <>
          <SettingChanges changes={lines.changes} />
          <Disclosure label="All settings">{all}</Disclosure>
        </>
      ) : (
        all
      )}
    </ConfirmationPrompt>
  );
}
