import { ChevronDown, Trash2 } from "lucide-react";
import { ServerNames } from "../../components/ServerPicker";
import { LazyDetails, RequestDetails } from "../../components/RequestDetails";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { serverCount } from "../../runTargets";
import { scheduleProgram } from "../../schedules/whatRuns";
import { describeCron } from "../../schedules/cadence";
import { missedRunsOf } from "../../schedules/scheduleDraft";
import {
  scheduleErrorText,
  scheduleOperation,
  type ScheduleState,
} from "../../schedules/scheduleState";
import type { ScheduleRecord } from "../../types";
import {
  Button,
  IconButton,
  Menu,
  type MenuItem,
} from "../../ui/controls";
import {
  CodeBlock,
  CopyValue,
  Empty,
  Facts,
  LoadingRows,
  Status,
  Time,
  type Fact,
} from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { formatMoments } from "../../utils";
import { RecentRuns } from "./RecentRuns";
import { runOptionsText } from "./RunOptions";
import type { ScheduleFacts } from "./SchedulesPage";
import type { ScheduleActions } from "./useScheduleActions";

/** One schedule: what it does, how it is doing, and everything to do with it. */
export function ScheduleSheet({
  actions,
  facts,
  id,
  onClose,
  onEdit,
  schedule,
}: {
  actions: ScheduleActions;
  facts: ScheduleFacts | undefined;
  /** The schedule named in the address; null keeps the sheet closed. */
  id: string | null;
  onClose: () => void;
  onEdit: (tab: "copy" | "edit") => void;
  schedule: ScheduleRecord | null;
}) {
  const { schedulesKnown, schedulesLoading, schedulesError, loadSchedules } = useConsole().dashboard;
  return (
    <Sheet
      actions={
        schedule && (
          <DeleteSchedule
            actions={actions}
            onDeleted={onClose}
            schedule={schedule}
          />
        )
      }
      footer={
        schedule && (
          <ScheduleButtons
            actions={actions}
            onEdit={onEdit}
            outdated={facts?.outdated ?? false}
            schedule={schedule}
          />
        )
      }
      onClose={onClose}
      open={id !== null}
      size="lg"
      title={schedule?.name ?? "Schedule"}
    >
      {schedule && facts ? (
        <div className="autoSheet">
          {actions.problem}
          <ScheduleStatus schedule={schedule} state={facts.state} />
          <Facts items={scheduleFactItems(schedule, facts, actions)} />
          <section>
            <h3>Recent runs</h3>
            <RecentRuns
              failure={
                schedule.last_job_id
                  ? null
                  : scheduleErrorText(schedule.last_error)
              }
              query={`schedule_id = "${schedule.id}"`}
              runsStarted={actions.runsStarted}
            />
          </section>
          <ScheduleDetails schedule={schedule} />
        </div>
      ) : schedulesKnown && !schedulesLoading ? (
        <Empty
          title={schedulesError ? "Could not check this schedule" : "Schedule not found"}
          actions={<Button onClick={loadSchedules}>Refresh schedules</Button>}
        >
          {schedulesError ?? "Check the link. This schedule may have been deleted."}
        </Empty>
      ) : (
        <LoadingRows label="Loading the schedule" rows={4} />
      )}
    </Sheet>
  );
}

/** The state in words, with the sentence that says what to do about it. */
export function ScheduleStatus({
  schedule,
  state,
}: {
  schedule: Pick<ScheduleRecord, "last_error">;
  state: ScheduleState;
}) {
  const error =
    state.code === "failing" || state.code === "retrying"
      ? scheduleErrorText(schedule.last_error)
      : null;
  return (
    <div className="autoStatus">
      <Status tone={state.tone}>
        <strong>{state.label}</strong>
      </Status>
      {(state.detail || error) && (
        <p>
          {error && `Last error: ${error}. `}
          {state.detail}
        </p>
      )}
    </div>
  );
}

function scheduleFactItems(
  schedule: ScheduleRecord,
  { outdated, what }: ScheduleFacts,
  actions: ScheduleActions,
): Array<Fact | false> {
  const event = schedule.trigger_kind === "event";
  const script = schedule.operation?.type === "shell_script";
  const program = event ? what.text : scheduleProgram(schedule.operation);
  return [
    {
      label: script ? "Script" : "Runs",
      value:
        what.code && program !== null ? (
          <CodeBlock copyLabel={script ? "Copy script" : "Copy command"} wrap>
            {program}
          </CodeBlock>
        ) : (
          what.text
        ),
    },
    schedule.operation?.type === "shell" &&
      schedule.operation.pty && {
        label: "Terminal",
        value: "The command gets one",
      },
    {
      label: "When",
      value: event ? (
        <>
          <span>When an alert matches</span>
          <CodeBlock copyLabel={null} wrap>
            {schedule.event_expression ?? ""}
          </CodeBlock>
        </>
      ) : (
        <WhenItRuns cron={schedule.cron_expr ?? ""} runs={schedule.next_runs} />
      ),
    },
    event && {
      label: "Where",
      value:
        schedule.run_on === "triggered_only"
          ? "Only on the server that raised the alert"
          : "On all its servers",
    },
    {
      label: "Servers",
      value: (
        <>
          <ServerListValue
            onUpdate={
              outdated && !actions.pending && !actions.denied
                ? () => actions.updateServers([schedule])
                : null
            }
            serverIds={schedule.target_client_ids}
          />
          <span className="muted">
            Chosen with <code>{schedule.selector_expression}</code>
          </span>
        </>
      ),
    },
    {
      label: "Options",
      value: runOptionsText(
        {
          maxFailures: schedule.max_failures,
          missedRuns: missedRunsOf(schedule.catch_up_policy),
          missedRunsLimit: schedule.catch_up_limit ?? 1,
          retryDelaySecs: schedule.retry_delay_secs ?? 0,
        },
        schedule.trigger_kind,
        schedule.max_timeout_secs,
      ),
    },
  ];
}

/** "Every day at 03:00 UTC" and its cron expression, then the next runs in
 * the operator's own time. */
export function WhenItRuns({
  cron,
  runs,
}: {
  cron: string;
  runs: readonly string[];
}) {
  const words = describeCron(cron);
  const upcoming = runs.filter((run) => Date.parse(run) > Date.now());
  return (
    <>
      <span>
        {words} <code>{cron}</code>
      </span>
      {upcoming.length > 0 && (
        <span className="muted">{formatMoments(upcoming)} your time</span>
      )}
    </>
  );
}

/** The saved servers; the names are one click away. */
export function ServerListValue({
  onUpdate,
  serverIds,
}: {
  /** Set when the saved filter matches other servers now. */
  onUpdate: (() => void) | null;
  serverIds: readonly string[];
}) {
  const { byId, name } = useServers();
  const known = serverIds.flatMap((id) => byId.get(id) ?? []);
  const gone = serverIds.filter((id) => !byId.has(id));
  return (
    <>
      <span>
        {known.length > 0 ? (
          <ServerNames servers={known}>
            {serverCount(serverIds.length)}
          </ServerNames>
        ) : (
          serverCount(serverIds.length)
        )}
        {serverIds.length > 0 && serverIds.length <= 3 && (
          <span className="muted"> {serverIds.map(name).join(", ")}</span>
        )}
      </span>
      {gone.length > 0 && (
        <span className="muted">
          {gone.length === 1
            ? "1 of them no longer exists"
            : `${gone.length} of them no longer exist`}
        </span>
      )}
      {onUpdate && (
        <span>
          Its filter matches other servers now.{" "}
          <Button onClick={onUpdate} size="sm" variant="link">
            Review the changes
          </Button>
        </span>
      )}
    </>
  );
}

/** What can be done with a schedule or a backup plan, at the foot of its sheet. */
export function ScheduleButtons({
  actions,
  extra = [],
  onEdit,
  outdated,
  schedule,
}: {
  actions: ScheduleActions;
  /** Entries of the menu that only one of the two kinds has. */
  extra?: MenuItem[];
  onEdit: (tab: "copy" | "edit") => void;
  outdated: boolean;
  schedule: ScheduleRecord;
}) {
  const paused = !schedule.enabled || schedule.deferred_until !== null;
  const until =
    schedule.enabled &&
    schedule.deferred_until !== null &&
    Date.parse(schedule.deferred_until) > Date.now();
  const resumable = !schedule.enabled || until;
  return (
    <>
      <span className="btnRow" data-align="start">
        {paused && resumable && (
          <Button
            disabledReason={actions.blocked(schedule, "resume")}
            onClick={() => actions.resume(schedule)}
          >
            Resume
          </Button>
        )}
        {schedule.enabled && (
          <Button
            disabledReason={actions.blocked(schedule, "pause")}
            onClick={() => actions.pause(schedule)}
          >
            Pause
          </Button>
        )}
        <Menu
          items={[
            schedule.enabled && {
              disabledReason: actions.blocked(schedule, "pause_until"),
              label: "Pause until",
              onSelect: () => actions.askPauseUntil(schedule),
            },
            {
              disabledReason:
                actions.denied ??
                (outdated
                  ? null
                  : "Its saved servers are the ones that match now"),
              label: "Update servers",
              onSelect: () => actions.updateServers([schedule]),
            },
            {
              disabledReason: actions.editDenied(schedule),
              label: "Duplicate",
              onSelect: () => onEdit("copy"),
            },
            ...extra,
          ]}
          label={`More for ${schedule.name}`}
          trigger={<Button iconRight={ChevronDown}>More</Button>}
        />
      </span>
      {schedule.trigger_kind === "cron" && (
        <Button
          disabledReason={actions.blocked(schedule, "run")}
          onClick={() => actions.runNow(schedule)}
        >
          Run now
        </Button>
      )}
      <Button
        disabledReason={actions.editDenied(schedule)}
        onClick={() => onEdit("edit")}
        variant="primary"
      >
        Edit
      </Button>
    </>
  );
}

/** Stands in the head of the sheet, away from what is done every day. */
export function DeleteSchedule({
  actions,
  onDeleted,
  schedule,
}: {
  actions: ScheduleActions;
  onDeleted: () => void;
  schedule: ScheduleRecord;
}) {
  return (
    <IconButton
      disabledReason={actions.blocked(schedule, "delete")}
      icon={Trash2}
      label="Delete"
      onClick={() => actions.remove(schedule, onDeleted)}
    />
  );
}

function ScheduleDetails({ schedule }: { schedule: ScheduleRecord }) {
  const operation = scheduleOperation(schedule);
  const facts: Array<Fact | false> = [
    {
      label: "Schedule ID",
      value: <CopyValue label="schedule ID" value={schedule.id} />,
    },
    schedule.target_client_ids.length > 0 && {
      label: "Fixed target IDs",
      value: (
        <CodeBlock copyLabel="Copy fixed target IDs" wrap>
          {schedule.target_client_ids.join("\n")}
        </CodeBlock>
      ),
    },
    schedule.cron_expr !== null && {
      label: "Cron, UTC",
      value: <CopyValue label="cron expression" value={schedule.cron_expr} />,
    },
    {
      label: "Server filter",
      value: (
        <CopyValue label="server filter" value={schedule.selector_expression} />
      ),
    },
    schedule.event_armed_at !== null && {
      label: "Listening since",
      value: <Time value={schedule.event_armed_at} />,
    },
    { label: "Revision", value: String(schedule.definition_revision) },
    { label: "Created", value: <Time value={schedule.created_at} /> },
    { label: "Changed", value: <Time value={schedule.updated_at} /> },
  ];
  return (
    <LazyDetails>
      {() =>
        operation ? (
          <RequestDetails facts={facts} operation={operation} />
        ) : (
          <Facts items={facts} />
        )
      }
    </LazyDetails>
  );
}
