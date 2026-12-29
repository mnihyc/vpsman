import { useMemo, useRef } from "react";
import { ConfirmationPrompt } from "../../../components/ConfirmationPrompt";
import { useServers } from "../../../console/navigation";
import { Facts } from "../../../ui/display";
import { Disclosure } from "../../../ui/page";
import { changedSettings, describeTunnel } from "../describeTunnel";
import { SettingChanges } from "../SettingChanges";
import { useSettingNames } from "../useSettingNames";
import type { TunnelEditorState, TunnelReviewState } from "./useTunnelEditor";

/** Shows the exact request once more, what changes first, then everything. */
export function TunnelReview({ editor }: { editor: TunnelEditorState }) {
  const { byId, name } = useServers();
  const names = useSettingNames();
  const { plan, refusal, save, saving } = editor;
  // The dialog keeps its words while it closes.
  const last = useRef<TunnelReviewState | null>(null);
  if (editor.review) last.current = editor.review;
  const request = last.current?.request ?? null;
  const groups = useMemo(() => {
    if (!request) return null;
    const after = describeTunnel(request, names);
    return {
      after,
      changes: plan ? changedSettings(describeTunnel(plan.input, names), after) : [],
    };
  }, [names, plan, request]);
  if (!request || !groups) return null;
  const servers = [request.left_client_id, request.right_client_id];
  const offline = servers.filter((id) => byId.get(id)?.status !== "online");
  const both = servers.map(name).join(" and ");
  const moved =
    plan !== null &&
    (plan.left_client_id !== request.left_client_id ||
      plan.right_client_id !== request.right_client_id);
  const turnsOff = plan?.enabled && !request.enabled;
  const all = (
    <div className="netSettings">
      {groups.after.map((group) => (
        <div key={group.id}>
          <h3>{group.title}</h3>
          <Facts
            items={group.lines.map((line) => ({
              label: line.label,
              value: line.value,
            }))}
          />
        </div>
      ))}
    </div>
  );
  return (
    <ConfirmationPrompt
      confirmLabel={saveLabel(plan !== null, plan?.enabled ?? false, request.enabled)}
      detail={
        <>
          {request.enabled && offline.length > 0 && (
            <p>
              <strong>
                {offline.map(name).join(" and ")}{" "}
                {offline.length === 1 ? "is" : "are"} not connected
              </strong>{" "}
              and will get this when {offline.length === 1 ? "it is" : "they are"}{" "}
              back.
            </p>
          )}
          <p>
            {request.enabled
              ? plan?.enabled
                ? `${both} get the new settings now. The tunnel may drop for a moment.`
                : `${both} set the tunnel up now.`
              : turnsOff
                ? `The tunnel is removed from ${both} and traffic through it stops. The settings are kept.`
                : "Nothing changes on the servers until you turn the tunnel on."}
          </p>
          {moved && (
            <p>
              With another server, this counts as a new tunnel: its test results
              start again.
            </p>
          )}
        </>
      }
      error={refusal?.message}
      onCancel={editor.closeReview}
      onConfirm={save}
      open={editor.review !== null}
      pending={saving}
      size={plan ? "lg" : "xl"}
      title={
        plan
          ? turnsOff
            ? `Save ${plan.name} and turn it off?`
            : `Save the changes to ${plan.name}?`
          : request.enabled
            ? `Create ${request.name} and turn it on?`
            : `Create ${request.name}, turned off?`
      }
      tone={turnsOff ? "danger" : "normal"}
    >
      {plan ? (
        <>
          <SettingChanges changes={groups.changes} />
          <Disclosure label="All settings">{all}</Disclosure>
        </>
      ) : (
        all
      )}
    </ConfirmationPrompt>
  );
}

/** The same words on the button in the form and in the review. */
export function saveLabel(
  exists: boolean,
  isOn: boolean,
  willBeOn: boolean,
): string {
  if (!exists) return willBeOn ? "Create and turn on" : "Save turned off";
  if (isOn) return willBeOn ? "Save and apply" : "Save and turn off";
  return willBeOn ? "Save and turn on" : "Save";
}
