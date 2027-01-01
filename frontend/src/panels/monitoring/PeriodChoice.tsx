import { useState } from "react";
import { DurationInput, Field, Segmented } from "../../ui/controls";

/** How long something lasts: a usual period with one click, or any other. */
export function PeriodChoice({
  error,
  label,
  onChange,
  periods,
  value,
}: {
  error?: string;
  label: string;
  onChange: (secs: number | null) => void;
  periods: ReadonlyArray<{ label: string; secs: number }>;
  value: number | null;
}) {
  const [other, setOther] = useState(
    () => !periods.some((period) => period.secs === value),
  );
  /** A period of one's own comes back with "Other". */
  const [own, setOwn] = useState<number | null>(null);
  return (
    <div className="field">
      <span className="fieldLabel">{label}</span>
      <Segmented
        label={label}
        onChange={(choice) => {
          setOther(choice === "other");
          if (choice !== "other") {
            if (other) setOwn(value);
            onChange(Number(choice));
          } else if (own !== null) {
            onChange(own);
          }
        }}
        options={[
          ...periods.map((period) => ({
            label: period.label,
            value: String(period.secs),
          })),
          { label: "Other", value: "other" },
        ]}
        value={other ? "other" : String(value)}
      />
      {other && (
        <Field error={error} label={`${label}, exactly`}>
          <DurationInput minUnit="minutes" onChange={onChange} value={value} />
        </Field>
      )}
    </div>
  );
}
