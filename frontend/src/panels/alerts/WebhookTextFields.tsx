import type { EditorView } from "codemirror";
import { useRef } from "react";
import { ExpressionCodeEditor } from "../../components/ExpressionCodeEditor";
import { Segmented } from "../../ui/controls";
import { Disclosure } from "../../ui/page";
import { useLastOf } from "../../useLastOf";
import { DEFAULT_WEBHOOK_BODY_TEMPLATE } from "../../webhookTemplate";
import { FormRow } from "./FormRow";
import { insertInEditor, InsertMenu } from "./InsertMenu";
import {
  messageKind,
  ownTextStart,
  textValues,
  type MessageKind,
} from "./messageText";
import type { WebhookTopic } from "./webhookFilter";

const KINDS: ReadonlyArray<{ label: string; value: MessageKind }> = [
  { label: "Standard", value: "standard" },
  { label: "Short", value: "short" },
  { label: "Own text", value: "own" },
];

/** The text a webhook sends. The data of the event is always sent with it. */
export function WebhookTextFields({
  name,
  onChange,
  problem,
  template,
  topic,
}: {
  /** The name of the webhook, which is all the short text says. */
  name: string;
  onChange: (template: string) => void;
  problem: string | undefined;
  template: string;
  topic: WebhookTopic;
}) {
  const editor = useRef<EditorView | null>(null);
  const kind = messageKind(template);
  // Someone who only looks at the other texts gets their own one back.
  const lastOf = useLastOf(template, kind);

  return (
    <FormRow
      action={
        kind === "own" && (
          <InsertMenu
            items={textValues(topic)}
            onInsert={(text) => insertInEditor(editor.current, text)}
          />
        )
      }
      error={problem}
      hint={
        kind === "standard"
          ? "Says what happened, to which servers, when, and because of which rule."
          : kind === "short" &&
            `One line: "${name.trim() || "Name of this webhook"} matched 2 VPSs".`
      }
      label="Message"
    >
      <Segmented
        label="Message"
        onChange={(next) => {
          if (next === kind) return;
          onChange(
            next === "standard"
              ? DEFAULT_WEBHOOK_BODY_TEMPLATE
              : next === "short"
                ? ""
                : (lastOf(next) ?? ownTextStart(topic)),
          );
        }}
        options={KINDS}
        value={kind}
      />
      {kind === "own" && (
        <div className="alertText">
          <ExpressionCodeEditor
            ariaLabel="Message text"
            editorRef={editor}
            invalid={Boolean(problem)}
            mode="plain"
            onChange={onChange}
            value={template}
          />
          <Disclosure label="How to write it">
            <TextHelp />
          </Disclosure>
        </div>
      )}
    </FormRow>
  );
}

function TextHelp() {
  return (
    <div className="expressionEditorHelp">
      <p>
        Values stand in braces, for example <code>{"{alert.title}"}</code>. A
        value that an event does not have stays empty.
      </p>
      <p>
        Text for some events only:{" "}
        <code>[if alert.triggered]…[elseif alert.resolved]…[else]…[endif]</code>.
        Repeat a part:{" "}
        <code>[for vps in matched_vps]{"{vps.display_name}"}[endfor]</code>.
      </p>
      <p>
        Lists and long texts can be shortened:{" "}
        <code>{'{matched_vps.map(vps.display_name).join(", ")}'}</code>,{" "}
        <code>.first</code>, <code>.last</code>, <code>.length</code>,{" "}
        <code>{'.split("\\n")'}</code>, <code>.substr(0,200)</code>.
      </p>
      <p>
        Job output: <code>{"{job.output.stdout}"}</code> and{" "}
        <code>{"{job.output.stderr}"}</code>. For a whole job they hold the output
        of every server, so name one: <code>{"{job.output.stdout.v-123}"}</code>.
      </p>
      <p>
        A value is cut after 4 KiB, the whole message after 16 KiB.{" "}
        <code>{"{# note #}"}</code> is a note that is not sent.
      </p>
    </div>
  );
}
