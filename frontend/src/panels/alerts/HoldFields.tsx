import { DurationInput, Select, TextInput } from "../../ui/controls";
import type { Hold } from "./ruleDraft";

/** How long something has to be true, or how often it has to happen. */
export function HoldFields({
  hold,
  invalid,
  labels,
  onChange,
}: {
  hold: Hold;
  invalid: boolean;
  /** The words for each choice; leave one out to not offer it. */
  labels: Partial<Record<Hold["kind"], string>>;
  onChange: (hold: Hold) => void;
}) {
  const kinds = (["now", "for", "times"] as const).filter((kind) => labels[kind]);
  return (
    <span className="alertTogether">
      <Select
        aria-label="How long or how often"
        onChange={(event) =>
          onChange(holdOf(event.target.value as Hold["kind"], hold))
        }
        options={kinds.map((kind) => ({
          label: labels[kind] as string,
          value: kind,
        }))}
        value={hold.kind}
      />
      {hold.kind === "for" && (
        <span className="alertDuration">
          <DurationInput
            aria-invalid={invalid || undefined}
            label="Length of time"
            onChange={(seconds) => onChange({ kind: "for", seconds })}
            value={hold.seconds}
          />
        </span>
      )}
      {hold.kind === "times" && (
        <>
          <span className="alertNumber">
            <TextInput
              aria-invalid={invalid || undefined}
              aria-label="How many times"
              inputMode="numeric"
              onChange={(event) =>
                onChange({ ...hold, times: wholeNumber(event.target.value) })
              }
              unit="times"
              value={hold.times ?? ""}
            />
          </span>
          <span className="alertWord">within</span>
          <span className="alertDuration">
            <DurationInput
              aria-invalid={invalid || undefined}
              label="Within"
              onChange={(within) => onChange({ ...hold, within })}
              value={hold.within}
            />
          </span>
        </>
      )}
    </span>
  );
}

/** Another kind of wait, starting from the time that was set before. */
function holdOf(kind: Hold["kind"], before: Hold): Hold {
  if (kind === "now") return { kind };
  if (kind === "for") {
    return { kind, seconds: before.kind === "times" ? before.within : 300 };
  }
  return {
    kind,
    times: 3,
    within: before.kind === "for" ? before.seconds : 3_600,
  };
}

function wholeNumber(text: string): number | null {
  const value = Number(text.trim());
  return text.trim() && Number.isInteger(value) ? value : null;
}
