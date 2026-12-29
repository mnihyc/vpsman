import { useState } from "react";
import { DurationInput, Field, Segmented } from "../../ui/controls";

/** How long something lasts: a usual period with one click, or any other. */
export function PeriodChoice({
  disabled,
  error,
  hint,
  label,
  onChange,
  periods,
  value,
}: {
  disabled?: boolean;
  error?: string;
  hint?: string;
  label: string;
  onChange: (secs: number | null) => void;
  periods: ReadonlyArray<{ label: string; secs: number }>;
  value: number | null;
}) {
  const [other, setOther] = useState(
    () => !periods.some((period) => period.secs === value),
  );
  return (
    <div className="field">
      <span className="fieldLabel">{label}</span>
      <Segmented
        label={label}
        onChange={(choice) => {
          setOther(choice === "other");
          if (choice !== "other") onChange(Number(choice));
        }}
        options={[
          ...periods.map((period) => ({
            disabled,
            label: period.label,
            value: String(period.secs),
          })),
          { disabled, label: "Other", value: "other" },
        ]}
        value={other ? "other" : String(value)}
      />
      {other && (
        <Field error={error} label={`${label}, exactly`}>
          <DurationInput
            disabled={disabled}
            minUnit="minutes"
            onChange={onChange}
            value={value}
          />
        </Field>
      )}
      {hint && <span className="fieldHint">{hint}</span>}
    </div>
  );
}
