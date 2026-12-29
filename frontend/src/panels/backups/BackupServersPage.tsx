import { ChevronDown } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  PROTECTION_ORDER,
  serverProtections,
  summarizeProtection,
  type ProtectionSummary,
  type ServerProtection,
} from "../../backups/protection";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { NoServers } from "../../console/NoServers";
import {
  RouteLink,
  useNavigation,
  useServers,
} from "../../console/navigation";
import { nextRunAt, scheduleState } from "../../schedules/scheduleState";
import { selectorExpressionForClientIds } from "../../searchExpression";
import { serverCount } from "../../runTargets";
import type { AgentView, ScheduleRecord } from "../../types";
import {
  Button,
  ButtonGroup,
  IconButton,
  Menu,
  Segmented,
} from "../../ui/controls";
import { Empty, Status, Time } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { PageActions, PageSummary } from "../../ui/page";
import "../../ui/pages/backups.css";
import { timestampMillis } from "../../utils";
import { LoadProblem } from "../../components/LoadProblem";
import { PlanEditor } from "./PlanEditor";
import { ServerBackups } from "./ServerBackups";
import { useBackUpNow } from "./useBackUpNow";

type Row = ServerProtection & { server: AgentView };
type Filter = "all" | "attention";
const NO_RUN = "Your account may not run jobs";
const NO_PLAN = "Your account may not change backup plans";

/** Is every server protected? The ones that are not come first. */
export function BackupServersPage() {
  const { agents, dashboard, permissions, scope } = useConsole();
  const { go, href, route, setTab } = useNavigation();
  const { byId, name } = useServers();
  const backUp = useBackUpNow();
  /** The servers a new plan starts with; null while none is being made. */
  const [planning, setPlanning] = useState<string | null>(null);
  const {
    backupArtifacts,
    backupArtifactsTruncated,
    backupPolicies,
    backupPoliciesTruncated,
    backups,
    backupsTruncated,
    schedules,
  } = dashboard;
  const truncated =
    backupsTruncated || backupArtifactsTruncated || backupPoliciesTruncated;

  // The address names a filter, the form or the open server.
  const tab = route.tab ?? "all";
  const lastFilter = useRef<Filter>("all");
  if (tab === "all" || tab === "attention") lastFilter.current = tab;
  const filter = lastFilter.current;
  const openId =
    tab === "all" || tab === "attention" || tab === "new" ? null : tab;
  const openTab = (next: string | null) =>
    go("Backups", "overview", {
      tab: next ?? (filter === "all" ? null : filter),
    });

  // The address of the form, used by the command palette.
  const { open: openForm } = backUp;
  useEffect(() => {
    if (tab !== "new") return;
    openForm();
    go("Backups", "overview", { force: true, replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the arrival opens the form
  }, [tab]);

  const known =
    dashboard.backupsEvidenceAvailable &&
    dashboard.backupPoliciesEvidenceAvailable;
  // Until the backups are known, a row would claim that a server has none.
  const rows = useMemo<Row[]>(
    () =>
      known
        ? serverProtections(scope.agents, {
            artifacts: backupArtifacts,
            backups,
            plans: backupPolicies,
            truncated,
          }).map((protection, index) => ({
            ...protection,
            server: scope.agents[index],
          }))
        : [],
    [
      backupArtifacts,
      backupPolicies,
      backups,
      known,
      scope.agents,
      truncated,
    ],
  );
  const summary = summarizeProtection(rows);
  const scheduleById = useMemo(
    () => new Map(schedules.map((schedule) => [schedule.id, schedule])),
    [schedules],
  );
  const chosen = (servers: readonly Row[]) =>
    selectorExpressionForClientIds(servers.map((row) => row.clientId));

  const bulkActions: ConsoleDataGridAction<Row>[] = [
    {
      description: () => (permissions.runJobs ? "" : NO_RUN),
      disabled: () => !permissions.runJobs,
      label: "Back up now",
      onSelect: (servers) => backUp.open({ servers: chosen(servers) }),
    },
    {
      description: () => (permissions.manageBackupPlans ? "" : NO_PLAN),
      disabled: () => !permissions.manageBackupPlans,
      label: "New plan",
      onSelect: (servers) => setPlanning(chosen(servers)),
    },
  ];
  const rowActions: ConsoleDataGridAction<Row>[] = [
    ...bulkActions,
    {
      hidden: (servers) => servers.length !== 1,
      disabled: ([row]) => row.lastGood === null,
      description: ([row]) =>
        row.lastGood === null ? "It has no backup that can be restored" : "",
      label: "Restore the newest",
      onSelect: ([row]) =>
        go("Backups", "restore", { item: row.lastGood?.id ?? null }),
    },
    {
      hidden: (servers) => servers.length !== 1,
      label: "Open server",
      onSelect: ([row]) =>
        go("Fleet", "instance_detail", { item: row.clientId }),
      separatorBefore: true,
    },
  ];

  return (
    <>
      <PageSummary>
        {rows.length > 0 && <Summary summary={summary} />}
      </PageSummary>
      <PageActions>
        <ButtonGroup label="Back up now">
          <Button
            disabledReason={!permissions.runJobs && NO_RUN}
            onClick={() => backUp.open()}
            variant="primary"
          >
            Back up now
          </Button>
          <Menu
            items={[
              {
                description: "Backs up at set times, by itself",
                disabledReason: permissions.manageBackupPlans ? null : NO_PLAN,
                label: "New plan",
                onSelect: () => setPlanning(""),
              },
              {
                label: "Restore a backup",
                onSelect: () => go("Backups", "restore"),
              },
            ]}
            label="More for backups"
            trigger={
              <IconButton
                icon={ChevronDown}
                label="More for backups"
                variant="primary"
              />
            }
          />
        </ButtonGroup>
      </PageActions>
      {backUp.outcome && <div className="pageNotice">{backUp.outcome}</div>}
      <LoadProblem
        available={known}
        error={dashboard.backupsError}
        onRetry={() =>
          Promise.all([
            dashboard.loadBackupRequestArtifactProjections(),
            dashboard.loadBackupPolicies(),
          ])
        }
        what="backups"
      >
        <ConsoleDataGrid
          actions={bulkActions}
          columns={columns(name, scheduleById)}
          defaultSorting={[{ desc: false, id: "state" }]}
          empty={
            <NoServers
              filtered={
                filter === "all"
                  ? null
                  : {
                      onShowAll: () => setTab(null),
                      title: "Every server here is protected",
                    }
              }
            />
          }
          fill
          getRowId={(row) => row.clientId}
          itemLabel="servers"
          loading={!known || !dashboard.fleetCoreEvidenceAvailable}
          onOpenRow={(row) => openTab(row.clientId)}
          pageResetKey={filter}
          rowActions={rowActions}
          rowHref={(row) => href("Backups", "overview", { tab: row.clientId })}
          rows={
            filter === "attention"
              ? rows.filter((row) => needsAttention(row))
              : rows
          }
          searchPlaceholder="Filter by server, tag or plan"
          storageKey="vpsman.grid.backups.servers"
          title="Backups by server"
          toolbarActions={
            <Segmented
              label="Show"
              onChange={(value) => setTab(value === "all" ? null : value)}
              options={[
                { label: "All", value: "all" },
                {
                  count: summary.attention || undefined,
                  label: "Needs attention",
                  value: "attention",
                },
              ]}
              value={filter}
            />
          }
        />
      </LoadProblem>
      <Sheet
        onClose={() => openTab(null)}
        open={openId !== null}
        size="lg"
        title={openId ? name(openId) : "Server"}
      >
        {openId && byId.has(openId) ? (
          <ServerBackups clientId={openId} key={openId} />
        ) : (
          <Empty title="This server is not in the inventory">
            It was deleted, or you may not see it.
          </Empty>
        )}
      </Sheet>
      {backUp.sheet}
      {planning !== null && (
        <PlanEditor onClose={() => setPlanning(null)} servers={planning} />
      )}
    </>
  );
}

function needsAttention(row: Row): boolean {
  return row.code !== "protected" && row.code !== "unknown";
}

/** "92 of 104 servers protected, 5 late, 7 without a good backup" */
function Summary({ summary }: { summary: ProtectionSummary }) {
  const { counts, total } = summary;
  const without = counts.none + counts.no_good_backup;
  return (
    <>
      {[
        summary.protected === total
          ? total === 1
            ? "The server is protected"
            : `All ${serverCount(total)} are protected`
          : `${summary.protected} of ${serverCount(total)} protected`,
        counts.late > 0 && `${counts.late} late`,
        without > 0 && `${without} without a good backup`,
        counts.unconfirmed > 0 && `${counts.unconfirmed} not confirmed yet`,
        counts.unknown > 0 &&
          `${counts.unknown} not in the newest ${NEWEST_READ} backups`,
      ]
        .filter(Boolean)
        .join(", ")}
    </>
  );
}

const NEWEST_READ = 1000;

function columns(
  name: (clientId: string) => string,
  schedules: ReadonlyMap<string, ScheduleRecord>,
): ConsoleDataGridColumn<Row>[] {
  const next = (row: Row) =>
    row.plans
      .flatMap((plan) => {
        const schedule = schedules.get(plan.schedule_id);
        return (schedule ? nextRunAt(schedule) : plan.next_run_at) ?? [];
      })
      .sort((left, right) => timestampMillis(left) - timestampMillis(right))[0];
  /** A plan can be on and still wait, until a date somebody chose. */
  const paused = (row: Row) =>
    row.plans.length > 0 &&
    row.plans.every((plan) => {
      const schedule = schedules.get(plan.schedule_id);
      return schedule && scheduleState(schedule).code === "paused_until";
    });
  return [
    {
      cell: (row) => name(row.clientId),
      header: "Server",
      id: "server",
      searchValue: (row) =>
        `${name(row.clientId)} ${row.clientId} ${row.server.tags.join(" ")}`,
      sortValue: (row) => name(row.clientId).toLowerCase(),
      width: "fit",
    },
    {
      cell: (row) => <Status tone={row.tone}>{row.label}</Status>,
      header: "State",
      id: "state",
      mobileState: true,
      searchValue: (row) => row.label,
      sortValue: (row) => PROTECTION_ORDER.indexOf(row.code),
      width: "fit",
    },
    {
      cell: (row) => <Time value={row.lastGood?.created_at} />,
      header: "Last good backup",
      id: "last",
      sortValue: (row) =>
        row.lastGood ? timestampMillis(row.lastGood.created_at) : 0,
      width: "fit",
    },
    {
      cell: (row) => <Plans row={row} />,
      header: "Plan",
      id: "plan",
      minSize: 110,
      searchValue: (row) => row.plans.map((plan) => plan.name).join(" "),
      size: 200,
      sortValue: (row) => row.plans[0]?.name.toLowerCase() ?? "",
      width: "grow",
    },
    {
      cell: (row) => (
        <>
          <Time empty="–" value={next(row)} />
          {paused(row) && <span className="muted"> paused until then</span>}
        </>
      ),
      header: "Next backup",
      id: "next",
      sortValue: (row) => {
        const at = next(row);
        return at ? timestampMillis(at) : Number.MAX_SAFE_INTEGER;
      },
      width: "fit",
    },
  ];
}

function Plans({ row: { plans } }: { row: Row }) {
  const [first, ...rest] = plans;
  if (!first) return <span className="muted">None</span>;
  return (
    <>
      <RouteLink item={first.schedule_id} subpage="policies" view="Backups">
        {first.name}
      </RouteLink>
      {rest.length > 0 && <span className="muted"> and {rest.length} more</span>}
    </>
  );
}
