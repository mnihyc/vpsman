import { NumberedTextarea } from "../../../components/NumberedTextarea";
import {
  FOU_TUNNEL_KIND_DETAILS,
  FOU_TUNNEL_KINDS,
} from "../../../topologyRuntime";
import { otherSide, TUNNEL_SIDES } from "../../../tunnelEnds";
import { Field } from "../../../ui/controls";
import { wireguardFixedText } from "../describeTunnel";
import { asLabel } from "../networkText";
import { DraftInput, DraftSelect, EditorFold } from "./EditorParts";
import { fieldId, type TunnelEditorState } from "./useTunnelEditor";

/** Settings that only one type of tunnel has. */
export function TypeFields({ editor }: { editor: TunnelEditorState }) {
  const { form } = editor;
  const builtin = form.runtimeManager === "agent_builtin";
  if (form.kind === "wireguard" && builtin) {
    return <WireguardFields editor={editor} />;
  }
  if (form.kind === "openvpn" && builtin) {
    return <OpenvpnFields editor={editor} />;
  }
  if (form.kind === "fou" && form.runtimeManager !== "external_observed") {
    return <FouFields editor={editor} />;
  }
  return null;
}

function WireguardFields({ editor }: { editor: TunnelEditorState }) {
  const { form, names } = editor;
  const ports = [form.wireguardLeftListenPort, form.wireguardRightListenPort];
  return (
    <EditorFold
      editor={editor}
      section="type"
      summary={`UDP ${ports[0] === ports[1] ? `${ports[0]} on both` : ports.join(" and ")}${form.wireguardEndpointMode === "both" ? "" : `, only ${names[form.wireguardEndpointMode]} has a fixed address`}`}
      title="WireGuard"
    >
      <div className="netForm">
        <DraftSelect
          editor={editor}
          field="wireguardEndpointMode"
          help="A server without a fixed address, for example behind NAT, has to connect first. The other one learns its address from that."
          label="Which server has a fixed address?"
        >
          {(["both", ...TUNNEL_SIDES] as const).map((mode) => (
            <option key={mode} value={mode}>
              {wireguardFixedText(mode, names)}
            </option>
          ))}
        </DraftSelect>
        <div className="netEditorPair">
          {(["Left", "Right"] as const).map((suffix) => {
            const server = names[suffix === "Left" ? "left" : "right"];
            return (
              <div className="netForm" key={suffix}>
                <DraftInput
                  editor={editor}
                  field={`wireguard${suffix}ListenPort`}
                  inputMode="numeric"
                  label={`UDP port on ${server}`}
                />
                <DraftInput
                  editor={editor}
                  field={`wireguard${suffix}KeepaliveSecs`}
                  help="Keeps the way open through NAT and firewalls. 25 suits most of them, 0 switches it off."
                  inputMode="numeric"
                  label={asLabel(`${server} sends a keepalive every`)}
                  unit="s"
                />
              </div>
            );
          })}
        </div>
      </div>
    </EditorFold>
  );
}

function OpenvpnFields({ editor }: { editor: TunnelEditorState }) {
  const { change, form, names } = editor;
  const listener = form.openvpnListenerSide;
  return (
    <EditorFold
      editor={editor}
      section="type"
      summary={asLabel(
        `${names[otherSide(listener)]} connects to ${names[listener]} on ${form.openvpnTransport.toUpperCase()} ${form.openvpnPort}`,
      )}
      title="OpenVPN"
    >
      <div className="netForm">
        <div className="netEditorAddress">
          <DraftSelect
            editor={editor}
            field="openvpnListenerSide"
            help="The other server connects to it, so this one has to be reachable."
            label="Which server listens?"
          >
            {TUNNEL_SIDES.map((side) => (
              <option key={side} value={side}>
                {asLabel(names[side])}
              </option>
            ))}
          </DraftSelect>
          <DraftSelect
            editor={editor}
            field="openvpnTransport"
            help="UDP is faster. Use TCP only where UDP does not get through."
            label="Over"
          >
            <option value="udp">UDP</option>
            <option value="tcp">TCP</option>
          </DraftSelect>
          <DraftInput
            editor={editor}
            field="openvpnPort"
            inputMode="numeric"
            label="Port"
          />
        </div>
        <div className="netEditorPair">
          {TUNNEL_SIDES.map((side) => (
            <Field
              hint="Replaces the built-in tuning. Identity, keys, addresses and routes stay with vpsman."
              key={side}
              label={`Extra OpenVPN lines on ${names[side]}`}
              optional
            >
              <NumberedTextarea
                id={fieldId(`openvpnExtra.${side}`)}
                onChange={(event) =>
                  change({
                    advanced: {
                      ...form.advanced,
                      [side]: {
                        ...form.advanced[side],
                        configOverride: event.target.value,
                      },
                    },
                  })
                }
                placeholder={"ping 15\nping-restart 90"}
                rows={3}
                spellCheck={false}
                value={form.advanced[side].configOverride}
              />
            </Field>
          ))}
        </div>
      </div>
    </EditorFold>
  );
}

function FouFields({ editor }: { editor: TunnelEditorState }) {
  const { form } = editor;
  return (
    <EditorFold
      editor={editor}
      section="type"
      summary={`${form.fouTunnelKind.toUpperCase()} inside UDP ${form.fouPort}`}
      title="FOU"
    >
      <div className="netEditorAddress">
        <DraftSelect
          editor={editor}
          field="fouTunnelKind"
          hint={`IP protocol ${FOU_TUNNEL_KIND_DETAILS[form.fouTunnelKind].ip_protocol}`}
          label="Packs"
        >
          {FOU_TUNNEL_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {kind.toUpperCase()}
            </option>
          ))}
        </DraftSelect>
        <DraftInput
          editor={editor}
          field="fouPort"
          inputMode="numeric"
          label="Both receive on UDP port"
        />
        <DraftInput
          editor={editor}
          field="fouPeerPort"
          help="Usually the same port. It differs when a NAT in between changes it."
          inputMode="numeric"
          label="Both send to UDP port"
        />
      </div>
    </EditorFold>
  );
}
