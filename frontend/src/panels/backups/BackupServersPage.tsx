import { Archive, History, Plus } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useBackupCoverage } from "../../hooks/useServerBackups";
import { contentsText } from "../../backups/backupRows";
import { isBackupPlan } from "../../backups/planSchedule";
import {
  backupTime,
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
import { RouteLink, useNavigation, useServers } from "../../console/navigation";
import { useAskedChoice, useTableMemory } from "../../listMemory";
import { nextRunAt, scheduleState } from "../../schedules/scheduleState";
import { exactServerExpression } from "../../serverChoice";
import { serverCount } from "../../runTargets";
import { formatByteCount } from "../../telemetryMetrics";
import type { AgentView, BackupArtifactRecord } from "../../types";
import { Button, Segmented } from "../../ui/controls";
import { Empty, Status, Time } from "../../ui/display";
import { Sheet } from "../../ui/overlays";
import { PageActions, PageSummary } from "../../ui/page";
import "../../ui/pages/backups.css";
import { timestampMillis } from "../../utils";
import { LoadProblem } from "../../components/LoadProblem";
import { PlanEditor } from "./PlanEditor";
import { ServerBackups } from "./ServerBackups";
import { useBackUpNow } from "./useBackUpNow";

type Row = ServerProtection & {
  /** The stored file of the last good backup. */
  file: BackupArtifactRecord | null;
  server: AgentView;
};
type Filter = "all" | "attention";
const NO_RUN = "Your account may not run jobs";
const NO_PLAN = "Your account may not change backup plans";

/** Is every server protected? The ones that are not come first. */
export function BackupServersPage() {
  const { dashboard, permissions, scope } = useConsole();
  const { go, href, leave, route, setTab } = useNavigation();
  const { byId, name } = useServers();
  const backUp = useBackUpNow();
  const memory = useTableMemory("backups:servers");
  /** The servers a new plan starts with; null while none is being made. */
  const [planning, setPlanning] = useState<string | null>(null);
  const { backupPolicies, schedules } = dashboard;
  const coverage = useBackupCoverage(scope.agents.map((server) => server.id));
  const { artifacts: backupArtifacts, backups } = coverage;

  // The address names a filter, the form or the open server.
  const tab = route.tab ?? "all";
  const filter = useAskedChoice<Filter>(
    "backups:servers:view",
    tab === "all" || tab === "attention" ? tab : undefined,
    "all",
  );
  const openId =
    tab === "all" || tab === "attention" || tab === "new" ? null : tab;

  // The form has an address, so that a link can open it.
  const { open: openForm } = backUp;
  useEffect(() => {
    if (tab !== "new") return;
    openForm();
    go("Backups", "overview", {
      force: true,
      replace: true,
      tab: filter === "all" ? null : filter,
    });
    // Only the arrival opens the form.
  }, [tab]);

  const known = coverage.known && dashboard.backupPoliciesEvidenceAvailable;
  // Until the backups are known, a row would claim that a server has none.
  const rows = useMemo<Row[]>(() => {
    if (!known) return [];
    const files = new Map(backupArtifacts.map((file) => [file.id, file]));
    return serverProtections(scope.agents, {
      artifacts: backupArtifacts,
      backups,
      plans: backupPolicies,
      schedules,
    }).map((protection, index) => ({
      ...protection,
      file: files.get(protection.lastGood?.artifact_id ?? "") ?? null,
      server: scope.agents[index],
    }));
  }, [
    backupArtifacts,
    backupPolicies,
    backups,
    known,
    scope.agents,
    schedules,
  ]);
  const summary = summarizeProtection(rows);
  const chosen = (servers: readonly Row[]) =>
    exactServerExpression(servers.map((row) => row.clientId));

  const bulkActions: ConsoleDataGridAction<Row>[] = [
    {
      description: () => (permissions.runJobs ? "" : NO_RUN),
      disabled: () => !permissions.runJobs,
      label: "Back up now",
      onSelect: (servers) => backUp.open({ servers: chosen(servers) }),
      quick: Archive,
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
      disabled: ([row]) => row.lastGood === null,
      description: ([row]) =>
        row.lastGood === null ? "It has no backup that can be restored" : "",
      label: "Restore the newest",
      onSelect: ([row]) =>
        go("Backups", "restore", { item: row.lastGood?.id ?? null }),
      quick: History,
    },
    {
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
        <Button
          disabledReason={!permissions.manageBackupPlans && NO_PLAN}
          icon={Plus}
          onClick={() =>
            setPlanning(scope.active ? scope.fleetQuery.trim() : "")
          }
        >
          New plan
        </Button>
        <Button
          disabledReason={!permissions.runJobs && NO_RUN}
          icon={Archive}
          onClick={() => backUp.open()}
          variant="primary"
        >
          Back up now
        </Button>
      </PageActions>
      {backUp.outcome && <div className="pageNotice">{backUp.outcome}</div>}
      <LoadProblem
        available={known}
        error={coverage.error ?? dashboard.backupSourcesError(["policies"])}
        onRetry={() =>
          Promise.all([coverage.reload(), dashboard.loadBackupPolicies()])
        }
        what="backups"
      >
        <ConsoleDataGrid
          {...memory}
          actions={bulkActions}
          columns={columns(name)}
          defaultSorting={[{ desc: false, id: "state" }]}
          empty={
            <NoServers
              filtered={
                filter === "all"
                  ? null
                  : {
                      onShowAll: () => setTab(null, { fresh: true }),
                      title: "Every server here is protected",
                    }
              }
            />
          }
          fill
          getRowId={(row) => row.clientId}
          itemLabel="servers"
          loading={!known || !dashboard.fleetCoreEvidenceAvailable}
          onOpenRow={(row) => setTab(row.clientId)}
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
                { count: rows.length || undefined, label: "All", value: "all" },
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
        onClose={() =>
          leave("Backups", "overview", {
            tab: filter === "all" ? null : filter,
          })
        }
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
  return row.code !== "protected";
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
      ]
        .filter(Boolean)
        .join(", ")}
    </>
  );
}

function columns(
  name: (clientId: string) => string,
): ConsoleDataGridColumn<Row>[] {
  const next = (row: Row) =>
    row.plans
      .flatMap((schedule) => nextRunAt(schedule) ?? [])
      .sort((left, right) => timestampMillis(left) - timestampMillis(right))[0];
  /** A plan can be on and still wait, until a date somebody chose. */
  const paused = (row: Row) =>
    row.plans.length > 0 &&
    row.plans.every(
      (schedule) => scheduleState(schedule).code === "paused_until",
    );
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
      cell: (row) => (
        <strong>
          <Time value={row.lastGood ? backupTime(row.lastGood) : undefined} />
        </strong>
      ),
      header: "Last good backup",
      id: "last",
      sortValue: (row) =>
        row.lastGood ? timestampMillis(backupTime(row.lastGood)) : 0,
      width: "fit",
    },
    {
      align: "end",
      cell: ({ file }) =>
        file ? (
          formatByteCount(file.size_bytes)
        ) : (
          <span className="muted">–</span>
        ),
      header: "Size",
      hideBelow: 900,
      id: "size",
      sortValue: ({ file }) => file?.size_bytes ?? -1,
      width: "fit",
    },
    {
      cell: ({ lastGood }) =>
        lastGood ? contentsText(lastGood) : <span className="muted">–</span>,
      header: "Contents",
      hideBelow: 1100,
      id: "contents",
      minSize: 120,
      searchValue: ({ lastGood }) => (lastGood ? contentsText(lastGood) : ""),
      size: 200,
      tooltip: ({ lastGood }) =>
        lastGood && lastGood.paths.length > 1
          ? lastGood.paths.join("\n")
          : undefined,
      width: "grow",
    },
    {
      cell: (row) => <Plans row={row} />,
      header: "Plan",
      hideBelow: 727,
      id: "plan",
      minSize: 110,
      mobileValue: true,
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
      hideBelow: 815,
      id: "next",
      mobileValue: true,
      sortValue: (row) => {
        const at = next(row);
        return at ? timestampMillis(at) : Number.MAX_SAFE_INTEGER;
      },
      width: "fit",
    },
  ];
}

function Plans({ row: { plans } }: { row: Row }) {
  if (plans.length === 0) return <span className="muted">None</span>;
  return plans.map((plan, index) => (
    <Fragment key={plan.id}>
      {index > 0 && ", "}
      {isBackupPlan(plan) ? (
        <RouteLink item={plan.id} subpage="policies" view="Backups">
          {plan.name}
        </RouteLink>
      ) : (
        <RouteLink item={plan.id} subpage="schedules" view="Automation">
          {plan.name}
        </RouteLink>
      )}
    </Fragment>
  ));
}
