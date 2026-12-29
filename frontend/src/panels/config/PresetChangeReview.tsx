import { ConfirmationPrompt } from "../../components/ConfirmationPrompt";
import { useServers } from "../../console/navigation";
import { serverCount } from "../../runTargets";
import { CopyValue, Facts, Notice } from "../../ui/display";
import { Disclosure } from "../../ui/page";
import { ChangeList, type ChangeListItem } from "./ChangeList";
import { behaviorLabel } from "./presetDefinitions";
import { ServerCount } from "./ServerCount";
import {
  sameChoice,
  type PresetChangeFlow,
  type PresetReview,
} from "./usePresetChange";

/** Which servers change from which preset to which, before it happens. */
export function PresetChangeReview({ flow }: { flow: PresetChangeFlow }) {
  const { name } = useServers();
  const { review } = flow;
  const ids =
    review?.preview.targets
      .filter((target) => review.again || !sameChoice(target))
      .map((target) => target.client_id) ?? [];
  const where = ids.length === 1 ? name(ids[0]) : serverCount(ids.length);
  const preset = review?.preview.preset?.name;
  const unchanged = review?.preview.targets.filter(sameChoice) ?? [];
  return (
    <ConfirmationPrompt
      confirmLabel={
        review?.again
          ? "Send again"
          : ids.length === 1
            ? "Change preset"
            : `Change ${where}`
      }
      error={flow.applyError}
      onCancel={flow.close}
      onConfirm={() => void flow.apply()}
      open={review !== null}
      pending={flow.applying}
      size="lg"
      title={
        review?.again
          ? `Send the settings to ${where} again?`
          : preset
            ? `Use "${preset}" on ${where}?`
            : `Go back to the default on ${where}?`
      }
    >
      {review && (
        <>
          <ChangeList
            items={presetGroups(review)}
            label={`${behaviorLabel(review.request.behavior)}, changes`}
          />
          {unchanged.length > 0 && !review.again && (
            <Notice tone="info">
              <ServerCount ids={unchanged.map((target) => target.client_id)} />{" "}
              {unchanged.length === 1 ? "already uses" : "already use"} it as
              the saved preset.
            </Notice>
          )}
          {review.again && (
            <Notice tone="info">
              The control plane checks the saved settings again and retries any
              failed delivery.
            </Notice>
          )}
          <Disclosure label="Technical details">
            <Facts
              items={[
                Boolean(review.request.selector_expression) && {
                  label: "Server expression",
                  value: (
                    <span className="code">
                      {review.request.selector_expression}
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
          </Disclosure>
        </>
      )}
    </ConfirmationPrompt>
  );
}

function presetGroups({ again, preview }: PresetReview): ChangeListItem[] {
  const groups = new Map<
    string,
    { after: string; before: string; ids: string[] }
  >();
  for (const target of preview.targets) {
    if (!again && sameChoice(target)) continue;
    const key = `${target.before_preset_id}:${target.before_origin}`;
    const group = groups.get(key);
    if (group) group.ids.push(target.client_id);
    else {
      groups.set(key, {
        after: presetText(target.after_preset_name, target.after_origin),
        before: presetText(target.before_preset_name, target.before_origin),
        ids: [target.client_id],
      });
    }
  }
  return [...groups].map(([id, group]) => ({
    after: group.after,
    before: group.before,
    id,
    name: behaviorLabel(preview.behavior),
    servers: <ServerCount ids={group.ids} />,
  }));
}

function presetText(
  name: string,
  origin: "explicit_override" | "system_default",
): string {
  return origin === "system_default" ? `${name} (default)` : name;
}
