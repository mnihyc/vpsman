import { EventExpressionEditor } from "../../components/EventExpressionEditor";
import { useConsole } from "../../console/ConsoleContext";
import {
  SCHEDULE_ALERT_EVENT_EXPRESSION_SUGGESTIONS,
  SCHEDULE_EVENT_EXPRESSION_EXAMPLES,
} from "../../eventExpression";
import {
  ALERT_PERMISSION_TEXT,
  type ScheduleDraft,
} from "../../schedules/scheduleDraft";
import { Button, ChoiceCards, Menu, Segmented } from "../../ui/controls";
import { CadenceField } from "./CadenceField";

/** What sets a schedule off: the clock, or an alert that changes. */
export function TriggerField({
  draft,
  error,
  onChange,
}: {
  draft: ScheduleDraft;
  error?: string;
  onChange: (change: Partial<ScheduleDraft>) => void;
}) {
  const { manageAlertSchedules } = useConsole().permissions;
  return (
    <div className="autoPart">
      <Segmented
        label="Trigger"
        onChange={(trigger) =>
          onChange({
            trigger,
            // Each trigger has a choice the other one does not know.
            what:
              trigger === "event" &&
              (draft.what === "keep" || draft.what === "script")
                ? "command"
                : trigger === "cron" && draft.what === "nothing"
                  ? "command"
                  : draft.what,
          })
        }
        options={[
          { label: "At set times", value: "cron" },
          {
            disabled: !manageAlertSchedules && draft.trigger !== "event",
            label: "When an alert changes",
            value: "event",
          },
        ]}
        value={draft.trigger}
      />
      {!manageAlertSchedules && (
        <p className="autoHint">{ALERT_PERMISSION_TEXT}.</p>
      )}
      {draft.trigger === "cron" ? (
        <CadenceField
          error={error}
          onChange={(cron) => onChange({ cron })}
          value={draft.cron}
        />
      ) : (
        <AlertTrigger draft={draft} error={error} onChange={onChange} />
      )}
    </div>
  );
}

function AlertTrigger({
  draft,
  error,
  onChange,
}: {
  draft: ScheduleDraft;
  error?: string;
  onChange: (change: Partial<ScheduleDraft>) => void;
}) {
  return (
    <>
      <div className="autoLabelRow">
        <span className="fieldLabel">Which alerts</span>
        <Menu
          items={SCHEDULE_EVENT_EXPRESSION_EXAMPLES.map((example) => ({
            description: example.detail,
            label: example.label,
            onSelect: () => onChange({ eventExpression: example.expression }),
          }))}
          label="Examples"
          trigger={
            <Button size="sm" variant="link">
              Use an example
            </Button>
          }
        />
      </div>
      <EventExpressionEditor
        ariaLabel="Which alerts"
        descriptions={
          <>
            <p>
              <code>alert.triggered</code> matches when an alert starts,{" "}
              <code>alert.resolved</code> when it clears. Every alternative
              joined with <code>||</code> needs one of them.
            </p>
            <p>
              Narrow it with <code>alert.category:traffic</code>,{" "}
              <code>alert.severity:critical</code> or{" "}
              <code>policy_rule.id = &quot;...&quot;</code>.
            </p>
          </>
        }
        onChange={(eventExpression) => onChange({ eventExpression })}
        suggestions={SCHEDULE_ALERT_EVENT_EXPRESSION_SUGGESTIONS}
        validationError={error}
        value={draft.eventExpression}
      />
      <ChoiceCards
        label="Where it runs"
        onChange={(runOn) => onChange({ runOn })}
        options={[
          {
            description: "If it is one of the servers you choose below",
            label: "The server that raised the alert",
            value: "triggered_only",
          },
          {
            description: "Whichever server the alert is about",
            label: "All chosen servers",
            value: "all_at_once",
          },
        ]}
        value={draft.runOn}
      />
      <p className="autoHint">
        Each change of an alert starts one job. A failed job is not repeated.
      </p>
    </>
  );
}
