import { useNavigation, useServers } from "../../../console/navigation";
import { useDiscard } from "../../../hooks/useDiscard";
import { useQueryParams } from "../../../monitoring/queryState";
import type { TunnelPlanRecord } from "../../../types";
import { Button } from "../../../ui/controls";
import { Notice, toast } from "../../../ui/display";
import { SaveBar, Section, usePageHeading } from "../../../ui/page";
import { FormNotice } from "../../../ui/FormNotice";
import { plural } from "../networkText";
import { undeliveredText } from "../tunnelActions";
import { useNetworkAccess } from "../useNetworkAccess";
import { AddressFields } from "./AddressFields";
import { CommandFields } from "./CommandFields";
import { PathFields } from "./PathFields";
import { RoutingFields } from "./RoutingFields";
import { RunFields } from "./RunFields";
import { ServerPreview } from "./ServerPreview";
import { SpeedFields } from "./SpeedFields";
import { StartFields } from "./StartFields";
import { saveLabel, TunnelReview } from "./TunnelReview";
import { TypeFields } from "./TypeFields";
import { useTunnelEditor } from "./useTunnelEditor";

/**
 * Creates or changes a tunnel. Two servers and a type are enough for most;
 * everything else is filled in, and in view to be checked or changed.
 */
export function TunnelEditor({
  plan = null,
}: {
  /** The tunnel to change, as it was when the editor opened. */
  plan?: TunnelPlanRecord | null;
}) {
  // Already chosen when the editor is opened from a server.
  const [params] = useQueryParams();
  const { go, href, leave } = useNavigation();
  const { name } = useServers();
  const { writeReason } = useNetworkAccess();
  const close = () =>
    leave("Network", "tunnel_plans", { item: plan?.id ?? null });
  const editor = useTunnelEditor({
    firstServer: params.get("server"),
    onSaved: ({ plan: saved, sync }) => {
      const missed = undeliveredText(sync, name);
      const done = plan ? "Tunnel saved" : "Tunnel created";
      toast(
        missed
          ? {
              detail: missed,
              title: `${done}, but not sent to every server`,
              tone: "warn",
            }
          : { title: done },
      );
      if (plan) close();
      else {
        go("Network", "tunnel_plans", {
          force: true,
          item: saved.id,
          replace: true,
        });
      }
    },
    plan,
  });
  const discard = useDiscard({
    dirty: editor.dirty,
    title: plan ? "Discard your changes?" : "Discard this tunnel?",
    unsaved: plan
      ? `Your changes to ${plan.name} have not been saved.`
      : "The new tunnel has not been saved.",
  });
  usePageHeading(
    plan
      ? {
          parent: {
            href: href("Network", "tunnel_plans", { item: plan.id }),
            label: plan.name,
          },
          title: "Edit",
        }
      : {
          parent: { href: href("Network", "tunnel_plans"), label: "Tunnels" },
          title: "New tunnel",
        },
  );
  const isOn = plan?.enabled ?? false;
  const count = editor.problems.length;
  const saveButton = (enabled: boolean, primary: boolean) => (
    <Button
      disabledReason={
        writeReason ??
        (editor.unchanged(enabled) ? "Nothing has changed" : null)
      }
      onClick={() => editor.startReview(enabled)}
      variant={primary ? "primary" : "default"}
    >
      {saveLabel(plan !== null, isOn, enabled)}
    </Button>
  );

  return (
    <>
      {editor.outdated && (
        <div className="netNotices">
          <Notice
            title="Someone else changed this tunnel while you were editing"
            tone="warn"
          >
            Saving will be refused, so that their change is not lost. Note what
            you need from here, then open the editor again.
          </Notice>
        </div>
      )}
      <form
        className="netEditor pageFill"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!writeReason && !editor.unchanged(isOn || !plan)) {
            editor.startReview(isOn || !plan);
          }
        }}
      >
        <Section>
          <StartFields editor={editor} />
          <div className="netParts">
            <div>
              <PathFields editor={editor} />
              <AddressFields editor={editor} />
              <TypeFields editor={editor} />
            </div>
            <div>
              <RunFields editor={editor} />
            </div>
            <div>
              <SpeedFields editor={editor} />
            </div>
            <div>
              <RoutingFields editor={editor} />
            </div>
          </div>
          <div>
            <CommandFields editor={editor} />
            <ServerPreview editor={editor} />
          </div>
          {editor.refusal && !editor.review && !editor.refusal.field && (
            <FormNotice title="Not saved" tone="bad">
              {editor.refusal.message}
            </FormNotice>
          )}
        </Section>
        {/* Lets Enter in a text field go on, like every other form. */}
        <button hidden type="submit" />
        <SaveBar
          message={
            count > 0
              ? `${plural(count, "field")} ${count === 1 ? "needs" : "need"} a look`
              : editor.dirty
                ? "Not saved yet"
                : ""
          }
          open
        >
          <Button onClick={() => void discard(close)}>Cancel</Button>
          {saveButton(false, false)}
          {saveButton(true, true)}
        </SaveBar>
      </form>
      <TunnelReview editor={editor} />
    </>
  );
}
