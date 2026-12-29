import { NumberedTextarea } from "../../../components/NumberedTextarea";
import { useConsole } from "../../../console/ConsoleContext";
import { RouteLink } from "../../../console/navigation";
import { additionalAddressLines } from "../../../topologyRuntime";
import { TUNNEL_SIDES } from "../../../tunnelEnds";
import { Button, Checkbox, Field } from "../../../ui/controls";
import { Notice } from "../../../ui/display";
import { Disclosure } from "../../../ui/page";
import { plural } from "../networkText";
import { DraftInput, DraftSelect, EditorFold } from "./EditorParts";
import { extraField } from "./tunnelProblems";
import { fieldId, type TunnelEditorState } from "./useTunnelEditor";

const FAMILIES = [
  { key: "ipv4", label: "IPv4", poolExample: "10.255.0.0/16", suffix: "Ipv4" },
  { key: "ipv6", label: "IPv6", poolExample: "fd00:255::/64", suffix: "Ipv6" },
] as const;

/** The addresses inside the tunnel. Free ones are picked without asking. */
export function AddressFields({ editor }: { editor: TunnelEditorState }) {
  const { permissions } = useConsole();
  const { change, form, names, pickRefusal, picking } = editor;
  const chosen = FAMILIES.filter(({ key }) =>
    key === "ipv4" ? form.includeIpv4 : form.includeIpv6,
  );
  return (
    <EditorFold
      editor={editor}
      section="addresses"
      summary={addressSummary(editor)}
      title="Tunnel addresses"
    >
      <div className="netForm">
        <div className="netEditorLine">
          <Checkbox
            checked={form.includeIpv4}
            id={fieldId("includeIpv4")}
            label="IPv4"
            onChange={(includeIpv4) => change({ includeIpv4 })}
          />
          <Checkbox
            checked={form.includeIpv6}
            label="IPv6"
            onChange={(includeIpv6) => change({ includeIpv6 })}
          />
          <Button
            busy={picking}
            disabledReason={
              chosen.length === 0 ? "Choose IPv4, IPv6 or both first" : null
            }
            onClick={editor.pickAddresses}
            tooltip="Takes addresses no other tunnel uses. What you typed yourself is kept."
          >
            Pick free addresses
          </Button>
        </div>
        {editor.problemAt("includeIpv4") && (
          <span className="fieldError" role="alert">
            {editor.problemAt("includeIpv4")}
          </span>
        )}
        {pickRefusal && (
          <Notice title="No addresses were picked" tone="warn">
            {pickRefusal.message}
            {pickRefusal.poolMissing && permissions.admin && (
              <>
                {" "}
                <RouteLink subpage="suite_config" view="System">
                  Set one for all tunnels
                </RouteLink>
              </>
            )}
          </Notice>
        )}
        {chosen.map(({ key, label, suffix }) => (
          <div className="netEditorAddress" key={key}>
            <DraftInput
              editor={editor}
              field={`left${suffix}`}
              label={`${label} of ${names.left}`}
            />
            <DraftInput
              editor={editor}
              field={`right${suffix}`}
              label={`${label} of ${names.right}`}
            />
            <DraftInput
              editor={editor}
              field={`${key}Prefix`}
              inputMode="numeric"
              label="Prefix"
            />
          </div>
        ))}
        {form.includeIpv4 && form.includeIpv6 && (
          <DraftSelect
            editor={editor}
            field="latencyPrimaryFamily"
            help="The tunnel is pinged all the time to know whether it works."
            label="Ping over"
          >
            <option value="ipv4">IPv4</option>
            <option value="ipv6">IPv6</option>
          </DraftSelect>
        )}
        <Disclosure
          label="Pick from another network"
          needed={pickRefusal?.poolMissing && pickRefusal}
          summary={
            chosen
              .map(({ key }) => form[`${key}Pool`].trim())
              .filter(Boolean)
              .join(", ") || "The one set for all tunnels"
          }
        >
          <div className="netEditorPair">
            {chosen.map(({ key, label, poolExample }) => (
              <DraftInput
                editor={editor}
                field={`${key}Pool`}
                key={key}
                label={`${label} network`}
                optional
                placeholder={poolExample}
              />
            ))}
          </div>
        </Disclosure>
        {form.runtimeManager === "agent_builtin" && (
          <MoreAddresses editor={editor} />
        )}
      </div>
    </EditorFold>
  );
}

function MoreAddresses({ editor }: { editor: TunnelEditorState }) {
  const { change, form, names, problemAt } = editor;
  const count = TUNNEL_SIDES.reduce(
    (total, side) =>
      total +
      additionalAddressLines(form.additionalAddresses[side].ipv4).length +
      additionalAddressLines(form.additionalAddresses[side].ipv6).length,
    0,
  );
  const wrong = TUNNEL_SIDES.some((side) =>
    FAMILIES.some(({ key }) => problemAt(extraField(side, key))),
  );
  return (
    <>
      <Checkbox
        checked={form.manageLinkLocal}
        hint="Off leaves the link-local addresses to the system."
        label="Give both ends a stable IPv6 link-local address"
        onChange={(manageLinkLocal) => change({ manageLinkLocal })}
      />
      <Disclosure
        label="More addresses"
        needed={wrong || count > 0}
        summary={count === 0 ? "None" : plural(count, "address", "addresses")}
      >
        <div className="netEditorPair">
          {TUNNEL_SIDES.map((side) => (
            <div className="netForm" key={side}>
              {FAMILIES.map(({ key, label }) => (
                <Field
                  error={problemAt(extraField(side, key))}
                  hint="One per line, with its prefix"
                  key={key}
                  label={`More ${label} on ${names[side]}`}
                  optional
                >
                  <NumberedTextarea
                    id={fieldId(extraField(side, key))}
                    onChange={(event) =>
                      change({
                        additionalAddresses: {
                          ...form.additionalAddresses,
                          [side]: {
                            ...form.additionalAddresses[side],
                            [key]: event.target.value,
                          },
                        },
                      })
                    }
                    placeholder={
                      key === "ipv4" ? "192.0.2.10/32" : "fd00::10/128"
                    }
                    rows={3}
                    spellCheck={false}
                    value={form.additionalAddresses[side][key]}
                  />
                </Field>
              ))}
            </div>
          ))}
        </div>
      </Disclosure>
    </>
  );
}

function addressSummary({ draft, form, picking }: TunnelEditorState): string {
  if (picking) return "Looking for free addresses";
  const pairs = FAMILIES.flatMap(({ key, suffix }) => {
    const included = key === "ipv4" ? form.includeIpv4 : form.includeIpv6;
    const left = form[`left${suffix}`].trim();
    const right = form[`right${suffix}`].trim();
    return included && (left || right)
      ? [
          `${left || "?"} and ${right || "?"} /${form[`${key}Prefix`]}${draft.isNew && !draft.owned.has(key) ? ", picked for you" : ""}`,
        ]
      : [];
  });
  if (pairs.length > 0) return pairs.join("; ");
  return form.leftClientId && form.rightClientId
    ? "Not set yet"
    : "Choose both servers first";
}
