import { Archive, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { contentsText, type BackupRow } from "../../backups/backupRows";
import { isBackupPlan } from "../../backups/planSchedule";
import { nextRunAt, scheduleState } from "../../schedules/scheduleState";
import { scopeFromRecord } from "../../backups/backupScope";
import { backupTime, type ServerProtection } from "../../backups/protection";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { RouteLink, useNavigation, useServers } from "../../console/navigation";
import { useBackupRow } from "../../hooks/useBackupRow";
import { useBackupRows } from "../../hooks/useBackupRows";
import { useServerProtection } from "../../hooks/useServerBackups";
import { useTableMemory } from "../../listMemory";
import { describeCron } from "../../schedules/cadence";
import { exactServerExpression } from "../../serverChoice";
import { formatByteCount } from "../../telemetryMetrics";
import type { BackupRequestRecord, ScheduleRecord } from "../../types";
import { Button } from "../../ui/controls";
import { Empty, Status, Time } from "../../ui/display";
import "../../ui/pages/automation.css";
import "../../ui/pages/backups.css";
import { timestampMillis } from "../../utils";
import { LoadProblem } from "../../components/LoadProblem";
import { BackupSheet, StartedBy } from "./BackupSheet";
import { PlanEditor } from "./PlanEditor";
import { useBackupActions } from "./useBackupActions";
import { useBackUpNow } from "./useBackUpNow";

/**
 * Backups of one server: whether it is protected, by which plans, and every
 * backup it has. Used on the server's page and in the list of all servers.
 */
export function ServerBackups({ clientId }: { clientId: string }) {
  const { dashboard, permissions } = useConsole();
  const { go } = useNavigation();
  const { byId } = useServers();
  const { plansError, protection, records } = useServerProtection(clientId);
  const { rows, remote, available, refresh } = useBackupRows(null, clientId);
  const memory = useTableMemory("server-backups");
  const [openId, setOpenId] = useState<string | null>(null);
  // Newer backups can move an open one off this page of the list.
  const listed = rows.find((row) => row.id === openId);
  const lookup = useBackupRow(listed ? null : openId);
  const [planning, setPlanning] = useState(false);
  const backUp = useBackUpNow();
  const itself = useMemo(() => exactServerExpression([clientId]), [clientId]);
  const backUpAgain = (backup: BackupRequestRecord) =>
    backUp.open({ scope: scopeFromRecord(backup), servers: itself });
  const { problem, rowActions } = useBackupActions({ onRunAgain: backUpAgain });
  const newest = protection?.lastGood ?? null;
  const running = rows.some((row) => row.state.code === "running");
  const gone = !byId.has(clientId) && "This server no longer exists";

  return (
    <div className="bakServer">
      <div className="bakServerHead">
        <div className="autoStatus">
          {protection && (
            <>
              <Status tone={protection.tone}>
                <strong>{protection.label}</strong>
              </Status>
              <p>
                <ProtectionText protection={protection} running={running} />
              </p>
            </>
          )}
        </div>
        <div className="btnRow">
          {newest && (
            <Button
              onClick={() => go("Backups", "restore", { item: newest.id })}
            >
              Restore the newest
            </Button>
          )}
          {protection && protection.plans.length === 0 && (
            <Button
              disabledReason={
                permissions.manageBackupPlans
                  ? gone
                  : "Your account may not change backup plans"
              }
              icon={Plus}
              onClick={() => setPlanning(true)}
            >
              New plan
            </Button>
          )}
          <Button
            disabledReason={
              permissions.runJobs ? gone : "Your account may not run jobs"
            }
            icon={Archive}
            onClick={() => backUp.open({ servers: itself })}
            variant="primary"
          >
            Back up now
          </Button>
        </div>
      </div>
      {backUp.outcome}
      <LoadProblem
        available={false}
        error={plansError}
        onRetry={dashboard.loadBackupPolicies}
        what="backup plans"
      />
      {protection && protection.plans.length > 0 && (
        <Plans plans={protection.plans} />
      )}
      <LoadProblem
        available={available}
        error={records.error ?? (remote.queryError ? null : remote.error)}
        onRetry={() => {
          records.reload();
          refresh();
        }}
        what="backups of this server"
      >
        {problem}
        <ConsoleDataGrid
          {...memory}
          columns={COLUMNS}
          defaultPageSize={25}
          defaultSorting={[{ desc: true, id: "made" }]}
          empty={
            <Empty compact title="No backups yet">
              {protection && protection.plans.length > 0
                ? "The first one is made at the next run of its plan."
                : "Back it up now, or include it in a plan."}
            </Empty>
          }
          getRowId={(row) => row.id}
          itemLabel="backups"
          loading={!available}
          onOpenRow={(row) => setOpenId(row.id)}
          rowActions={rowActions}
          rows={rows}
          remote={remote}
          searchPlaceholder="Search backups"
          storageKey="vpsman.grid.backups.server"
          title="Backups of this server"
        />
      </LoadProblem>
      <BackupSheet
        loading={!listed && lookup.loading}
        onClose={() => setOpenId(null)}
        onRunAgain={backUpAgain}
        open={openId !== null}
        row={listed ?? lookup.row}
      />
      {backUp.sheet}
      {planning && (
        <PlanEditor onClose={() => setPlanning(false)} servers={itself} />
      )}
    </div>
  );
}

/** Why the state is what it is, and what happens next. */
function ProtectionText({
  protection: { code, lastAttempt, lastGood, plans },
  running,
}: {
  protection: ServerProtection;
  running: boolean;
}) {
  if (running) return <>A backup is being made right now.</>;
  if (lastGood) {
    return (
      <>
        Newest good backup <Time value={backupTime(lastGood)} />.
        {code === "last_failed" && lastAttempt && (
          <>
            {" "}
            The last attempt <Time value={lastAttempt.created_at} /> failed.
          </>
        )}
        {code === "late" &&
          (plans.length > 0
            ? " This copy is older than its backup schedule allows."
            : " No active plan includes this server.")}
      </>
    );
  }
  switch (code) {
    case "no_good_backup":
      return <>No backup of this server can be restored.</>;
    case "unconfirmed":
      return lastAttempt ? (
        <>The first backup has not been stored yet.</>
      ) : (
        <>Its plan has not run yet.</>
      );
    default:
      return <>No plan includes this server, and nobody has backed it up.</>;
  }
}

function Plans({ plans }: { plans: readonly ScheduleRecord[] }) {
  return (
    <ul aria-label="Plans" className="bakPlans">
      {plans.map((schedule) => {
        const state = scheduleState(schedule);
        const next = nextRunAt(schedule);
        return (
          <li key={schedule.id}>
            {isBackupPlan(schedule) ? (
              <RouteLink item={schedule.id} subpage="policies" view="Backups">
                {schedule.name}
              </RouteLink>
            ) : (
              <RouteLink
                item={schedule.id}
                subpage="schedules"
                view="Automation"
              >
                {schedule.name}
              </RouteLink>
            )}{" "}
            <span className="muted">
              {!isBackupPlan(schedule) && "Timer without retention rules. "}
              {describeCron(schedule.cron_expr ?? "")},{" "}
              {state.code === "paused_until" || !next ? (
                state.label
              ) : (
                <>
                  next <Time value={next} />
                </>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

const COLUMNS: ConsoleDataGridColumn<BackupRow>[] = [
  {
    cell: (row) => <Time value={row.createdAt} />,
    header: "Made",
    id: "made",
    sortValue: (row) => timestampMillis(row.createdAt),
    width: "fit",
  },
  {
    cell: ({ state }) => (
      <Status detail={state.detail} pulse={state.pulse} tone={state.tone}>
        {state.label}
      </Status>
    ),
    header: "State",
    id: "state",
    mobileState: true,
    sortValue: ({ state }) => state.label,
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
    id: "size",
    sortValue: ({ file }) => file?.size_bytes ?? -1,
    width: "fit",
  },
  {
    cell: ({ backup }) =>
      backup ? <StartedBy backup={backup} /> : <span className="muted">–</span>,
    header: "Started by",
    id: "origin",
    sortValue: ({ backup }) => backup?.source_schedule_id ?? "",
    width: "fit",
  },
  {
    cell: ({ backup }) =>
      backup ? contentsText(backup) : <span className="muted">Not known</span>,
    header: "Contents",
    hideBelow: 620,
    id: "contents",
    minSize: 100,
    searchValue: ({ backup }) => backup?.paths.join(" ") ?? "",
    size: 200,
    width: "grow",
  },
];
