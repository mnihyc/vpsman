import { useEffect } from "react";
import { useConsole } from "../../../console/ConsoleContext";
import { RouteLink } from "../../../console/navigation";
import {
  calculateDirectionalOspfCosts,
  calculateOspfCostPreview,
  DEFAULT_TUNNEL_BANDWIDTH_MBPS,
} from "../../../topologyRuntime";
import { costText, routingModeLabel } from "../../../tunnelRouting";
import { otherSide, TUNNEL_SIDES } from "../../../tunnelEnds";
import type { ConfigurationSourceView } from "../../../types";
import { Checkbox, ChoiceCards } from "../../../ui/controls";
import { Disclosure } from "../../../ui/page";
import { AdapterSelect } from "../adapters/AdapterSelect";
import { asLabel } from "../networkText";
import { numberOr, ospfPolicyFromForm, type TunnelPlanForm } from "../tunnelForm";
import { DraftInput, EditorFold } from "./EditorParts";
import { fieldId, type TunnelEditorState } from "./useTunnelEditor";

/** How the parts of a cost are weighed against each other. */
const WEIGHT_DEFAULTS = {
  bandwidthWeight: "10",
  latencyWeight: "1",
  lossWeight: "400",
  preferenceBias: "1",
} as const satisfies Partial<Record<keyof TunnelPlanForm, string>>;

const WEIGHT_FIELDS = Object.keys(WEIGHT_DEFAULTS) as Array<
  keyof typeof WEIGHT_DEFAULTS
>;

/** Lets vpsman keep the OSPF cost of this tunnel in line with its quality. */
export function RoutingFields({ editor }: { editor: TunnelEditorState }) {
  const { change, form, names, problemAt } = editor;
  const { dashboard } = useConsole();
  const {
    configurationSources,
    configurationSourcesEvidenceAvailable: presetsKnown,
    configurationSourcesLoading,
    loadConfigurationSources,
  } = dashboard;
  const { ospfEnabled } = form;
  useEffect(() => {
    if (ospfEnabled) void loadConfigurationSources();
  }, [loadConfigurationSources, ospfEnabled]);
  const cost = plannedCost(form);
  return (
    <EditorFold
      editor={editor}
      section="routing"
      summary={
        ospfEnabled
          ? `${routingModeLabel(form.ospfMode)}, starts at ${costText(cost.left, cost.right)}`
          : "Off"
      }
      title="Routing cost"
    >
      <div className="netForm">
        <Checkbox
          checked={ospfEnabled}
          hint="OSPF prefers the path with the lowest total cost. vpsman works out a cost from the tests and sets it with your own command."
          label="Look after the OSPF cost of this tunnel"
          onChange={(enabled) => change({ ospfEnabled: enabled })}
        />
        {ospfEnabled && (
          <>
            <ChoiceCards
              label="When the cost should change"
              onChange={(ospfMode) => change({ ospfMode })}
              options={[
                {
                  description: "After enough good tests in a row, without asking.",
                  label: routingModeLabel("automatic"),
                  value: "automatic",
                },
                {
                  description: "A new cost waits until you approve it.",
                  label: routingModeLabel("reviewed"),
                  value: "reviewed",
                },
              ]}
              value={form.ospfMode}
            />
            <div className="netEditorPair">
              {TUNNEL_SIDES.map((side) => {
                const field = `${side}RoutingDefinitionId` as const;
                return (
                  <AdapterSelect
                    emptyLabel={presetLabel(
                      configurationSources,
                      form[`${side}ClientId`],
                      presetsKnown
                        ? "known"
                        : configurationSourcesLoading
                          ? "loading"
                          : "unknown",
                    )}
                    error={problemAt(field)}
                    id={fieldId(field)}
                    key={side}
                    kind="routing_cost"
                    label={`Command on ${names[side]}`}
                    onChange={(id) => change({ [field]: id })}
                    value={form[field]}
                  />
                );
              })}
            </div>
            <p className="muted">
              Without a choice here, the{" "}
              <RouteLink subpage="sources" view="Config">
                preset of each server
              </RouteLink>{" "}
              is used.
            </p>
            <div className="netEditorQuad">
              <DraftInput
                editor={editor}
                field="plannedLatencyMs"
                help="Only used until there are recent tests."
                inputMode="decimal"
                label="Expected latency"
                unit="ms"
              />
              <DraftInput
                editor={editor}
                field="packetLossPercent"
                help="Only used until there are recent tests."
                inputMode="decimal"
                label="Expected loss"
                unit="%"
              />
              <DraftInput
                editor={editor}
                field="preference"
                help="Above 1 the tunnel is preferred, below 1 it is avoided."
                inputMode="decimal"
                label="Preference"
              />
              <DraftInput
                editor={editor}
                field="costFloor"
                help="The cost is rounded down to a multiple of this. With 5, a 49 becomes 45. 1 keeps every number."
                inputMode="numeric"
                label="Steps of"
              />
            </div>
            <Directions editor={editor} />
            <CostLimits editor={editor} />
            <Disclosure
              daily="tunnel.weights"
              label="Weights"
              needed={WEIGHT_FIELDS.some((field) => problemAt(field))}
              summary={
                WEIGHT_FIELDS.every(
                  (field) => form[field] === WEIGHT_DEFAULTS[field],
                )
                  ? "Standard values"
                  : "Changed"
              }
            >
              <Weights editor={editor} />
            </Disclosure>
            <p aria-live="polite" className="netEditorCost num">
              Starts at <strong>{costText(cost.left, cost.right)}</strong>
            </p>
          </>
        )}
      </div>
    </EditorFold>
  );
}

/** Corrects the cost of one direction, for lines that differ both ways. */
function Directions({ editor }: { editor: TunnelEditorState }) {
  const { names } = editor;
  return (
    <div className="netEditorPair">
      {TUNNEL_SIDES.map((side) => (
        <fieldset className="netDirection" key={side}>
          <legend>
            {asLabel(names[side])} to {names[otherSide(side)]}
          </legend>
          <DraftInput
            editor={editor}
            field={`${side}CostOffset`}
            help="Added to the cost in this direction, before it is multiplied. May be negative."
            inputMode="decimal"
            label="Add"
          />
          <DraftInput
            editor={editor}
            field={`${side}CostMultiplier`}
            help="The cost in this direction is multiplied by this, before it is rounded."
            inputMode="decimal"
            label="Multiply by"
          />
        </fieldset>
      ))}
    </div>
  );
}

function CostLimits({ editor }: { editor: TunnelEditorState }) {
  return (
    <div className="netEditorQuad">
      <DraftInput
        editor={editor}
        field="minCostDelta"
        help="Smaller differences are ignored, so the routing stays calm."
        inputMode="numeric"
        label="Smallest change"
      />
      <DraftInput
        editor={editor}
        field="healthyWindows"
        help="Automatic changes wait for this many good tests in a row."
        inputMode="numeric"
        label="Good tests needed"
      />
      <DraftInput
        editor={editor}
        field="minCost"
        inputMode="numeric"
        label="Lowest cost"
      />
      <DraftInput
        editor={editor}
        field="maxCost"
        inputMode="numeric"
        label="Highest cost"
      />
    </div>
  );
}

function Weights({ editor }: { editor: TunnelEditorState }) {
  return (
    <div className="netEditorQuad">
      <DraftInput
        editor={editor}
        field="latencyWeight"
        help="How much each millisecond counts."
        inputMode="decimal"
        label="Weight of latency"
      />
      <DraftInput
        editor={editor}
        field="lossWeight"
        help="How much lost packets count. Higher avoids lossy paths more."
        inputMode="decimal"
        label="Weight of loss"
      />
      <DraftInput
        editor={editor}
        field="bandwidthWeight"
        help="How much a slower line counts."
        inputMode="decimal"
        label="Weight of bandwidth"
      />
      <DraftInput
        editor={editor}
        field="preferenceBias"
        help="Multiplies the whole cost before the preference is applied."
        inputMode="decimal"
        label="Overall factor"
      />
    </div>
  );
}

function plannedCost(form: TunnelPlanForm) {
  const policy = ospfPolicyFromForm(form);
  const number = (value: string) => (value.trim() ? Number(value) : Number.NaN);
  return calculateDirectionalOspfCosts(
    calculateOspfCostPreview({
      bandwidthMbps: numberOr(form.bandwidthMbps, DEFAULT_TUNNEL_BANDWIDTH_MBPS),
      latencyMs: numberOr(form.plannedLatencyMs, 20),
      packetLossRatio: numberOr(form.packetLossPercent, 0) / 100,
      policy,
      preference: numberOr(form.preference, 1),
    }),
    {
      cost_floor: Number(form.costFloor),
      left_cost_multiplier: Number(form.leftCostMultiplier),
      left_cost_offset: number(form.leftCostOffset),
      policy,
      right_cost_multiplier: Number(form.rightCostMultiplier),
      right_cost_offset: number(form.rightCostOffset),
    },
  );
}

/** Names the preset that applies when no adapter is chosen. */
function presetLabel(
  sources: readonly ConfigurationSourceView[],
  clientId: string,
  state: "known" | "loading" | "unknown",
): string {
  if (state === "loading") return "The server's preset";
  if (state === "unknown") return "The server's preset (could not be loaded)";
  const preset = sources.find(
    (source) =>
      source.client_id === clientId &&
      source.behavior === "ospf_update_command",
  );
  return preset
    ? `The server's preset: ${preset.effective_preset_name}`
    : "The server's preset (none reported)";
}
