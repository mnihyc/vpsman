import { alertSeverityLabel } from "../../alertPresentation";
import { ALERT_EVENT_SEVERITIES } from "../../generated/protocolContracts";
import { Button, DurationInput, Segmented, Select } from "../../ui/controls";
import { Notice } from "../../ui/display";
import { ConditionFields } from "./ConditionFields";
import { ConditionText } from "./ConditionText";
import { overlapWords } from "./endOverlap";
import { FormRow } from "./FormRow";
import { HoldFields } from "./HoldFields";
import { measureById, MEASURES, type MeasureId } from "./measures";
import { MessageFields } from "./MessageFields";
import {
  choicesOf,
  withCondition,
  withOwnEnd,
  withText,
  type CheckDraft,
  type ConditionPart,
} from "./ruleDraft";
import type { CheckProblems } from "./ruleProblems";

const ONGOING_HOLD = {
  for: "once it lasts",
  now: "at once",
  times: "once it is reported",
};
const ONE_TIME_HOLD = { now: "every time", times: "once it happens" };
const END_HOLD = {
  for: "once that lasts",
  now: "at once",
  times: "once that is reported",
};
const SEVERITIES = [...ALERT_EVENT_SEVERITIES].reverse().map((value) => ({
  label: alertSeverityLabel(value),
  value: value as string,
}));

/** One check: what it watches, when it raises an alert, and when that ends. */
export function CheckFields({
  check,
  onChange,
  onMeasure,
  problems,
  stored,
}: {
  check: CheckDraft;
  onChange: (check: CheckDraft) => void;
  onMeasure: (measure: MeasureId) => void;
  problems: CheckProblems;
  /** The check as it was when the editor opened, or null for a new one. */
  stored: CheckDraft | null;
}) {
  const once = check.kind === "occurrence";
  const { when } = check.choices;
  return (
    <div className="alertForm">
      <FormRow
        action={<TextToggle check={check} onChange={onChange} part="when" />}
        error={problems.when}
        hint={when && measureHint(when.measure)}
        label="What to watch"
      >
        {when ? (
          <>
            <MeasureSelect onChange={onMeasure} value={when.measure} />
            <ConditionFields
              condition={when}
              invalid={Boolean(problems.when)}
              onChange={(condition) =>
                onChange(
                  withCondition(check, "when", condition, stored?.when ?? null),
                )
              }
            />
          </>
        ) : (
          <ConditionText
            invalid={Boolean(problems.when)}
            label="Condition"
            onChange={(text) => onChange(withText(check, "when", text))}
            onMeasure={onMeasure}
            source={check.source}
            value={check.when}
          />
        )}
      </FormRow>
      <FormRow error={problems.hold} label="Raise the alert">
        <HoldFields
          hold={check.hold}
          invalid={Boolean(problems.hold)}
          labels={once ? ONE_TIME_HOLD : ONGOING_HOLD}
          onChange={(hold) => onChange({ ...check, hold })}
        />
        {once && check.hold.kind === "times" && (
          <CountAcross check={check} onChange={onChange} />
        )}
      </FormRow>
      <FormRow label="Severity">
        <Segmented
          label="Severity"
          onChange={(severity) => onChange({ ...check, severity })}
          options={SEVERITIES}
          value={check.severity}
        />
      </FormRow>
      {once ? (
        <FormRow
          error={problems.closeAfter}
          hint="Anyone who may change alerts can also close it earlier."
          label="End the alert"
        >
          <span className="alertWord">by itself after</span>
          <span className="alertDuration">
            <DurationInput
              aria-invalid={problems.closeAfter ? true : undefined}
              label="End the alert after"
              onChange={(closeAfter) => onChange({ ...check, closeAfter })}
              value={check.closeAfter}
            />
          </span>
        </FormRow>
      ) : (
        <EndRow
          check={check}
          onChange={onChange}
          problems={problems}
          stored={stored}
        />
      )}
      <MessageFields check={check} onChange={onChange} problems={problems} />
    </div>
  );
}

function EndRow({
  check,
  onChange,
  problems,
  stored,
}: {
  check: CheckDraft;
  onChange: (check: CheckDraft) => void;
  problems: CheckProblems;
  stored: CheckDraft | null;
}) {
  const { clear, when } = check.choices;
  const both = overlapWords(check);
  // "Tunnel check fails" has no other value to wait for, only its opposite.
  const mayOwn =
    check.endsOwn || !when || measureById(when.measure).input !== "fixed";
  return (
    <FormRow
      action={
        check.endsOwn && (
          <TextToggle check={check} onChange={onChange} part="clear" />
        )
      }
      error={problems.clear ?? problems.clearHold}
      label="End the alert"
      note={
        both && (
          <Notice
            title="The alert would start and end again and again"
            tone="warn"
          >
            {both}: then the start and the end are true at the same time. Choose
            values that do not meet.
          </Notice>
        )
      }
    >
      {mayOwn ? (
        <Select
          aria-label="What ends the alert"
          onChange={(event) =>
            onChange(
              withOwnEnd(
                check,
                event.target.value === "own",
                stored?.source === check.source ? stored.clear || null : null,
              ),
            )
          }
          options={[
            { label: "when it is no longer true", value: "auto" },
            { label: "when something else is true", value: "own" },
          ]}
          value={check.endsOwn ? "own" : "auto"}
        />
      ) : (
        <span className="alertWord">when it is no longer true,</span>
      )}
      {check.endsOwn &&
        (clear ? (
          <>
            {"compare" in clear && (
              <span className="alertWord">
                {measureById(clear.measure).label}
              </span>
            )}
            {clear.measure === "connection" && (
              <span className="alertWord">Server</span>
            )}
            <ConditionFields
              condition={clear}
              invalid={Boolean(problems.clear)}
              onChange={(condition) =>
                onChange(
                  withCondition(
                    check,
                    "clear",
                    condition,
                    stored?.clear || null,
                  ),
                )
              }
            />
          </>
        ) : (
          <ConditionText
            invalid={Boolean(problems.clear)}
            label="Condition that ends the alert"
            onChange={(text) => onChange(withText(check, "clear", text))}
            source={check.source}
            value={check.clear}
          />
        ))}
      <HoldFields
        hold={check.clearHold}
        invalid={Boolean(problems.clearHold)}
        labels={END_HOLD}
        onChange={(clearHold) => onChange({ ...check, clearHold })}
      />
    </FormRow>
  );
}

/**
 * Switches one condition between choices and the text behind them. A text that
 * says more than the choices can say stays text.
 */
function TextToggle({
  check,
  onChange,
  part,
}: {
  check: CheckDraft;
  onChange: (check: CheckDraft) => void;
  part: ConditionPart;
}) {
  const written = check.choices[part] === null;
  const choices = written ? choicesOf(check, part) : null;
  if (written && !choices) return null;
  return (
    <Button
      onClick={() =>
        onChange(
          written
            ? { ...check, choices: { ...check.choices, [part]: choices } }
            : withText(check, part, check[part]),
        )
      }
      size="sm"
      variant="link"
    >
      {written ? "Use choices" : "Write as text"}
    </Button>
  );
}

function CountAcross({
  check,
  onChange,
}: {
  check: CheckDraft;
  onChange: (check: CheckDraft) => void;
}) {
  if (check.source === "job.terminal") {
    return <span className="alertWord">in total</span>;
  }
  return (
    <Select
      aria-label="What is counted together"
      onChange={(event) =>
        onChange({
          ...check,
          countAcross: event.target.value as CheckDraft["countAcross"],
        })
      }
      options={[
        { label: "on the same server", value: "server" },
        { label: "in total", value: "all" },
      ]}
      value={check.countAcross}
    />
  );
}

const GROUPS = [...new Set(MEASURES.map((measure) => measure.group))];

function MeasureSelect({
  onChange,
  value,
}: {
  onChange: (measure: MeasureId) => void;
  value: MeasureId;
}) {
  return (
    <Select
      aria-label="What to watch"
      onChange={(event) => onChange(event.target.value as MeasureId)}
      value={value}
    >
      {GROUPS.map((group) => (
        <optgroup key={group} label={group}>
          {MEASURES.filter(
            (measure) =>
              measure.group === group &&
              (!measure.hidden || measure.id === value),
          ).map((measure) => (
            <option key={measure.id} value={measure.id}>
              {measure.label}
            </option>
          ))}
        </optgroup>
      ))}
    </Select>
  );
}

/** What people would otherwise find out only when an alert is missing. */
function measureHint(measure: MeasureId): string | null {
  if (measure === "connection") {
    return "A silent server counts as offline 5 minutes after its last contact, unless the control plane is set up differently. The time below comes on top.";
  }
  if (measure === "traffic_quota" || measure.endsWith("_share")) {
    return "Servers without a traffic quota have nothing to compare, so they are left out.";
  }
  if (measure.startsWith("traffic_")) {
    return "Counted from the start of each server's billing period.";
  }
  return null;
}
