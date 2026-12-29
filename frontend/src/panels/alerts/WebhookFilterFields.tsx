import {
  alertCategoryLabel,
  alertSeverityLabel,
} from "../../alertPresentation";
import { EventExpressionEditor } from "../../components/EventExpressionEditor";
import { ServerPicker } from "../../components/ServerPicker";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { WEBHOOK_EXPRESSION_SUGGESTIONS } from "../../eventExpression";
import {
  ALERT_EVENT_CATEGORIES,
  ALERT_EVENT_SEVERITIES,
  JOB_TERMINAL_STATUSES,
} from "../../generated/protocolContracts";
import { jobStatusLook } from "../../jobLabels";
import { Button, Segmented, Select } from "../../ui/controls";
import { Disclosure } from "../../ui/page";
import { upperFirst } from "./checkWords";
import { FormRow, MultiChoice } from "./FormRow";
import {
  defaultWebhookFilter,
  readWebhookFilter,
  SCHEDULE_EVENTS,
  SERVER_CHANGES,
  TIMER_INTERVALS,
  webhookFilterText,
  type AlertFilter,
  type WebhookFilter,
  type WebhookTopic,
} from "./webhookFilter";
import type { WebhookDraft } from "./webhookDraft";
import {
  SCHEDULE_EVENT_LABELS,
  SERVER_CHANGE_LABELS,
  serverWords,
  TIMER_LABELS,
} from "./webhookWords";

const TOPICS: ReadonlyArray<{ label: string; value: WebhookTopic }> = [
  { label: "an alert", value: "alerts" },
  { label: "a job ends", value: "jobs" },
  { label: "a server", value: "servers" },
  { label: "a scheduled run", value: "schedules" },
  { label: "time passes", value: "timer" },
  { label: "something else", value: "custom" },
];
const SEVERITIES = [...ALERT_EVENT_SEVERITIES].reverse().map((value) => ({
  label: alertSeverityLabel(value),
  value: value as string,
}));

type FilterPart = Pick<WebhookDraft, "filter" | "limited">;

/** When a webhook sends: choices for common events, an expression for the rest. */
export function WebhookFilterFields({
  draft,
  onChange: change,
  problem,
}: {
  draft: WebhookDraft;
  onChange: (part: Partial<FilterPart>) => void;
  problem: string | undefined;
}) {
  const { filter } = draft;
  const custom = filter.topic === "custom";
  const onChange = (next: WebhookFilter) => change({ filter: next });
  const readable = custom ? readWebhookFilter(filter.text) : null;
  const toggle = custom ? (
    readable &&
    readable.topic !== "custom" && (
      <Button
        onClick={() =>
          change({ filter: readable, limited: readable.servers !== "" })
        }
        size="sm"
        variant="link"
      >
        Use choices
      </Button>
    )
  ) : (
    <Button
      onClick={() =>
        onChange({
          text: webhookFilterText(filter, draft.storedExpression),
          topic: "custom",
        })
      }
      size="sm"
      variant="link"
    >
      Write as text
    </Button>
  );
  return (
    <>
      <FormRow
        action={toggle}
        error={custom ? undefined : problem}
        label="Send a message when"
      >
        <Select
          aria-label="What happens"
          onChange={(event) => {
            onChange(withTopic(filter, event.target.value as WebhookTopic));
          }}
          options={TOPICS}
          value={filter.topic}
        />
        <Edges filter={filter} onChange={onChange} />
      </FormRow>
      {custom ? (
        <EventExpressionEditor
          ariaLabel="Condition"
          descriptions={<ExpressionHelp />}
          onChange={(text) => onChange({ text, topic: "custom" })}
          suggestions={WEBHOOK_EXPRESSION_SUGGESTIONS}
          validationError={problem}
          value={filter.text}
        />
      ) : (
        <Narrowing
          filter={filter}
          limited={draft.limited}
          onChange={onChange}
          onLimitedChange={(limited) =>
            change({
              filter: limited ? filter : { ...filter, servers: "" },
              limited,
            })
          }
        />
      )}
    </>
  );
}

/** Another kind of event, still about the servers that were chosen. */
function withTopic(filter: WebhookFilter, topic: WebhookTopic): WebhookFilter {
  if (topic === filter.topic) return filter;
  const next = defaultWebhookFilter(topic);
  return next.topic === "custom" || filter.topic === "custom"
    ? next
    : { ...next, servers: filter.servers };
}

/** "starts", "clears": which moment of the thing that happens. */
function Edges({
  filter,
  onChange,
}: {
  filter: WebhookFilter;
  onChange: (filter: WebhookFilter) => void;
}) {
  switch (filter.topic) {
    case "alerts":
      return (
        <MultiChoice
          label="Moments"
          onChange={(chosen) =>
            onChange({
              ...filter,
              clears: chosen.includes("clears"),
              starts: chosen.includes("starts"),
            })
          }
          options={[
            { label: "Starts", value: "starts" },
            { label: "Clears", value: "clears" },
          ]}
          value={[
            ...(filter.starts ? ["starts"] : []),
            ...(filter.clears ? ["clears"] : []),
          ]}
        />
      );
    case "servers":
      return (
        <MultiChoice
          label="Changes"
          onChange={(becomes) => onChange({ ...filter, becomes })}
          options={SERVER_CHANGES.map((value) => ({
            label: upperFirst(SERVER_CHANGE_LABELS[value]),
            value,
          }))}
          value={filter.becomes}
        />
      );
    case "schedules":
      return (
        <MultiChoice
          label="Moments"
          onChange={(events) => onChange({ ...filter, events })}
          options={SCHEDULE_EVENTS.map((value) => ({
            label: upperFirst(SCHEDULE_EVENT_LABELS[value]),
            value,
          }))}
          value={filter.events}
        />
      );
    case "timer":
      return (
        <Select
          aria-label="How often"
          onChange={(event) =>
            onChange({
              ...filter,
              every: event.target.value as typeof filter.every,
            })
          }
          options={TIMER_INTERVALS.map((value) => ({
            label: TIMER_LABELS[value],
            value,
          }))}
          value={filter.every}
        />
      );
    case "jobs":
    case "custom":
      return null;
  }
}

type NarrowingProps = {
  filter: Exclude<WebhookFilter, { topic: "custom" }>;
  limited: boolean;
  onChange: (filter: WebhookFilter) => void;
  onLimitedChange: (limited: boolean) => void;
};

/** What the event has to be about. Nothing chosen means any. */
function Narrowing(props: NarrowingProps) {
  const { filter, onChange } = props;
  return (
    <>
      {filter.topic === "alerts" && (
        <>
          <FormRow
            hint={filter.severities.length === 0 && "None chosen means any."}
            label="Severity"
          >
            <MultiChoice
              label="Severities"
              onChange={(severities) => onChange({ ...filter, severities })}
              options={SEVERITIES}
              value={filter.severities}
            />
          </FormRow>
          <FormRow label="Rule">
            <RuleChoice
              onChange={(rule) => onChange({ ...filter, rule })}
              rule={filter.rule}
            />
          </FormRow>
        </>
      )}
      {filter.topic === "jobs" && (
        <FormRow
          hint={filter.results.length === 0 && "None chosen means any."}
          label="Result"
        >
          <MultiChoice
            label="Results"
            onChange={(results) => onChange({ ...filter, results })}
            options={JOB_TERMINAL_STATUSES.map((value) => ({
              label: jobStatusLook(value).label,
              value: value as string,
            }))}
            value={filter.results}
          />
        </FormRow>
      )}
      {(filter.topic === "jobs" || filter.topic === "schedules") && (
        <FormRow label="Schedule">
          <ScheduleChoice
            any={filter.topic === "jobs" ? "any job" : "any schedule"}
            onChange={(schedule) => onChange({ ...filter, schedule })}
            schedule={filter.schedule}
          />
        </FormRow>
      )}
      <MoreFilters {...props} />
    </>
  );
}

function MoreFilters({
  filter,
  limited,
  onChange,
  onLimitedChange,
}: NarrowingProps) {
  const { name } = useServers();
  const kinds = filter.topic === "alerts" ? filter.categories : [];
  const summary = [
    kinds.length > 0 && kinds.map(alertCategoryLabel).join(", "),
    limited ? serverWords(filter.servers, name) : "any server",
  ].filter(Boolean);
  return (
    <Disclosure
      label={filter.topic === "alerts" ? "Kind and servers" : "Servers"}
      needed={kinds.length > 0 || limited}
      summary={summary.join(", ")}
    >
      <div className="alertForm">
        {filter.topic === "alerts" && (
          <FormRow
            hint={kinds.length === 0 && "None chosen means any."}
            label="Kind of alert"
          >
            <MultiChoice
              label="Kinds of alert"
              onChange={(categories) => onChange({ ...filter, categories })}
              options={ALERT_EVENT_CATEGORIES.map((value) => ({
                label: alertCategoryLabel(value),
                value: value as string,
              }))}
              value={filter.categories}
            />
          </FormRow>
        )}
        <FormRow
          hint={
            limited &&
            filter.topic === "alerts" &&
            "Alerts about jobs belong to no server, so they are not sent with this choice."
          }
          label="About which servers"
        >
          <Segmented
            label="About which servers"
            onChange={(next) => onLimitedChange(next === "some")}
            options={[
              { label: "Any", value: "any" },
              { label: "Only some", value: "some" },
            ]}
            value={limited ? "some" : "any"}
          />
        </FormRow>
        {limited && (
          <ServerPicker
            onChange={(servers) => onChange({ ...filter, servers })}
            value={filter.servers}
          />
        )}
      </div>
    </Disclosure>
  );
}

function RuleChoice({
  onChange,
  rule,
}: {
  onChange: (rule: AlertFilter["rule"]) => void;
  rule: AlertFilter["rule"];
}) {
  const { dashboard } = useConsole();
  const rules = dashboard.fleetAlertPolicies;
  const chosen =
    rule &&
    rules.find((candidate) =>
      rule.kind === "rule"
        ? candidate.id === rule.id
        : candidate.rules.some((check) => check.id === rule.id),
    );
  return (
    <>
      <Select
        aria-label="Rule"
        onChange={(event) =>
          onChange(
            event.target.value ? { id: event.target.value, kind: "rule" } : null,
          )
        }
        options={[
          { label: "any rule", value: "" },
          ...rules.map(({ id, name }) => ({ label: name, value: id })),
          ...(rule && !chosen
            ? [{ label: "a rule that no longer exists", value: rule.id }]
            : []),
        ]}
        value={chosen?.id ?? rule?.id ?? ""}
      />
      {chosen && chosen.rules.length > 1 && (
        <Select
          aria-label="Check"
          onChange={(event) =>
            onChange(
              event.target.value
                ? { id: event.target.value, kind: "check" }
                : { id: chosen.id, kind: "rule" },
            )
          }
          options={[
            { label: "any of its checks", value: "" },
            ...chosen.rules.map(({ id, name }) => ({ label: name, value: id })),
          ]}
          value={rule?.kind === "check" ? rule.id : ""}
        />
      )}
    </>
  );
}

function ScheduleChoice({
  any,
  onChange,
  schedule,
}: {
  any: string;
  onChange: (schedule: string | null) => void;
  schedule: string | null;
}) {
  const { dashboard } = useConsole();
  const schedules = dashboard.schedules.filter(
    (candidate) => !candidate.deleted_at || candidate.id === schedule,
  );
  const known = schedules.some(({ id }) => id === schedule);
  return (
    <Select
      aria-label="Schedule"
      onChange={(event) => onChange(event.target.value || null)}
      options={[
        { label: any, value: "" },
        ...schedules.map(({ id, name }) => ({ label: name, value: id })),
        ...(schedule && !known
          ? [{ label: "a schedule that no longer exists", value: schedule }]
          : []),
      ]}
      value={schedule ?? ""}
    />
  );
}

function ExpressionHelp() {
  return (
    <>
      <p>
        Name the event first, then narrow it down:{" "}
        <code>alert.triggered &amp;&amp; alert.severity:critical</code>.
      </p>
      <p>
        One message for each finished job:{" "}
        <code>event.kind = &quot;job.status&quot;</code>. One for each server of a
        job: <code>event.kind = &quot;job.target.status&quot;</code>. Add{" "}
        <code>job.source_schedule_id = &quot;…&quot;</code> for the runs of one
        schedule.
      </p>
      <p>
        One rule: <code>policy.id = &quot;…&quot;</code>. One check of a rule:{" "}
        <code>policy_rule.id = &quot;…&quot;</code>. Both IDs are in the technical
        details of the rule.
      </p>
      <p>
        A condition on servers, such as <code>tag:edge</code>, leaves out events
        that belong to no server, for example alerts about jobs.
      </p>
    </>
  );
}
