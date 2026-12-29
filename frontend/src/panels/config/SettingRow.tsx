import { useId, type ReactNode } from "react";
import type { JsonValue } from "../../types";
import { Button, HelpTip } from "../../ui/controls";
import { SettingControl } from "./SettingControl";
import { formatSettingValue, type SettingSpec } from "./settingValues";

/**
 * One setting: its name, the input and, only when there is something to say,
 * where the value comes from. Settings that follow their default stay silent.
 */
export function SettingRow({
  error,
  locked,
  note,
  onChange,
  onRemove,
  onUndo,
  onUseDefault,
  origin,
  readOnly = false,
  removeLabel,
  spec,
  value,
  was,
}: {
  error?: string | null;
  /** Why it cannot be changed here. The value is then shown as plain text. */
  locked?: ReactNode;
  /** Something to know about this setting, such as a needed restart. */
  note?: ReactNode;
  onChange: (value: JsonValue | null) => void;
  /** Takes the row out of a list of chosen settings. */
  onRemove?: () => void;
  /** Present while the row holds an unsaved edit. */
  onUndo?: () => void;
  /** Present while the value differs from what applies by itself. */
  onUseDefault?: () => void;
  origin?: ReactNode;
  /** The account may only look. */
  readOnly?: boolean;
  removeLabel?: string;
  spec: SettingSpec;
  value: JsonValue | null | undefined;
  /** The saved value in words, shown while there is an unsaved edit. */
  was?: string | null;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  const code = spec.kind === "command" || spec.kind === "text";
  const reset = spec.defaultValue === undefined ? "Clear" : "Use default";
  const asText = Boolean(locked) || readOnly;
  return (
    <div
      className="cfgRow"
      data-changed={onUndo ? "true" : undefined}
      data-setting={spec.key}
    >
      <div className="cfgRowName">
        {asText || spec.kind === "switch" ? (
          <span>{spec.name}</span>
        ) : (
          <label htmlFor={id}>{spec.name}</label>
        )}
        {spec.help && <HelpTip label={spec.name}>{spec.help}</HelpTip>}
      </div>
      <div className="cfgRowValue">
        {asText ? (
          <span className={code ? "code cfgRowText" : "cfgRowText"}>
            {formatSettingValue(spec, value ?? undefined)}
          </span>
        ) : (
          <SettingControl
            aria-describedby={error ? errorId : undefined}
            aria-invalid={error ? true : undefined}
            id={id}
            onChange={onChange}
            spec={spec}
            value={value}
          />
        )}
        {error && (
          <span className="fieldError" id={errorId} role="alert">
            {error}
          </span>
        )}
      </div>
      <div className="cfgRowSide">
        {locked}
        {!locked && was != null && <span>{`Was: ${was}`}</span>}
        {!locked && was == null && origin && <span>{origin}</span>}
        {note && <span>{note}</span>}
        {onUndo && (
          <Button
            aria-label={`Undo: ${spec.name}`}
            onClick={onUndo}
            size="sm"
            variant="link"
          >
            Undo
          </Button>
        )}
        {!onUndo && onUseDefault && (
          <Button
            aria-label={`${reset}: ${spec.name}`}
            onClick={onUseDefault}
            size="sm"
            variant="link"
          >
            {reset}
          </Button>
        )}
        {onRemove && (
          <Button
            aria-label={removeLabel}
            onClick={onRemove}
            size="sm"
            variant="link"
          >
            Remove
          </Button>
        )}
      </div>
    </div>
  );
}
