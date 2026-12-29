import { TUNNEL_SIDES } from "../../../tunnelEnds";
import { Checkbox } from "../../../ui/controls";
import { DraftInput, EditorFold } from "./EditorParts";
import type { TunnelEditorState } from "./useTunnelEditor";

export function SpeedFields({ editor }: { editor: TunnelEditorState }) {
  const { bandwidthHint, change, form, names } = editor;
  const builtin = form.runtimeManager === "agent_builtin";
  const limits = [
    form.ingressMbps.trim() && `in ${form.ingressMbps.trim()} Mbps`,
    form.egressMbps.trim() && `out ${form.egressMbps.trim()} Mbps`,
  ].filter(Boolean);
  return (
    <EditorFold
      editor={editor}
      section="speed"
      summary={[
        form.bandwidthMbps.trim() ? `${form.bandwidthMbps} Mbps` : "Not set",
        builtin &&
          (form.leftMtu === form.rightMtu
            ? `MTU ${form.leftMtu}`
            : `MTU ${form.leftMtu} and ${form.rightMtu}`),
        limits.length > 0 ? `limited to ${limits.join(", ")}` : "no limits",
      ]
        .filter(Boolean)
        .join(", ")}
      title="Speed and limits"
    >
      <div className="netForm">
        <div className="netEditorPair">
          <DraftInput
            editor={editor}
            field="bandwidthMbps"
            help="What the line can carry. It is used to judge speed tests and to work out the routing cost. It does not limit traffic."
            hint={bandwidthHint ? "From the port speeds of the servers" : undefined}
            inputMode="numeric"
            label="Bandwidth"
            unit="Mbps"
          />
          <div className="netEditorCheck">
            <Checkbox
              checked={form.dynamicBandwidth}
              hint="Uses speed tests of the last 10 minutes for the routing cost, never above the bandwidth set here."
              label="Follow recent speed tests"
              onChange={(dynamicBandwidth) => change({ dynamicBandwidth })}
            />
          </div>
        </div>
        {builtin && (
          <div className="netEditorPair">
            {TUNNEL_SIDES.map((side) => (
              <DraftInput
                editor={editor}
                field={`${side}Mtu`}
                help="The largest packet that fits through the tunnel. The value given suits a normal 1,500 byte network."
                inputMode="numeric"
                key={side}
                label={`MTU on ${names[side]}`}
                unit="bytes"
              />
            ))}
          </div>
        )}
        {form.runtimeManager !== "external_observed" && (
          <div className="netEditorAddress">
            <DraftInput
              editor={editor}
              field="ingressMbps"
              hint="Empty: no limit"
              inputMode="decimal"
              label="Let in at most"
              unit="Mbps"
            />
            <DraftInput
              editor={editor}
              field="egressMbps"
              hint="Empty: no limit"
              inputMode="decimal"
              label="Send out at most"
              unit="Mbps"
            />
            <DraftInput
              editor={editor}
              field="burstKb"
              hint="Empty: chosen by the system"
              inputMode="numeric"
              label="Short bursts up to"
              unit="KiB"
            />
          </div>
        )}
      </div>
    </EditorFold>
  );
}
