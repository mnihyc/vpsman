import { useId, type ReactNode } from "react";
import { Button, HelpTip } from "../../ui/controls";

/** Several controls that answer one question, read as one line. */
export function FormRow({
  action,
  children,
  error,
  help,
  hint,
  label,
  note,
}: {
  /** A quiet control at the right of the label. */
  action?: ReactNode;
  children: ReactNode;
  error?: ReactNode;
  help?: ReactNode;
  hint?: ReactNode;
  label: string;
  /** Something about the whole answer that should not be missed. */
  note?: ReactNode;
}) {
  const id = useId();
  return (
    <div
      aria-describedby={error ? `${id}-error` : undefined}
      aria-labelledby={id}
      className="field"
      role="group"
    >
      <div className="alertRowHead">
        <span className="fieldLabel">
          <span id={id}>{label}</span>
          {help && <HelpTip label={label}>{help}</HelpTip>}
        </span>
        {action}
      </div>
      <div className="alertRowControls">{children}</div>
      {hint && <span className="fieldHint">{hint}</span>}
      {error && (
        <span className="fieldError" id={`${id}-error`} role="alert">
          {error}
        </span>
      )}
      {note}
    </div>
  );
}

/** Any number of short choices that stay visible. */
export function MultiChoice<T extends string>({
  label,
  onChange,
  options,
  value,
}: {
  label: string;
  onChange: (value: T[]) => void;
  options: ReadonlyArray<{ label: string; value: T }>;
  value: readonly T[];
}) {
  return (
    <div aria-label={label} className="alertChoices" role="group">
      {options.map((option) => {
        const chosen = value.includes(option.value);
        return (
          <Button
            key={option.value}
            onClick={() =>
              onChange(
                chosen
                  ? value.filter((entry) => entry !== option.value)
                  : [...value, option.value],
              )
            }
            pressed={chosen}
            size="sm"
          >
            {option.label}
          </Button>
        );
      })}
    </div>
  );
}
