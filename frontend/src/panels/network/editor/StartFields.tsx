import type { TunnelKind } from "../../../types";
import { TUNNEL_KIND_LABELS } from "../networkText";
import { DraftInput, DraftSelect, DraftServer } from "./EditorParts";
import type { TunnelEditorState } from "./useTunnelEditor";

/** The first question about a type is whether others can read the traffic. */
const KIND_GROUPS: ReadonlyArray<{ kinds: TunnelKind[]; label: string }> = [
  { kinds: ["wireguard", "openvpn"], label: "Encrypted" },
  { kinds: ["gre", "gre6", "ipip", "sit", "fou"], label: "Not encrypted" },
  {
    kinds: ["tun_tap", "custom"],
    label: "Run by your own script, or only watched",
  },
];

const KIND_HINTS: Record<TunnelKind, string> = {
  custom: "Any other interface that your own script creates, or that you only watch.",
  fou: "Packed into UDP, for networks that block other kinds of tunnels.",
  gre: "Carries IPv4 and IPv6. The servers reach each other over IPv4.",
  gre6: "Carries IPv4 and IPv6. The servers reach each other over IPv6.",
  ipip: "Carries only IPv4. The servers reach each other over IPv4.",
  openvpn: "Can run over TCP where UDP is blocked.",
  sit: "Carries only IPv6. The servers reach each other over IPv4.",
  tun_tap: "An interface that your own script creates, or that you only watch.",
  wireguard: "Fast. Uses one UDP port on each server.",
};

/** What every tunnel needs. For most, this is all there is to fill in. */
export function StartFields({ editor }: { editor: TunnelEditorState }) {
  const { form } = editor;
  const waiting =
    form.leftClientId && form.rightClientId
      ? undefined
      : "Filled in once both servers are chosen";
  return (
    <div className="netEditorStart">
      <DraftServer
        editor={editor}
        field="leftClientId"
        label="First server"
        other={form.rightClientId}
      />
      <DraftServer
        editor={editor}
        field="rightClientId"
        label="Second server"
        other={form.leftClientId}
      />
      <DraftSelect
        editor={editor}
        field="kind"
        hint={KIND_HINTS[form.kind]}
        label="Type"
      >
        {KIND_GROUPS.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.kinds.map((kind) => (
              <option key={kind} value={kind}>
                {TUNNEL_KIND_LABELS[kind]}
              </option>
            ))}
          </optgroup>
        ))}
      </DraftSelect>
      <DraftInput
        editor={editor}
        field="interfaceName"
        help="The name of the network interface on both servers."
        label="Interface"
        maxLength={15}
        placeholder={waiting}
      />
      <DraftInput
        editor={editor}
        field="name"
        label="Name"
        placeholder={waiting}
      />
    </div>
  );
}
