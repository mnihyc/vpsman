import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  restoreOutcome,
  undoOutcome,
  type RestoreOutcome,
  type UndoOutcome,
} from "../../../backups/restoreOutcome";
import { DEFAULT_RESTORE_SECS } from "../../../backups/restore";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../../components/ConsoleDataGrid";
import { useConfirm } from "../../../console/confirm";
import { useConsole } from "../../../console/ConsoleContext";
import {
  JobLink,
  ServerLink,
  useNavigation,
  useServers,
} from "../../../console/navigation";
import { useRecentJobs } from "../../../hooks/useRecentJobs";
import { jobIsFinal, jobStatusLook, targetReason } from "../../../jobLabels";
import { agentMay } from "../../../runTargets";
import type { JobHistoryRecord } from "../../../types";
import { Button } from "../../../ui/controls";
import { Empty, Facts, Status, Time } from "../../../ui/display";
import { Sheet } from "../../../ui/overlays";
import { timestampMillis } from "../../../utils";
import { LoadProblem } from "../../../components/LoadProblem";
import { fileCount, RestoreResult, UndoResult } from "./RestoreSteps";
import { useUndo, type StepRun } from "./useRestore";

/** What each of these jobs did is read from its output, one by one. */
const RESTORES_SHOWN = 20;
const STILL_LOCKED = "Nothing was started, because the console is still locked.";

/** What one restore job did, and where. */
type Report = {
  problem: string | null;
  restored: RestoreOutcome | null;
  serverId: string | null;
  undone: UndoOutcome | null;
};

type Row = { job: JobHistoryRecord; report: Report | null };

/** Tests, restores and undos of the last time, each with its result. */
export function RecentRestores({ toolbar }: { toolbar: ReactNode }) {
  const { error, jobs, reload } = useRecentJobs(
    "type in [restore, restore_rollback]",
    RESTORES_SHOWN,
  );
  const { jobHref, openJob } = useNavigation();
  const { name } = useServers();
  const reports = useReports(jobs ?? []);
  const [openId, setOpenId] = useState<string | null>(null);
  const rows: Row[] = (jobs ?? []).map((job) => ({
    job,
    report: reports.get(job.id) ?? null,
  }));
  const opened = rows.find((row) => row.job.id === openId) ?? null;
  return (
    <>
      <LoadProblem
        available={jobs !== null}
        error={error}
        onRetry={reload}
        what="recent restores"
      >
        <ConsoleDataGrid
          columns={columns(name)}
          defaultSorting={[{ desc: true, id: "started" }]}
          empty={
            <Empty title="Nothing has been restored yet">
              Choose a backup to restore it or to test it.
            </Empty>
          }
          fill
          getRowId={(row) => row.job.id}
          itemLabel="restores"
          loading={jobs === null}
          onOpenRow={(row) => setOpenId(row.job.id)}
          rowActions={[
            {
              hidden: (chosen) => chosen.length !== 1,
              label: "Open job",
              onSelect: ([row]) => openJob(row.job.id),
            },
          ]}
          rowHref={(row) => jobHref(row.job.id)}
          rows={rows}
          searchPlaceholder="Filter by server or result"
          storageKey="vpsman.grid.backups.recentRestores"
          title="Recent restores"
          toolbarActions={toolbar}
        />
      </LoadProblem>
      <Sheet
        onClose={() => setOpenId(null)}
        open={opened !== null}
        title={(opened && kindOf(opened)) ?? "Restore"}
      >
        {opened && <RestoreReport key={opened.job.id} row={opened} />}
      </Sheet>
    </>
  );
}

/** Reads targets and output of every job once it is over. */
function useReports(
  jobs: readonly JobHistoryRecord[],
): ReadonlyMap<string, Report> {
  const { loadJobOutputs, loadJobTargets } = useConsole().dashboard;
  const [reports, setReports] = useState<ReadonlyMap<string, Report>>(
    new Map(),
  );
  /** The state a job was read in; it is read again when that has changed. */
  const asked = useRef(new Map<string, string>());
  useEffect(() => {
    for (const { id, status } of jobs) {
      if (asked.current.get(id) === status) continue;
      asked.current.set(id, status);
      void (async () => {
        const [target] = await loadJobTargets(id);
        const serverId = target?.client_id ?? null;
        const outputs =
          serverId && jobIsFinal(status)
            ? await loadJobOutputs(id, serverId)
            : [];
        const report: Report = {
          problem: target ? targetReason(target) : null,
          restored: serverId ? restoreOutcome(outputs, serverId) : null,
          serverId,
          undone: serverId ? undoOutcome(outputs, serverId) : null,
        };
        setReports((current) => new Map(current).set(id, report));
      })().catch(() => asked.current.delete(id));
    }
  }, [jobs, loadJobOutputs, loadJobTargets]);
  return reports;
}

/** A test is a restore job as well; only its report tells them apart. */
function kindOf({ job, report }: Row): string | null {
  if (job.command_type.endsWith("restore_rollback")) return "Undo";
  if (!report) return null;
  return report.restored?.kind === "tested" ? "Test" : "Restore";
}

function resultText({ job, report }: Row): string {
  const { restored = null, undone = null } = report ?? {};
  if (undone) {
    return undone.failures.length > 0
      ? `${fileCount(undone.undone)} put back, ${undone.failures.length} not`
      : `${fileCount(undone.undone)} put back`;
  }
  if (restored?.kind === "tested") {
    return `Passed, ${fileCount(restored.files)}`;
  }
  if (restored) {
    return restored.failedCommand
      ? `${fileCount(restored.files)} restored, command failed`
      : `${fileCount(restored.files)} restored`;
  }
  return report?.problem ?? jobStatusLook(job.status).label;
}

function toneOf({ job, report }: Row) {
  if (report?.undone?.failures.length) return "warn";
  if (report?.restored?.kind === "restored" && report.restored.failedCommand) {
    return "warn";
  }
  return jobStatusLook(job.status).tone;
}

function RestoreReport({ row }: { row: Row }) {
  const { privilege } = useConsole();
  const { byId, name } = useServers();
  const confirm = useConfirm();
  const { job, report } = row;
  const serverId = report?.serverId ?? null;
  const [undone, setUndone] = useState<StepRun<UndoOutcome> | null>(null);
  const undo = useUndo({ onStarted: setUndone, serverId: serverId ?? "" });
  const run = {
    jobId: job.id,
    problem: report?.problem ?? null,
    running: !jobIsFinal(job.status),
  };

  async function askToUndo() {
    if (!serverId) return;
    const server = byId.get(serverId);
    await confirm({
      confirmLabel: "Undo restore",
      detail:
        "Every restored file is put back to what was there before, unless somebody has changed it since.",
      run: async () => {
        const material = await privilege.ensure("to undo this restore");
        if (!material) throw new Error(STILL_LOCKED);
        await undo.send(
          await undo.freeze(job.id, {
            timeLimitSecs: DEFAULT_RESTORE_SECS,
            withoutRoot: server ? !agentMay(server, "restore") : false,
          }),
          material,
        );
      },
      title: `Undo the restore on ${name(serverId)}?`,
      tone: "danger",
    });
  }

  return (
    <div className="autoSheet">
      <Facts
        items={[
          serverId && { label: "Server", value: <ServerLink id={serverId} /> },
          { label: "Started", value: <Time value={job.created_at} /> },
          {
            label: "Result",
            value: (
              <Status pulse={run.running} tone={toneOf(row)}>
                {resultText(row)}
              </Status>
            ),
          },
          {
            label: "Job",
            value: <JobLink id={job.id}>Open job</JobLink>,
          },
        ].filter((item) => typeof item !== "string")}
      />
      {serverId && report?.restored?.kind === "restored" && (
        <RestoreResult
          onUndo={() => void askToUndo()}
          run={{ ...run, outcome: report.restored }}
          serverId={serverId}
          undone={undone !== null}
        />
      )}
      {report?.undone && <UndoResult run={{ ...run, outcome: report.undone }} />}
      {undone && <UndoResult run={undone} />}
    </div>
  );
}

function columns(
  name: (clientId: string) => string,
): ConsoleDataGridColumn<Row>[] {
  const server = ({ report }: Row) =>
    report?.serverId ? name(report.serverId) : null;
  return [
    {
      cell: (row) => server(row) ?? <span className="muted">–</span>,
      header: "Server",
      id: "server",
      searchValue: (row) => `${server(row) ?? ""} ${row.job.id}`,
      sortValue: (row) => server(row)?.toLowerCase() ?? "",
      width: "fit",
    },
    {
      cell: (row) => kindOf(row) ?? <span className="muted">–</span>,
      header: "What",
      id: "kind",
      searchValue: kindOf,
      sortValue: kindOf,
      width: "fit",
    },
    {
      cell: (row) => (
        <Status pulse={!jobIsFinal(row.job.status)} tone={toneOf(row)}>
          {resultText(row)}
        </Status>
      ),
      header: "Result",
      id: "result",
      minSize: 160,
      mobileState: true,
      searchValue: resultText,
      size: 260,
      sortValue: resultText,
      width: "grow",
    },
    {
      cell: ({ job }) => <Time value={job.created_at} />,
      header: "Started",
      id: "started",
      sortValue: ({ job }) => timestampMillis(job.created_at),
      width: "fit",
    },
  ];
}
