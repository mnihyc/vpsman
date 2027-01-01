import { useId, useRef } from "react";
import { Button, HelpTip } from "../../ui/controls";
import { agentSetting, type AgentSetting } from "./agentSettings";
import { bulkEditProblems, type BulkEdit } from "./settingsChange";
import { SettingChooser } from "./SettingChooser";
import { SettingControl } from "./SettingControl";
import { formatSettingValue } from "./settingValues";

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
  // A setting that is taken off the list and put back has its value again.
  const removed = useRef(new Map<string, BulkEdit>());

  function remove(key: string) {
    onChange(
      edits.filter((edit) => {
        if (edit.key === key) removed.current.set(key, edit);
        return edit.key !== key;
      }),
    );
  }
  function toggle(spec: AgentSetting) {
    if (edits.some((edit) => edit.key === spec.key)) {
      remove(spec.key);
      return;
    }
    onChange([
      ...edits,
      removed.current.get(spec.key) ?? {
        action: "set",
        key: spec.key,
        value: spec.defaultValue ?? null,
      },
    ]);
  }

  return (
    <>
      {edits.length > 0 && (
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
                    edits.map((entry) =>
                      entry.key === edit.key ? next : entry,
                    ),
                  )
                }
                onRemove={() => remove(edit.key)}
                spec={spec}
              />
            ) : null;
          })}
        </div>
      )}
      <SettingChooser
        chosen={new Set(edits.map((edit) => edit.key))}
        onToggle={toggle}
      />
    </>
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
                ? { ...edit, action: "default" }
                : {
                    action: "set",
                    key: spec.key,
                    value: edit.value ?? spec.defaultValue ?? null,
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
