import { useState } from "react";
import { jobStatusLook } from "../../jobLabels";
import { Select, TextInput } from "../../ui/controls";
import {
  CONNECTION_STATES,
  JOB_RESULTS,
  type Compare,
  type Condition,
  type NumberCondition,
  type RangeCondition,
  type SizeUnit,
} from "./condition";
import { measureById } from "./measures";
import { connectionStateLabel, upperFirst } from "./checkWords";
import { MultiChoice } from "./FormRow";
import { jobKindOptions } from "./jobKinds";

const COMPARE_OPTIONS: Array<{ label: string; value: Compare | "between" }> = [
  { label: "is at least", value: "at_least" },
  { label: "is above", value: "above" },
  { label: "is at most", value: "at_most" },
  { label: "is below", value: "below" },
  { label: "is between", value: "between" },
];
const UNITS: SizeUnit[] = ["MB", "GB", "TB", "MiB", "GiB", "TiB"];

/** The part of a condition that follows what is measured. */
export function ConditionFields({
  condition,
  invalid,
  onChange,
}: {
  condition: Condition;
  invalid: boolean;
  onChange: (condition: Condition) => void;
}) {
  if ("compare" in condition) {
    return (
      <NumberFields
        condition={condition}
        invalid={invalid}
        onChange={onChange}
      />
    );
  }
  switch (condition.measure) {
    case "connection":
      return (
        <>
          <Select
            aria-label="Is or is not"
            onChange={(event) =>
              onChange({ ...condition, is: event.target.value === "is" })
            }
            options={[
              { label: "is", value: "is" },
              { label: "is not", value: "not" },
            ]}
            value={condition.is ? "is" : "not"}
          />
          <MultiChoice
            label="Server states"
            onChange={(states) => onChange({ ...condition, states })}
            options={CONNECTION_STATES.map((state) => ({
              label: upperFirst(connectionStateLabel(state)),
              value: state,
            }))}
            value={condition.states}
          />
        </>
      );
    case "job":
      return (
        <>
          <MultiChoice
            label="Job results"
            onChange={(results) => onChange({ ...condition, results })}
            options={JOB_RESULTS.map((result) => ({
              label: jobStatusLook(result).label,
              value: result,
            }))}
            value={condition.results}
          />
          <Select
            aria-label="Which jobs"
            onChange={(event) => {
              const jobs = event.target.value as typeof condition.jobs;
              onChange({
                ...condition,
                jobs,
                names: jobs === "any" ? [] : condition.names,
              });
            }}
            options={[
              { label: "any job", value: "any" },
              { label: "only these jobs", value: "only" },
              { label: "all jobs except", value: "except" },
            ]}
            value={condition.jobs}
          />
          {condition.jobs !== "any" && (
            <JobKinds
              names={condition.names}
              onChange={(names) => onChange({ ...condition, names })}
            />
          )}
        </>
      );
    default:
      // "Backup fails" and the like leave nothing to choose.
      return null;
  }
}

function NumberFields({
  condition,
  invalid,
  onChange,
}: {
  condition: NumberCondition | RangeCondition;
  invalid: boolean;
  onChange: (condition: Condition) => void;
}) {
  const { input, rising } = measureById(condition.measure);
  const unit = input === "percent" ? "%" : undefined;
  const sizes = input === "size" && (
    <Select
      aria-label="Unit"
      onChange={(event) =>
        onChange({ ...condition, unit: event.target.value as SizeUnit })
      }
      options={[
        ...(condition.unit === "B" || condition.unit === null
          ? [{ label: "B", value: "B" }]
          : []),
        ...UNITS.map((value) => ({ label: value, value })),
      ]}
      value={condition.unit ?? "B"}
    />
  );

  function changeCompare(compare: Compare | "between") {
    if (compare === "between") {
      if (condition.compare === "between") return;
      const { value } = condition;
      const top = input === "percent" ? "100" : "";
      onChange({
        compare,
        from: rising ? value : "0",
        fromIncluded: Boolean(rising),
        measure: condition.measure,
        to: rising ? top : value,
        toIncluded: !rising,
        unit: condition.unit,
      });
      return;
    }
    onChange({
      compare,
      measure: condition.measure,
      unit: condition.unit,
      value:
        condition.compare === "between"
          ? rising
            ? condition.from
            : condition.to
          : condition.value,
    });
  }

  const number = (
    label: string,
    value: string,
    change: (value: string) => void,
  ) => (
    <span className="alertNumber">
      <TextInput
        aria-invalid={invalid || undefined}
        aria-label={label}
        inputMode="decimal"
        onChange={(event) => change(event.target.value)}
        unit={unit}
        value={value}
      />
    </span>
  );

  return (
    <>
      <Select
        aria-label="Comparison"
        onChange={(event) =>
          changeCompare(event.target.value as Compare | "between")
        }
        options={COMPARE_OPTIONS}
        value={condition.compare}
      />
      {condition.compare === "between" ? (
        <>
          <span className="alertWord">
            {condition.fromIncluded ? "at least" : "above"}
          </span>
          {number("From", condition.from, (from) =>
            onChange({ ...condition, from }),
          )}
          <span className="alertWord">
            {condition.toIncluded ? "and at most" : "and below"}
          </span>
          {number("To", condition.to, (to) => onChange({ ...condition, to }))}
        </>
      ) : (
        number("Limit", condition.value, (value) =>
          onChange({ ...condition, value }),
        )
      )}
      {sizes}
    </>
  );
}

function JobKinds({
  names,
  onChange,
}: {
  names: readonly string[];
  onChange: (names: string[]) => void;
}) {
  // Something else that the rule named stays on offer when it is switched off.
  const [options] = useState(() => jobKindOptions(names));
  return (
    <MultiChoice
      label="Kinds of jobs"
      onChange={onChange}
      options={options}
      value={names}
    />
  );
}
