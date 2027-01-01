import { NumberedTextarea } from "../../../components/NumberedTextarea";
import { HOOK_ORDER, type TunnelHookDraft } from "../../../tunnelAdvanced";
import { TUNNEL_SIDES } from "../../../tunnelEnds";
import type { TunnelEndpointSide } from "../../../types";
import { Field } from "../../../ui/controls";
import { Disclosure } from "../../../ui/page";
import { CommandLimits } from "../CommandLimits";
import { hookLabel } from "../describeTunnel";
import { plural } from "../networkText";
import { commandCounts } from "./commandCounts";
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
  const { hooks, interfaces, routes } = commandCounts(form);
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

/** What each server runs, both of them in view. */
function Hooks({ editor }: { editor: TunnelEditorState }) {
  return (
    <>
      <p className="muted">
        One argument per line, the full path of the program first. No shell is
        involved. The commands run when the tunnel really starts or stops, not
        at every check. If one before a step fails, the step does not happen.
      </p>
      <div className="netEditorPair">
        {TUNNEL_SIDES.map((side) => (
          <ServerHooks editor={editor} key={side} side={side} />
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

function ServerHooks({
  editor,
  side,
}: {
  editor: TunnelEditorState;
  side: TunnelEndpointSide;
}) {
  const { change, form, names, problemAt } = editor;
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
    <div className="netForm">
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
            <CommandLimits
              command={`${hookLabel(hook)} on ${names[side]}`}
              onOutputChange={(output) => changeHook(hook, { output })}
              onTimeoutChange={(timeout) => changeHook(hook, { timeout })}
              output={hooks[hook].output}
              timeout={hooks[hook].timeout}
            />
          )}
        </div>
      ))}
    </div>
  );
}
