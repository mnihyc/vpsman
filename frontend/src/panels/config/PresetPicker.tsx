import { useId } from "react";
import { RouteLink } from "../../console/navigation";
import type {
  ConfigurationBehavior,
  ConfigurationPresetRecord,
} from "../../types";
import { ChoiceCards } from "../../ui/controls";
import { Empty, Facts, LoadingRows } from "../../ui/display";
import { asObject } from "./jsonPaths";
import { definitionFacts } from "./presetDefinitions";

/** `null` is the default preset; it is a choice like every other one. */
export function PresetPicker({
  behavior,
  loading,
  onChange,
  presets,
  value,
}: {
  behavior: ConfigurationBehavior;
  loading: boolean;
  onChange: (presetId: string | null) => void;
  presets: readonly ConfigurationPresetRecord[];
  value: string | null;
}) {
  const name = useId();
  const choices = presets.filter((preset) => preset.behavior === behavior);
  const standard = choices.find((preset) => preset.is_default);
  const others = choices.filter((preset) => !preset.is_default);
  const chosen = value ? others.find((preset) => preset.id === value) : standard;
  if (choices.length === 0) {
    return loading ? (
      <LoadingRows label="Loading presets" rows={3} />
    ) : (
      <Empty compact title="No presets could be loaded" />
    );
  }
  return (
    <div className="cfgPicker">
      <ChoiceCards
        label="Preset"
        name={name}
        onChange={(next) => onChange(next || null)}
        options={[
          {
            description: standard?.description ?? undefined,
            label: standard ? `Default: ${standard.name}` : "Default",
            value: "",
          },
          ...others.map((preset) => ({
            description: preset.description ?? undefined,
            label: preset.name,
            value: preset.id,
          })),
        ]}
        value={value ?? ""}
      />
      {chosen && <PresetFacts preset={chosen} />}
      <p className="muted">
        Nothing fits?{" "}
        <RouteLink subpage="sources" tab={`new-${behavior}`} view="Config">
          Create a preset
        </RouteLink>
      </p>
    </div>
  );
}

/** What a preset does, in words instead of JSON. */
export function PresetFacts({
  preset,
}: {
  preset: Pick<ConfigurationPresetRecord, "behavior" | "definition">;
}) {
  return (
    <Facts
      items={definitionFacts(preset.behavior, asObject(preset.definition)).map(
        (fact) => ({
          label: fact.label,
          value: fact.code ? (
            <span className="code cfgWrap">{fact.value}</span>
          ) : (
            fact.value
          ),
        }),
      )}
    />
  );
}
