import { useState } from "react";
import { NumberedTextarea } from "../../../components/NumberedTextarea";
import { HOOK_ORDER, type TunnelHookDraft } from "../../../tunnelAdvanced";
import { TUNNEL_SIDES } from "../../../tunnelEnds";
import type { TunnelEndpointSide } from "../../../types";
import { Field, Segmented, TextInput } from "../../../ui/controls";
import { Disclosure } from "../../../ui/page";
import { hookLabel } from "../describeTunnel";
import { asLabel, plural } from "../networkText";
import { DraftLines, EditorFold } from "./EditorParts";
import { hookField } from "./tunnelProblems";
import { fieldId, type TunnelEditorState } from "./useTunnelEditor";

type Hook = (typeof HOOK_ORDER)[number];

const HOOK_WORDS = [
  "{interface}",
  "{plan}",
  "{kind}",
  "{local_client_id}",
  "{peer_client_id}",
  "{local_underlay}",
  "{remote_underlay}",
  "{local_address}",
  "{remote_address}",
  "{prefix_len}",
  "{local_ipv4}",
  "{remote_ipv4}",
  "{prefix_len_ipv4}",
  "{local_ipv6}",
  "{remote_ipv6}",
  "{prefix_len_ipv6}",
  "{fou_port}",
  "{fou_peer_port}",
  "{fou_ipproto}",
  "{egress_kbps}",
  "{ingress_kbps}",
  "{burst_kb}",
];

/** Rare extras of tunnels that vpsman runs itself. */
export function CommandFields({ editor }: { editor: TunnelEditorState }) {
  const { form } = editor;
  if (form.runtimeManager !== "agent_builtin") return null;
  const count = (text: string) =>
    text.split("\n").filter((line) => line.trim()).length;
  const hooks = TUNNEL_SIDES.flatMap((side) =>
    HOOK_ORDER.filter((hook) => form.advanced[side].hooks[hook].argv.trim()),
  ).length;
  const routes = count(form.routes) + count(form.staleRoutes);
  const interfaces = count(form.desiredInterfaces) + count(form.staleInterfaces);
  return (
    <EditorFold
      editor={editor}
      section="commands"
      summary={
        [
          hooks > 0 && plural(hooks, "command"),
          routes > 0 && plural(routes, "route"),
          interfaces > 0 && plural(interfaces, "interface"),
        ]
          .filter(Boolean)
          .join(", ") || "None"
      }
      title="Commands and routes"
    >
      <div className="netForm">
        <Hooks editor={editor} />
        <p className="muted">
          Routes and interfaces apply to both servers. Only what you list as
          left over is ever removed.
        </p>
        <div className="netEditorPair">
          <DraftLines
            editor={editor}
            field="routes"
            hint="One per line: network, via=address, dev=interface, metric=number"
            label="Routes to set"
            placeholder="10.0.0.0/24, via=10.255.0.1"
          />
          <DraftLines
            editor={editor}
            field="staleRoutes"
            hint="One per line, written like the routes to set"
            label="Routes left over, to remove"
            placeholder="10.0.0.0/24, dev=tun0"
          />
          <DraftLines
            editor={editor}
            field="desiredInterfaces"
            hint="One per line. The tunnel's own interface is always included."
            label="Other interfaces that must exist"
          />
          <DraftLines
            editor={editor}
            field="staleInterfaces"
            hint="One per line"
            label="Interfaces left over, to remove"
          />
        </div>
      </div>
    </EditorFold>
  );
}

function Hooks({ editor }: { editor: TunnelEditorState }) {
  const { change, form, names, problemAt } = editor;
  const wrongSide = TUNNEL_SIDES.find((side) =>
    HOOK_ORDER.some((hook) => problemAt(hookField(side, hook))),
  );
  const [chosen, setChosen] = useState<TunnelEndpointSide>("left");
  // A problem on the other server would otherwise stay out of sight.
  const sideIsFine = !HOOK_ORDER.some((hook) =>
    problemAt(hookField(chosen, hook)),
  );
  const side = wrongSide && sideIsFine ? wrongSide : chosen;
  const hooks = form.advanced[side].hooks;
  const changeHook = (hook: Hook, patch: Partial<TunnelHookDraft>) =>
    change({
      advanced: {
        ...form.advanced,
        [side]: {
          ...form.advanced[side],
          hooks: { ...hooks, [hook]: { ...hooks[hook], ...patch } },
        },
      },
    });
  return (
    <>
      <div className="netEditorLine">
        <Segmented
          label="Commands on"
          onChange={setChosen}
          options={TUNNEL_SIDES.map((option) => ({
            count:
              HOOK_ORDER.filter((hook) =>
                form.advanced[option].hooks[hook].argv.trim(),
              ).length || undefined,
            label: asLabel(names[option]),
            value: option,
          }))}
          value={side}
        />
      </div>
      <p className="muted">
        One argument per line, the full path of the program first. No shell is
        involved. The commands run when the tunnel really starts or stops, not
        at every check. If one before a step fails, the step does not happen.
      </p>
      <div className="netEditorPair">
        {HOOK_ORDER.map((hook) => (
          <div className="netCommand" key={hook}>
            <Field
              error={problemAt(hookField(side, hook))}
              label={`${hookLabel(hook)} on ${names[side]}`}
              optional
            >
              <NumberedTextarea
                id={fieldId(hookField(side, hook))}
                onChange={(event) =>
                  changeHook(hook, { argv: event.target.value })
                }
                placeholder={"/full/path/to/program\n{interface}"}
                rows={3}
                spellCheck={false}
                value={hooks[hook].argv}
              />
            </Field>
            {hooks[hook].argv.trim() && (
              <Disclosure
                label="Limits"
                summary={`${hooks[hook].timeout.trim() || 10} s, ${Number(hooks[hook].output.trim() || 16_384).toLocaleString()} bytes of output`}
              >
                <div className="netPairFields">
                  <Field label="Time limit">
                    <TextInput
                      inputMode="numeric"
                      onChange={(event) =>
                        changeHook(hook, { timeout: event.target.value })
                      }
                      placeholder="10"
                      unit="s"
                      value={hooks[hook].timeout}
                    />
                  </Field>
                  <Field label="Output kept">
                    <TextInput
                      inputMode="numeric"
                      onChange={(event) =>
                        changeHook(hook, { output: event.target.value })
                      }
                      placeholder="16384"
                      unit="bytes"
                      value={hooks[hook].output}
                    />
                  </Field>
                </div>
              </Disclosure>
            )}
          </div>
        ))}
      </div>
      <Disclosure
        label="Words that vpsman fills in"
        summary={HOOK_WORDS.slice(0, 2).join(", ")}
      >
        <p className="muted">
          {HOOK_WORDS.map((word) => (
            <code className="netWord" key={word}>
              {word}
            </code>
          ))}
        </p>
      </Disclosure>
    </>
  );
}
