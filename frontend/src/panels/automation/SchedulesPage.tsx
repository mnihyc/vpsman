import { Pencil, Plus } from "lucide-react";
import { useEffect, useMemo } from "react";
import { isBackupPlan } from "../../backups/planSchedule";
import {
  ConsoleDataGrid,
  useMediaQuery,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { ScopeEmpty } from "../../console/ScopeEmpty";
import { useScopedAssignments } from "../../console/useScopedServers";
import { useConsole } from "../../console/ConsoleContext";
import { JobLink, useNavigation, useServers } from "../../console/navigation";
import { useSteadyRefresh } from "../../hooks/useSteadyRefresh";
import { jobStatusLook, jobTypeLabel } from "../../jobLabels";
import {
  useAskedChoice,
  useListMemory,
  useTableMemory,
} from "../../listMemory";
import { serverCount } from "../../runTargets";
import { cronInList } from "../../schedules/cadence";
import {
  needsAttention,
  nextRunAt,
  scheduleState,
  type ScheduleState,
} from "../../schedules/scheduleState";
import { matchingServerIds, sameServers } from "../../schedules/serverLists";
import { describeSchedule, type WhatRuns } from "../../schedules/whatRuns";
import type {
  AgentView,
  ScheduleRecord,
  ScheduleTriggerKind,
} from "../../types";
import { Button, Segmented, ToolbarSelect } from "../../ui/controls";
import {
  Empty,
  Notice,
  Status,
  Time,
  TwoLines,
  useCopy,
} from "../../ui/display";
import "../../ui/pages/automation.css";
import { PageActions, PageSummary } from "../../ui/page";
import { formatMoment } from "../../utils";
import {
  useVpsRuleSearchContext,
  type VpsRuleSearchContextValue,
} from "../../vpsRuleSearchContext";
import { LoadProblem } from "../../components/LoadProblem";
import { ScheduleEditor } from "./ScheduleEditor";
import { ScheduleSheet } from "./ScheduleSheet";
import { useScheduleActions } from "./useScheduleActions";

const REFRESH_MS = 30_000;

type Filter = "all" | "attention" | "on" | "paused";
const FILTERS: readonly Filter[] = ["all", "on", "paused", "attention"];
const FILTER_LABELS: Record<Filter, string> = {
  all: "All",
  attention: "Needs attention",
  on: "On",
  paused: "Paused",
};

/** What the list shows about a schedule beyond the record itself. */
export type ScheduleFacts = {
  /** The filter matches other servers now than the saved list. */
  outdated: boolean;
  state: ScheduleState;
  what: WhatRuns;
};

export function SchedulesPage() {
  const { agents, dashboard, permissions } = useConsole();
  const { go, href, leave, route, setTab } = useNavigation();
  const { name } = useServers();
  const rules = useVpsRuleSearchContext();
  const actions = useScheduleActions();
  const table = useTableMemory("schedules");
  const [trigger, setTrigger] = useListMemory<ScheduleTriggerKind | "">(
    "schedules:trigger",
    "",
  );
  const [, copy] = useCopy();
  const phone = useMediaQuery("(max-width: 720px)");
  const { schedules: allSchedules, schedulesTruncated } = dashboard;
  const {
    rows: schedules,
    empty: outsideScope,
    mixed,
  } = useScopedAssignments(allSchedules);
  useSteadyRefresh(
    () => permissions.readSchedules && dashboard.loadSchedules(),
    REFRESH_MS,
  );

  const facts = useMemo(
    () => scheduleFacts(allSchedules, agents, rules),
    [agents, rules, allSchedules],
  );
  // An open schedule takes the filter's place in the address.
  const filter = useAskedChoice<Filter>(
    "schedules:view",
    route.item === null && route.tab !== "new"
      ? (FILTERS.find((value) => value === route.tab) ?? "all")
      : undefined,
    "all",
  );
  const listTab = filter === "all" ? null : filter;
  const inFilter = (schedule: ScheduleRecord, value: Filter) => {
    const state = facts.get(schedule.id)?.state;
    if (!state || value === "all") return true;
    if (value === "attention") return needsAttention(state);
    const paused = state.code.startsWith("paused") || !schedule.enabled;
    return value === "paused" ? paused : !paused;
  };
  const byTrigger = schedules.filter(
    (schedule) => !trigger || schedule.trigger_kind === trigger,
  );
  const rows = byTrigger.filter((schedule) => inFilter(schedule, filter));
  const count = (value: Filter) =>
    byTrigger.filter((schedule) => inFilter(schedule, value)).length;
  const attention = schedules.filter((schedule) =>
    inFilter(schedule, "attention"),
  ).length;
  const outdated = schedules.filter(
    (schedule) => facts.get(schedule.id)?.outdated,
  );

  const creating = route.item === null && route.tab === "new";
  const opened = allSchedules.find((schedule) => schedule.id === route.item);
  const editing =
    (route.tab === "edit" || route.tab === "copy") &&
    !actions.editDenied(opened);
  // A direct edit/copy link needs the same editor as a menu action.
  const planId = editing && opened && isBackupPlan(opened) ? opened.id : null;
  useEffect(() => {
    if (planId)
      go("Backups", "policies", {
        item: planId,
        tab: route.tab,
        replace: true,
      });
  }, [go, planId, route.tab]);

  function openEditor(schedule: ScheduleRecord, tab: "copy" | "edit") {
    if (isBackupPlan(schedule)) {
      go("Backups", "policies", { item: schedule.id, tab });
    } else {
      go("Automation", "schedules", { item: schedule.id, tab });
    }
  }

  const closeEditor = () =>
    leave("Automation", "schedules", {
      item: route.item,
      tab: route.item ? null : listTab,
    });
  /** A new one is not in every part of the list. */
  const showNew = () =>
    go("Automation", "schedules", { force: true, fresh: true, replace: true });

  const closeSheet = () => leave("Automation", "schedules", { tab: listTab });

  const rowActions: ConsoleDataGridAction<ScheduleRecord>[] = [
    ...actions.rowActions(),
    {
      description: ([row]) => actions.editDenied(row) ?? "",
      disabled: ([row]) => actions.editDenied(row) !== null,
      label: "Edit",
      onSelect: ([schedule]) => openEditor(schedule, "edit"),
      quick: Pencil,
      separatorBefore: true,
    },
    {
      description: ([row]) => actions.editDenied(row) ?? "",
      disabled: ([row]) => actions.editDenied(row) !== null,
      label: "Duplicate",
      onSelect: ([schedule]) => openEditor(schedule, "copy"),
    },
    actions.deleteAction(),
  ];
  const bulkActions: ConsoleDataGridAction<ScheduleRecord>[] = [
    {
      description: () =>
        actions.denied ?? "Their saved servers are the ones that match now",
      disabled: (chosen) =>
        actions.denied !== null ||
        actions.pending ||
        !chosen.some((schedule) => facts.get(schedule.id)?.outdated),
      label: "Update servers",
      onSelect: (chosen) =>
        actions.updateServers(
          chosen.filter((schedule) => facts.get(schedule.id)?.outdated),
        ),
    },
    {
      label: "Copy IDs",
      onSelect: (chosen) =>
        void copy(chosen.map((schedule) => schedule.id).join("\n")),
    },
    {
      label: "Copy fixed target IDs",
      disabled: (rows) => rows.every((row) => !row.target_client_ids.length),
      onSelect: (rows) =>
        void copy(
          [...new Set(rows.flatMap((row) => row.target_client_ids))].join("\n"),
        ),
    },
    {
      label: "Copy server filters",
      onSelect: (chosen) =>
        void copy(
          chosen.map((schedule) => schedule.selector_expression).join("\n"),
        ),
    },
  ];

  const newSchedule = (inHeader = false) => (
    <Button
      disabledReason={actions.denied}
      icon={Plus}
      iconOnPhone={inHeader}
      onClick={() => go("Automation", "schedules", { tab: "new" })}
      variant="primary"
    >
      New schedule
    </Button>
  );

  if (dashboard.operator && !permissions.readSchedules) {
    return (
      <>
        {permissions.manageSchedules && (
          <PageActions>{newSchedule(true)}</PageActions>
        )}
        <Empty title="Your account may not read schedules" />
        {creating && permissions.manageSchedules && (
          <ScheduleEditor onClose={closeEditor} />
        )}
      </>
    );
  }
  return (
    <>
      <PageSummary>
        <Summary
          attention={attention}
          schedules={schedules}
          truncated={schedulesTruncated}
        />
        {mixed && " · Includes servers outside the filter"}
      </PageSummary>
      <PageActions>{newSchedule(true)}</PageActions>
      <LoadProblem
        available={dashboard.schedulesKnown}
        error={dashboard.schedulesError}
        onRetry={dashboard.loadSchedules}
        what="schedules"
      >
        {!opened && actions.problem && (
          <div className="pageNotice">{actions.problem}</div>
        )}
        {outdated.length > 0 && (
          <div className="pageNotice">
            <Notice
              action={
                <Button
                  disabledReason={actions.denied}
                  onClick={() => actions.updateServers(outdated)}
                  size="sm"
                >
                  Review
                </Button>
              }
              tone="info"
            >
              {outdated.length === 1
                ? `${outdated[0].name} still runs on the ${serverCount(outdated[0].target_client_ids.length)} saved with it. Its filter now matches others.`
                : `${outdated.length} schedules still run on the servers saved with them. Their filters now match others.`}
            </Notice>
          </div>
        )}
        <ConsoleDataGrid
          {...table}
          actions={bulkActions}
          columns={columns(facts, name, phone)}
          defaultColumnVisibility={{ trigger: false, updated: false }}
          defaultSorting={[{ desc: false, id: "next" }]}
          empty={
            outsideScope ? (
              <ScopeEmpty title="No schedules saved for these servers" />
            ) : filter === "all" && !trigger ? (
              <Empty actions={newSchedule()} title="No schedules yet">
                Run a command at set times, or when an alert changes.
              </Empty>
            ) : (
              <Empty
                actions={
                  <Button onClick={() => setTab(null, { fresh: true })}>
                    Show all schedules
                  </Button>
                }
                title={
                  trigger
                    ? "No schedule matches these filters"
                    : filter === "attention"
                      ? "Nothing needs attention"
                      : `No schedules are ${filter === "on" ? "on" : "paused"}`
                }
              />
            )
          }
          fill
          getRowId={(schedule) => schedule.id}
          itemLabel="schedules"
          loading={!dashboard.schedulesKnown}
          onOpenRow={(schedule) =>
            go("Automation", "schedules", { item: schedule.id })
          }
          pageResetKey={`${filter}:${trigger}`}
          rowActions={rowActions}
          rowHref={(schedule) =>
            href("Automation", "schedules", { item: schedule.id })
          }
          rows={rows}
          rowsTruncated={schedulesTruncated}
          searchPlaceholder="Filter by name, command or server"
          storageKey="vpsman.grid.schedules"
          title="Schedules"
          toolbarActions={
            <>
              <Segmented
                label="Show"
                onChange={(value) => setTab(value === "all" ? null : value)}
                options={FILTERS.map((value) => ({
                  count: count(value),
                  label: FILTER_LABELS[value],
                  value,
                }))}
                value={filter}
              />
              <ToolbarSelect
                idle=""
                label="Trigger"
                onChange={setTrigger}
                options={[
                  { label: "Any", value: "" },
                  { label: "Set times", value: "cron" },
                  { label: "Alert", value: "event" },
                ]}
                value={trigger}
              />
            </>
          }
        />
        <ScheduleSheet
          actions={actions}
          facts={opened && facts.get(opened.id)}
          id={editing && opened ? null : route.item}
          onClose={closeSheet}
          onEdit={(tab) => opened && openEditor(opened, tab)}
          schedule={opened ?? null}
        />
      </LoadProblem>
      {creating && <ScheduleEditor onClose={closeEditor} onSaved={showNew} />}
      {editing && opened && !planId && (
        <ScheduleEditor
          base={route.tab === "edit" ? opened : null}
          copyOf={opened}
          key={`${opened.id}:${route.tab}`}
          onClose={closeEditor}
          onSaved={route.tab === "copy" ? showNew : closeEditor}
        />
      )}
      {actions.dialogs}
    </>
  );
}

function Summary({
  attention,
  schedules,
  truncated,
}: {
  attention: number;
  schedules: readonly ScheduleRecord[];
  truncated: boolean;
}) {
  if (schedules.length === 0) return null;
  const next = schedules
    .flatMap((schedule) => {
      const at = nextRunAt(schedule);
      return at ? [{ at, name: schedule.name }] : [];
    })
    .sort((left, right) => Date.parse(left.at) - Date.parse(right.at))[0];
  return (
    <>
      {schedules.length}
      {truncated && "+"} {schedules.length === 1 ? "schedule" : "schedules"}
      {attention > 0 &&
        `, ${attention} ${attention === 1 ? "needs" : "need"} attention`}
      {next && (
        <>
          . Next: {next.name} <Time value={next.at} />
        </>
      )}
    </>
  );
}

export function scheduleFacts(
  schedules: readonly ScheduleRecord[],
  agents: AgentView[],
  rules: VpsRuleSearchContextValue,
): Map<string, ScheduleFacts> {
  // Many schedules share a filter, so each one is matched only once.
  const matching = new Map<string, string[] | null>();
  return new Map(
    schedules.map((schedule) => {
      const filter = schedule.selector_expression.trim();
      let current = matching.get(filter);
      if (current === undefined) {
        current = matchingServerIds(schedule, agents, rules);
        matching.set(filter, current);
      }
      return [
        schedule.id,
        {
          outdated:
            current !== null &&
            !sameServers(schedule.target_client_ids, current),
          state: scheduleState(schedule),
          what: describeSchedule(schedule),
        },
      ];
    }),
  );
}

function columns(
  facts: ReadonlyMap<string, ScheduleFacts>,
  name: (clientId: string) => string,
  /** A card has room for what a narrow table must leave out. */
  phone: boolean,
): ConsoleDataGridColumn<ScheduleRecord>[] {
  const of = (schedule: ScheduleRecord) => facts.get(schedule.id);
  return [
    {
      cell: (schedule) => schedule.name,
      header: "Schedule",
      id: "name",
      searchValue: (schedule) => `${schedule.name} ${schedule.id}`,
      sortValue: (schedule) => schedule.name.toLowerCase(),
      width: "fit",
    },
    {
      cell: (schedule) => {
        const state = of(schedule)?.state;
        return state && <Status tone={state.tone}>{state.label}</Status>;
      },
      header: "State",
      id: "state",
      mobileState: true,
      sortValue: (schedule) => of(schedule)?.state.label,
      width: "fit",
    },
    {
      cell: (schedule) => <When schedule={schedule} />,
      header: "When (UTC)",
      hideBelow: 671,
      id: "when",
      minSize: 140,
      mobileValue: true,
      searchValue: (schedule) =>
        `${whenText(schedule)} ${schedule.cron_expr ?? ""} ${schedule.event_expression ?? ""}`,
      size: 220,
      sortValue: whenText,
      width: "grow",
    },
    {
      cell: (schedule) => {
        const what = of(schedule)?.what;
        return what?.code ? (
          <TwoLines below={jobTypeLabel(schedule.command_type)}>
            <code>{what.text}</code>
          </TwoLines>
        ) : (
          what?.text
        );
      },
      header: "Runs",
      hideBelow: 771,
      id: "runs",
      minSize: 100,
      mobileValue: true,
      searchValue: (schedule) =>
        `${of(schedule)?.what.text ?? ""} ${schedule.command_type}`,
      size: 260,
      sortValue: (schedule) => of(schedule)?.what.text,
      width: "grow",
    },
    {
      cell: (schedule) => {
        const next = nextRunAt(schedule);
        return next ? (
          <TwoLines below={formatMoment(next)}>
            <Time value={next} />
          </TwoLines>
        ) : (
          <span className="muted">–</span>
        );
      },
      header: "Next run",
      id: "next",
      sortValue: (schedule) => {
        const next = nextRunAt(schedule);
        return next ? Date.parse(next) : Number.MAX_SAFE_INTEGER;
      },
      width: "fit",
    },
    {
      cell: (schedule) => <LastRun schedule={schedule} />,
      header: "Last run",
      hideBelow: phone ? undefined : 980,
      id: "last",
      searchValue: (schedule) =>
        `${schedule.last_job_status ? jobStatusLook(schedule.last_job_status).label : ""} ${schedule.last_job_id ?? ""}`,
      sortValue: (schedule) =>
        schedule.last_run_at ? Date.parse(schedule.last_run_at) : 0,
      width: "fit",
    },
    {
      cell: (schedule) => {
        const ids = schedule.target_client_ids;
        const [first, second] = ids;
        return (
          <TwoLines
            below={
              of(schedule)?.outdated ? (
                <span className="autoOutdated">Matches others now</span>
              ) : ids.length > 1 ? (
                `${name(first)}, ${name(second)}${ids.length > 2 ? "…" : ""}`
              ) : null
            }
          >
            {ids.length === 1 ? name(first) : serverCount(ids.length)}
          </TwoLines>
        );
      },
      header: "Servers",
      hideBelow: phone ? undefined : 1040,
      id: "servers",
      minSize: 140,
      searchValue: (schedule) =>
        `${schedule.selector_expression} ${schedule.target_client_ids.join(" ")}`,
      size: 180,
      sortValue: (schedule) => schedule.target_client_ids.length,
      tooltip: (schedule) =>
        of(schedule)?.outdated
          ? "Saved with other servers than its filter matches now"
          : undefined,
      width: "grow",
    },
    {
      cell: (schedule) =>
        schedule.trigger_kind === "event" ? "Alert" : "Set times",
      header: "Trigger",
      id: "trigger",
      sortValue: (schedule) => schedule.trigger_kind,
      width: "fit",
    },
    {
      cell: (schedule) => <Time value={schedule.updated_at} />,
      header: "Changed",
      id: "updated",
      sortValue: (schedule) => Date.parse(schedule.updated_at),
      width: "fit",
    },
  ];
}

function whenText(schedule: ScheduleRecord): string {
  if (schedule.trigger_kind === "event") return "When an alert changes";
  const cron = schedule.cron_expr ?? "";
  return cronInList(cron) ?? cron;
}

/** In words, with the exact expression below them. */
function When({ schedule }: { schedule: ScheduleRecord }) {
  const text = whenText(schedule);
  if (schedule.trigger_kind === "event") {
    return (
      <TwoLines below={<code>{schedule.event_expression}</code>}>
        {schedule.run_on === "triggered_only"
          ? "Alert, on its server"
          : "Alert, on all servers"}
      </TwoLines>
    );
  }
  return text === schedule.cron_expr ? (
    <code>{text}</code>
  ) : (
    <TwoLines below={<code>{schedule.cron_expr}</code>}>{text}</TwoLines>
  );
}

/** How the last run ended, linked to its job, and when that was. */
export function LastRun({
  schedule,
}: {
  schedule: Pick<
    ScheduleRecord,
    | "last_job_completed_at"
    | "last_job_created_at"
    | "last_job_id"
    | "last_job_status"
    | "last_run_at"
  >;
}) {
  const at =
    schedule.last_job_completed_at ??
    schedule.last_job_created_at ??
    schedule.last_run_at;
  if (!schedule.last_job_status || !schedule.last_job_id) {
    return <Time value={at} />;
  }
  const look = jobStatusLook(schedule.last_job_status);
  return (
    <TwoLines below={<Time value={at} />}>
      <Status pulse={look.active} tone={look.tone}>
        <JobLink id={schedule.last_job_id}>{look.label}</JobLink>
      </Status>
    </TwoLines>
  );
}
