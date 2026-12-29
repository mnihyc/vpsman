import { useId } from "react";
import type { JsonValue } from "../../types";
import { Button, HelpTip } from "../../ui/controls";
import { AddSetting } from "./AddSetting";
import {
  agentSetting,
  combinedProblems,
  type AgentSetting,
} from "./agentSettings";
import { patchFromEdits, type SettingEdit } from "./patchText";
import { SettingControl } from "./SettingControl";
import { formatSettingValue, settingProblem } from "./settingValues";

/** A setting in the list; `null` means its field is still empty. */
export type BulkEdit =
  | { action: "default"; key: string }
  | { action: "set"; key: string; value: JsonValue | null };

export function bulkEditProblems(
  edits: readonly BulkEdit[],
): Record<string, string> {
  const values = new Map(
    edits.flatMap((edit) =>
      edit.action === "set" ? [[edit.key, edit.value] as const] : [],
    ),
  );
  const problems = combinedProblems((key) => values.get(key) ?? undefined);
  for (const [key, value] of values) {
    const spec = agentSetting(key);
    const problem = spec && settingProblem(spec, value);
    if (problem) problems[key] = problem;
  }
  return problems;
}

export function bulkPatch(edits: readonly BulkEdit[]): string {
  return patchFromEdits(
    edits.filter(
      (edit): edit is SettingEdit =>
        edit.action === "default" || edit.value !== null,
    ),
  );
}

/** Any number of settings, each with a new value or back to its default. */
export function BulkSettingsForm({
  edits,
  onChange,
  showProblems,
}: {
  edits: readonly BulkEdit[];
  onChange: (edits: BulkEdit[]) => void;
  showProblems: boolean;
}) {
  const problems = showProblems ? bulkEditProblems(edits) : {};
  function addSetting(spec: AgentSetting) {
    onChange([
      ...edits,
      { action: "set", key: spec.key, value: spec.defaultValue ?? null },
    ]);
  }
  const add = (
    <AddSetting
      chosen={new Set(edits.map((edit) => edit.key))}
      onAdd={addSetting}
    />
  );
  if (edits.length === 0) {
    return (
      <div className="cfgStart">
        {add}
        {[
          ["telemetry_interval_secs", "Metrics interval"],
          ["network.latency_monitoring_enabled", "Tunnel monitoring"],
          ["update.unmanaged_enabled", "Automatic updates"],
          ["backup.max_archive_bytes", "Backup size limit"],
        ].map(([key, title]) => {
          const spec = agentSetting(key);
          return (
            spec && (
              <Button
                key={key}
                size="sm"
                variant="quiet"
                onClick={() => addSetting(spec)}
              >
                {title}
              </Button>
            )
          );
        })}
      </div>
    );
  }
  return (
    <div>
      <div className="cfgRows">
        {edits.map((edit) => {
          const spec = agentSetting(edit.key);
          return spec ? (
            <BulkRow
              edit={edit}
              error={problems[edit.key]}
              key={edit.key}
              onChange={(next) =>
                onChange(
                  edits.map((entry) => (entry.key === edit.key ? next : entry)),
                )
              }
              onRemove={() =>
                onChange(edits.filter((entry) => entry.key !== edit.key))
              }
              spec={spec}
            />
          ) : null;
        })}
      </div>
      <div className="cfgAfterRows">{add}</div>
    </div>
  );
}

function BulkRow({
  edit,
  error,
  onChange,
  onRemove,
  spec,
}: {
  edit: BulkEdit;
  error: string | undefined;
  onChange: (edit: BulkEdit) => void;
  onRemove: () => void;
  spec: AgentSetting;
}) {
  const id = useId();
  const sets = edit.action === "set";
  return (
    <div className="cfgRow" data-setting={spec.key}>
      <div className="cfgRowName">
        {sets && spec.kind !== "switch" ? (
          <label htmlFor={id}>{spec.name}</label>
        ) : (
          <span>{spec.name}</span>
        )}
        {spec.help && <HelpTip label={spec.name}>{spec.help}</HelpTip>}
      </div>
      <div className="cfgRowValue">
        {sets ? (
          <SettingControl
            aria-describedby={error ? `${id}-error` : undefined}
            aria-invalid={error ? true : undefined}
            id={id}
            onChange={(value) =>
              onChange({ action: "set", key: spec.key, value })
            }
            spec={spec}
            value={edit.value}
          />
        ) : (
          <span className="cfgRowText">
            Back to the default ({formatSettingValue(spec, spec.defaultValue)})
          </span>
        )}
        {error && (
          <span className="fieldError" id={`${id}-error`} role="alert">
            {error}
          </span>
        )}
      </div>
      <div className="cfgRowSide">
        <Button
          aria-label={
            sets ? `Use default: ${spec.name}` : `Set a value: ${spec.name}`
          }
          onClick={() =>
            onChange(
              sets
                ? { action: "default", key: spec.key }
                : {
                    action: "set",
                    key: spec.key,
                    value: spec.defaultValue ?? null,
                  },
            )
          }
          size="sm"
          variant="link"
        >
          {sets ? "Use default" : "Set a value"}
        </Button>
        <Button
          aria-label={`Remove ${spec.name} from this change`}
          onClick={onRemove}
          size="sm"
          variant="link"
        >
          Remove
        </Button>
      </div>
    </div>
  );
}
