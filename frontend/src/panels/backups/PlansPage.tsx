import { ChevronDown, Plus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { contentsText } from "../../backups/backupRows";
import { keepsText } from "../../backups/cleanup";
import { scheduleFromPlan } from "../../backups/planSchedule";
import {
  ConsoleDataGrid,
  useMediaQuery,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { ScopeEmpty } from "../../console/ScopeEmpty";
import {
  useInitialServers,
  useScopedAssignments,
} from "../../console/useScopedServers";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation } from "../../console/navigation";
import { useSteadyRefresh } from "../../hooks/useSteadyRefresh";
import { serverCount } from "../../runTargets";
import { cronInList } from "../../schedules/cadence";
import { needsAttention, nextRunAt } from "../../schedules/scheduleState";
import type { BackupPolicyRecord, ScheduleRecord } from "../../types";
import {
  Button,
  ButtonGroup,
  IconButton,
  Menu,
  Segmented,
} from "../../ui/controls";
import { Empty, Notice, Status, Time, useCopy } from "../../ui/display";
import { PageActions, PageSummary } from "../../ui/page";
import "../../ui/pages/automation.css";
import "../../ui/pages/backups.css";
import { timestampMillis } from "../../utils";
import { useVpsRuleSearchContext } from "../../vpsRuleSearchContext";
import { LoadProblem } from "../../components/LoadProblem";
import {
  LastRun,
  scheduleFacts,
  type ScheduleFacts,
} from "../automation/SchedulesPage";
import { useScheduleActions } from "../automation/useScheduleActions";
import { CleanupSheet } from "./CleanupSheet";
import { PlanEditor } from "./PlanEditor";
import { PlanSheet } from "./PlanSheet";

const REFRESH_MS = 30_000;
const NO_CHANGE = "Your account may not change backup plans";

type Filter = "all" | "attention" | "on" | "paused";
const FILTERS: readonly Filter[] = ["all", "on", "paused", "attention"];

/** A backup plan with the schedule it runs on. */
export type PlanRow = {
  facts: ScheduleFacts;
  plan: BackupPolicyRecord;
  schedule: ScheduleRecord;
};

export function PlansPage() {
  const { agents, dashboard, permissions } = useConsole();
  const { go, href, route, setTab } = useNavigation();
  const rules = useVpsRuleSearchContext();
  const actions = useScheduleActions("plan");
  const [, copy] = useCopy();
  const phone = useMediaQuery("(max-width: 720px)");
  const { backupPolicies: allPlans, schedules } = dashboard;
  const initialServers = useInitialServers();
  const {
    rows: plans,
    empty: outsideScope,
    mixed,
  } = useScopedAssignments(allPlans);
  const [cleaning, setCleaning] = useState<{ planId: string | null } | null>(
    null,
  );
  useSteadyRefresh(() => {
    void dashboard.loadBackupPolicies();
    if (permissions.readSchedules) void dashboard.loadSchedules();
  }, REFRESH_MS);

  const allRows = useMemo<PlanRow[]>(() => {
    const byId = new Map(schedules.map((schedule) => [schedule.id, schedule]));
    const own = allPlans.map((plan) => {
      const current = byId.get(plan.schedule_id);
      // A newer plan can arrive before its separate job-status refresh.
      return {
        plan,
        schedule:
          current && current.definition_revision >= plan.definition_revision
            ? current
            : scheduleFromPlan(plan),
      };
    });
    const facts = scheduleFacts(
      own.map(({ schedule }) => schedule),
      agents,
      rules,
    );
    return own.flatMap((row) => {
      const fact = facts.get(row.schedule.id);
      return fact ? [{ ...row, facts: fact }] : [];
    });
  }, [agents, allPlans, rules, schedules]);
  const rows = useMemo(() => {
    const visible = new Set(plans.map((plan) => plan.schedule_id));
    return allRows.filter((row) => visible.has(row.plan.schedule_id));
  }, [allRows, plans]);
  // Not everybody may read schedules. The plans alone say almost as much.
  const known =
    dashboard.backupPoliciesEvidenceAvailable &&
    (!permissions.readSchedules ||
      dashboard.schedulesKnown ||
      dashboard.schedulesError !== null);

  // An open plan takes the filter's place in the address.
  const lastFilter = useRef<string | null>(null);
  if (route.item === null && route.tab !== "new") {
    lastFilter.current = route.tab;
  }
  const filter = FILTERS.find((value) => value === lastFilter.current) ?? "all";
  const attention = rows.filter((row) => inFilter(row, "attention")).length;
  const outdated = rows.filter((row) => row.facts.outdated);

  const creating = route.item === null && route.tab === "new";
  const opened = allRows.find((row) => row.plan.schedule_id === route.item);
  const editing = route.tab === "edit" || route.tab === "copy";
  // Closing an editor returns to where it was opened from.
  const cameFromSheet = useRef(true);

  function openEditor(planId: string, tab: "copy" | "edit") {
    cameFromSheet.current = route.item !== null;
    go("Backups", "policies", { item: planId, tab });
  }
  const closeEditor = () =>
    go("Backups", "policies", {
      force: true,
      item: cameFromSheet.current ? route.item : null,
      replace: true,
    });
  const closeSheet = () =>
    go("Backups", "policies", { tab: lastFilter.current });

  const rowActions: ConsoleDataGridAction<PlanRow>[] = [
    ...actions.rowActions().map(onSchedules),
    {
      description: () => (permissions.manageBackupPlans ? "" : NO_CHANGE),
      disabled: () => !permissions.manageBackupPlans,
      hidden: (chosen) => chosen.length !== 1,
      label: "Edit",
      onSelect: ([row]) => openEditor(row.plan.schedule_id, "edit"),
      separatorBefore: true,
    },
    {
      description: () => (permissions.manageBackupPlans ? "" : NO_CHANGE),
      disabled: () => !permissions.manageBackupPlans,
      hidden: (chosen) => chosen.length !== 1,
      label: "Duplicate",
      onSelect: ([row]) => openEditor(row.plan.schedule_id, "copy"),
    },
    {
      description: () =>
        permissions.manageBackups ? "" : "Your account may not remove backups",
      disabled: () => !permissions.manageBackups,
      hidden: (chosen) => chosen.length !== 1,
      label: "Clean up old backups",
      onSelect: ([row]) => setCleaning({ planId: row.plan.schedule_id }),
    },
    onSchedules(actions.deleteAction()),
  ];
  const bulkActions: ConsoleDataGridAction<PlanRow>[] = [
    {
      description: () =>
        actions.denied ?? "Their saved servers are the ones that match now",
      disabled: (chosen) =>
        actions.denied !== null ||
        actions.pending ||
        !chosen.some((row) => row.facts.outdated),
      label: "Update servers",
      onSelect: (chosen) =>
        actions.updateServers(
          chosen.filter((row) => row.facts.outdated).map((row) => row.schedule),
        ),
    },
    {
      label: "Copy IDs",
      onSelect: (chosen) =>
        void copy(chosen.map((row) => row.plan.schedule_id).join("\n")),
    },
  ];

  const newPlan = (
    <Button
      disabledReason={!permissions.manageBackupPlans && NO_CHANGE}
      icon={Plus}
      onClick={() => go("Backups", "policies", { tab: "new" })}
      variant="primary"
    >
      New plan
    </Button>
  );

  return (
    <>
      <PageSummary>
        {known && plans.length > 0 && (
          <>
            {plans.length} {plans.length === 1 ? "plan" : "plans"}
            {plans.some((plan) => plan.enabled)
              ? ` for ${serverCount(coveredServers(plans))}`
              : plans.length === 1
                ? ", paused"
                : ", all paused"}
            {attention > 0 &&
              `, ${attention} ${attention === 1 ? "needs" : "need"} attention`}
            {mixed && " · Includes servers outside the filter"}
          </>
        )}
      </PageSummary>
      <PageActions>
        <ButtonGroup label="New plan">
          {newPlan}
          <Menu
            items={[
              {
                description: "Removes what the plans no longer keep",
                disabledReason: permissions.manageBackups
                  ? allPlans.length > 0
                    ? null
                    : "There are no plans yet"
                  : "Your account may not remove backups",
                label: initialServers
                  ? "Clean up old backups across all plans"
                  : "Clean up old backups",
                onSelect: () => setCleaning({ planId: null }),
              },
            ]}
            label="More for plans"
            trigger={
              <IconButton
                icon={ChevronDown}
                label="More for plans"
                variant="primary"
              />
            }
          />
        </ButtonGroup>
      </PageActions>
      <LoadProblem
        available={known}
        error={dashboard.backupsError}
        onRetry={() =>
          Promise.all([
            dashboard.loadBackupPolicies(),
            dashboard.loadSchedules(),
          ])
        }
        what="backup plans"
      >
        {dashboard.operator && !permissions.readSchedules && (
          <div className="pageNotice">
            <Notice tone="info">
              Your account can see backup plans. Linked job details need the
              permission “Schedules”.
            </Notice>
          </div>
        )}
        <LoadProblem
          available={dashboard.schedulesKnown}
          error={dashboard.schedulesError}
          missing="Linked job details are unavailable."
          onRetry={dashboard.loadSchedules}
          what="schedules of these plans"
        />
        {!opened && actions.problem && (
          <div className="pageNotice">{actions.problem}</div>
        )}
        {outdated.length > 0 && (
          <div className="pageNotice">
            <Notice
              action={
                <Button
                  disabledReason={actions.denied}
                  onClick={() =>
                    actions.updateServers(outdated.map((row) => row.schedule))
                  }
                  size="sm"
                >
                  Review
                </Button>
              }
              tone="info"
            >
              {outdated.length === 1
                ? `${outdated[0].plan.name} still backs up the ${serverCount(outdated[0].plan.target_client_ids.length)} saved with it. Its filter now matches others.`
                : `${outdated.length} plans still back up the servers saved with them. Their filters now match others.`}
            </Notice>
          </div>
        )}
        <ConsoleDataGrid
          actions={bulkActions}
          columns={columns(phone)}
          defaultSorting={[{ desc: false, id: "next" }]}
          empty={
            outsideScope ? (
              <ScopeEmpty title="No backup plans saved for these servers" />
            ) : filter === "all" ? (
              <Empty actions={newPlan} title="No backup plans yet">
                A plan backs up the configuration of your servers at set times.
              </Empty>
            ) : (
              <Empty
                actions={
                  <Button onClick={() => setTab(null)}>Show all plans</Button>
                }
                title={
                  filter === "attention"
                    ? "Nothing needs attention"
                    : `No plans are ${filter === "on" ? "on" : "paused"}`
                }
              />
            )
          }
          fill
          getRowId={(row) => row.plan.schedule_id}
          itemLabel="plans"
          loading={!known}
          onOpenRow={(row) =>
            go("Backups", "policies", { item: row.plan.schedule_id })
          }
          pageResetKey={filter}
          rowActions={rowActions}
          rowHref={(row) =>
            href("Backups", "policies", { item: row.plan.schedule_id })
          }
          rows={rows.filter((row) => inFilter(row, filter))}
          searchPlaceholder="Filter by name, path or server"
          storageKey="vpsman.grid.backups.policies"
          title="Backup plans"
          toolbarActions={
            <Segmented
              label="Show"
              onChange={(value) => setTab(value === "all" ? null : value)}
              options={[
                { label: "All", value: "all" },
                { label: "On", value: "on" },
                { label: "Paused", value: "paused" },
                {
                  count: attention || undefined,
                  label: "Needs attention",
                  value: "attention",
                },
              ]}
              value={filter}
            />
          }
        />
        <PlanSheet
          actions={actions}
          id={editing && opened ? null : route.item}
          loading={!known}
          onCleanUp={(planId) => setCleaning({ planId })}
          onClose={closeSheet}
          onEdit={(tab) => opened && openEditor(opened.plan.schedule_id, tab)}
          row={opened ?? null}
        />
      </LoadProblem>
      {creating && (
        <PlanEditor
          servers={initialServers}
          onClose={() =>
            go("Backups", "policies", { force: true, replace: true })
          }
        />
      )}
      {editing && opened && (
        <PlanEditor
          base={route.tab === "edit" ? opened.plan : null}
          copyOf={opened.plan}
          key={`${opened.plan.schedule_id}:${route.tab}`}
          onClose={closeEditor}
        />
      )}
      {cleaning && (
        <CleanupSheet
          onClose={() => setCleaning(null)}
          planId={cleaning.planId}
        />
      )}
      {actions.dialogs}
    </>
  );
}

/** The actions of schedules, offered for the plan that runs on one. */
function onSchedules(
  action: ConsoleDataGridAction<ScheduleRecord>,
): ConsoleDataGridAction<PlanRow> {
  const schedules = (rows: PlanRow[]) => rows.map((row) => row.schedule);
  return {
    ...action,
    description: (rows) => action.description?.(schedules(rows)) ?? "",
    disabled: (rows) => action.disabled?.(schedules(rows)) ?? false,
    hidden: (rows) => action.hidden?.(schedules(rows)) ?? false,
    onSelect: (rows) => action.onSelect(schedules(rows)),
  };
}

function inFilter({ facts, plan }: PlanRow, filter: Filter): boolean {
  if (filter === "all") return true;
  if (filter === "attention") return needsAttention(facts.state);
  const paused = facts.state.code.startsWith("paused") || !plan.enabled;
  return filter === "paused" ? paused : !paused;
}

function coveredServers(plans: readonly BackupPolicyRecord[]): number {
  return new Set(
    plans.flatMap((plan) => (plan.enabled ? plan.target_client_ids : [])),
  ).size;
}

function whenText(plan: BackupPolicyRecord): string {
  return cronInList(plan.cron_expr) ?? plan.cron_expr;
}

/** A card on a phone has room for what a narrow table must leave out. */
const columns = (phone: boolean): ConsoleDataGridColumn<PlanRow>[] => [
  {
    cell: ({ plan }) => plan.name,
    header: "Plan",
    id: "name",
    searchValue: ({ plan }) =>
      `${plan.name} ${plan.schedule_id} ${plan.rotation_generation ?? ""}`,
    sortValue: ({ plan }) => plan.name.toLowerCase(),
    width: "fit",
  },
  {
    cell: ({ facts: { state } }) => (
      <Status tone={state.tone}>{state.label}</Status>
    ),
    header: "State",
    id: "state",
    mobileState: true,
    sortValue: ({ facts }) => facts.state.label,
    width: "fit",
  },
  {
    cell: ({ plan }) => whenText(plan),
    header: "When (UTC)",
    id: "when",
    minSize: 120,
    searchValue: ({ plan }) => `${whenText(plan)} ${plan.cron_expr}`,
    size: 180,
    sortValue: ({ plan }) => whenText(plan),
    width: "grow",
  },
  {
    cell: ({ plan }) => contentsText(plan),
    header: "Backs up",
    id: "contents",
    minSize: 110,
    searchValue: ({ plan }) =>
      `${plan.paths.join(" ")}${plan.include_config ? " agent settings" : ""}`,
    size: 200,
    tooltip: ({ plan }) =>
      plan.paths.length > 1 ? plan.paths.join("\n") : undefined,
    width: "grow",
  },
  {
    cell: ({ plan }) => keepsText(plan),
    header: "Keeps",
    hideBelow: 1180,
    id: "keeps",
    sortValue: ({ plan }) => plan.retention_days,
    width: "fit",
  },
  {
    cell: ({ schedule }) => <Time empty="–" value={nextRunAt(schedule)} />,
    header: "Next run",
    id: "next",
    sortValue: ({ schedule }) => {
      const next = nextRunAt(schedule);
      return next ? timestampMillis(next) : Number.MAX_SAFE_INTEGER;
    },
    width: "fit",
  },
  {
    cell: ({ schedule }) => <LastRun schedule={schedule} />,
    header: "Last run",
    hideBelow: phone ? undefined : 980,
    id: "last",
    sortValue: ({ schedule }) =>
      schedule.last_run_at ? timestampMillis(schedule.last_run_at) : 0,
    width: "fit",
  },
  {
    align: "end",
    cell: ({ facts, plan }) => (
      <>
        {facts.outdated && <span className="muted">outdated </span>}
        {plan.target_client_ids.length}
      </>
    ),
    header: "Servers",
    hideBelow: phone ? undefined : 1040,
    id: "servers",
    searchValue: ({ plan }) =>
      `${plan.selector_expression} ${plan.target_client_ids.join(" ")}`,
    sortValue: ({ plan }) => plan.target_client_ids.length,
    tooltip: ({ facts }) =>
      facts.outdated
        ? "Saved with other servers than its filter matches now"
        : undefined,
    width: "fit",
  },
];
