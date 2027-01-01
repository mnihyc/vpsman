import { keepsText } from "../../backups/cleanup";
import { LazyDetails, RequestDetails } from "../../components/RequestDetails";
import { useConsole } from "../../console/ConsoleContext";
import {
  scheduleErrorText,
  scheduleOperation,
} from "../../schedules/scheduleState";
import { missedRunsOf } from "../../schedules/scheduleDraft";
import type { BackupPolicyRecord } from "../../types";
import {
  CopyValue,
  Empty,
  Facts,
  LoadingRows,
  Time,
} from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { RecentRuns } from "../automation/RecentRuns";
import { runOptionsText } from "../automation/RunOptions";
import {
  DeleteSchedule,
  ScheduleButtons,
  ScheduleStatus,
  ServerListValue,
  WhenItRuns,
} from "../automation/ScheduleSheet";
import type { ScheduleActions } from "../automation/useScheduleActions";
import type { PlanRow } from "./PlansPage";

/** One backup plan: what it backs up, how it is doing, what can be done. */
export function PlanSheet({
  actions,
  id,
  loading,
  onCleanUp,
  onClose,
  onEdit,
  row,
}: {
  actions: ScheduleActions;
  /** The plan named in the address; null keeps the sheet closed. */
  id: string | null;
  loading: boolean;
  onCleanUp: (planId: string) => void;
  onClose: () => void;
  onEdit: (tab: "copy" | "edit") => void;
  row: PlanRow | null;
}) {
  const { permissions } = useConsole();
  return (
    <Sheet
      actions={
        row && (
          <DeleteSchedule
            actions={actions}
            onDeleted={onClose}
            schedule={row.schedule}
          />
        )
      }
      footer={
        row && (
          <ScheduleButtons
            actions={actions}
            extra={[
              {
                disabledReason: permissions.manageBackups
                  ? null
                  : "Your account may not remove backups",
                label: "Clean up old backups",
                onSelect: () => onCleanUp(row.plan.schedule_id),
              },
            ]}
            onEdit={onEdit}
            outdated={row.facts.outdated}
            schedule={row.schedule}
          />
        )
      }
      onClose={onClose}
      open={id !== null}
      size="lg"
      title={row?.plan.name ?? "Backup plan"}
    >
      {row ? (
        <div className="autoSheet">
          {actions.problem}
          <ScheduleStatus schedule={row.schedule} state={row.facts.state} />
          <PlanFacts actions={actions} row={row} />
          <section>
            <h3>Recent runs</h3>
            <RecentRuns
              failure={
                row.schedule.last_job_id
                  ? null
                  : scheduleErrorText(row.schedule.last_error)
              }
              query={`schedule_id = "${row.plan.schedule_id}"`}
              runsStarted={actions.runsStarted}
            />
          </section>
          <PlanDetails row={row} />
        </div>
      ) : loading ? (
        <LoadingRows label="Loading the plan" rows={4} />
      ) : (
        <Empty title="Backup plan not found">
          Check the link. This plan may have been deleted.
        </Empty>
      )}
    </Sheet>
  );
}

function PlanFacts({
  actions,
  row: { facts, plan, schedule },
}: {
  actions: ScheduleActions;
  row: PlanRow;
}) {
  return (
    <Facts
      items={[
        { label: "Backs up", value: <PlanContents plan={plan} /> },
        {
          label: "When",
          value: <WhenItRuns cron={plan.cron_expr} runs={plan.next_runs} />,
        },
        {
          label: "Servers",
          value: (
            <ServerListValue
              onUpdate={
                facts.outdated && !actions.pending && !actions.denied
                  ? () => actions.updateServers([schedule])
                  : null
              }
              serverIds={plan.target_client_ids}
            />
          ),
        },
        {
          label: "Keeps",
          value: (
            <>
              <span>{keepsText(plan)}</span>
              <span className="muted">
                Older ones stay until somebody cleans up, unless the worker is
                set to do it
              </span>
            </>
          ),
        },
        {
          label: "Options",
          value: runOptionsText(
            {
              maxFailures: plan.max_failures,
              missedRuns: missedRunsOf(plan.catch_up_policy),
              missedRunsLimit: plan.catch_up_limit,
              retryDelaySecs: plan.retry_delay_secs,
            },
            "cron",
          ),
        },
        plan.rotation_generation
          ? { label: "Label", value: plan.rotation_generation }
          : null,
      ]}
    />
  );
}

/** Every path, because "and 3 more" hides exactly what somebody checks for. */
export function PlanContents({
  plan,
}: {
  plan: Pick<
    BackupPolicyRecord,
    "follow_symlinks" | "include_config" | "missing_path_policy" | "paths"
  >;
}) {
  return (
    <>
      {plan.paths.length > 0 && (
        <ul className="bakPaths">
          {plan.paths.map((path) => (
            <li key={path}>
              <code>{path}</code>
            </li>
          ))}
        </ul>
      )}
      {plan.include_config && <span>Agent settings</span>}
      {plan.paths.length > 0 && (
        <span className="muted">
          {plan.missing_path_policy === "skip"
            ? "Missing paths are skipped"
            : "Fails when a path is missing"}
          {plan.follow_symlinks && ", links are followed"}
        </span>
      )}
    </>
  );
}

function PlanDetails({ row: { plan, schedule } }: { row: PlanRow }) {
  const operation = scheduleOperation(schedule);
  const facts = [
    {
      label: "Plan ID",
      value: <CopyValue label="plan ID" value={plan.schedule_id} />,
    },
    {
      label: "Cron, UTC",
      value: <CopyValue label="cron expression" value={plan.cron_expr} />,
    },
    {
      label: "Server filter",
      value: (
        <CopyValue label="server filter" value={plan.selector_expression} />
      ),
    },
    { label: "Revision", value: String(plan.definition_revision) },
    { label: "Created", value: <Time value={plan.created_at} /> },
    { label: "Changed", value: <Time value={plan.updated_at} /> },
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
