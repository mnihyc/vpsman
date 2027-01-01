import { ListChecks } from "lucide-react";
import { useMemo, useState } from "react";
import { automaticJobTimeout } from "../../../jobMaxTimeout";
import { DEFAULT_RESTORE_SECS } from "../../../backups/restore";
import {
  restoreAddress,
  type RestoreEntry as Row,
} from "../../../backups/restoreHistory";
import {
  restoreOutcome,
  undoOutcome,
  type UndoOutcome,
} from "../../../backups/restoreOutcome";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../../components/ConsoleDataGrid";
import { LoadProblem } from "../../../components/LoadProblem";
import { useConsole } from "../../../console/ConsoleContext";
import {
  RouteButton,
  RouteLink,
  ServerLink,
  useNavigation,
  useServers,
} from "../../../console/navigation";
import { useEvidenceSearch } from "../../../hooks/useEvidenceSearch";
import { useServerOutput } from "../../../hooks/useServerOutput";
import { useTableMemory } from "../../../listMemory";
import {
  targetIsFinal,
  targetReason,
  targetStatusLook,
} from "../../../jobLabels";
import { agentMay } from "../../../runTargets";
import { Button } from "../../../ui/controls";
import {
  Empty,
  Facts,
  LoadingRows,
  Notice,
  Status,
  Time,
} from "../../../ui/display";
import { Sheet } from "../../../ui/overlays";
import { timestampMillis } from "../../../utils";
import { fileCount, RestoreResult, UndoResult } from "./RestoreSteps";
import { UndoReview } from "./UndoReview";
import { useUndo, type StepRun } from "./useRestore";

const HISTORY = "/api/v1/backups/restores/search";
const LABEL = { restore: "Restore", test: "Test", undo: "Undo" };
const address = (row: Row) => restoreAddress(row.job_id, row.client_id);
const rowId = (row: Row) => address(row).item;
// Match the cadence of the other live job lists while the tab is visible.
const refreshEvery = (rows: Row[]) =>
  rows.some((row) => !targetIsFinal(row.status)) ? 5_000 : 30_000;

/** Load counts for this page. Only the selected target needs its full report. */
export function RecentRestoresPage() {
  const { go, href, route } = useNavigation();
  const { name } = useServers();
  const { rows, available, remote, refresh } = useEvidenceSearch<Row>(
    HISTORY,
    "Search retained results by server, backup or job ID. Try kind = test && state = failed, or kind = restore && started >= now-7d.",
    null,
    { refreshEvery },
  );
  const { onSearchChange, search } = useTableMemory("restores");
  const error = remote.queryError ? null : remote.error;
  const opened = rows.find((row) => rowId(row) === route.item);
  return (
    <>
      <LoadProblem
        available={available}
        error={error}
        onRetry={refresh}
        what="recent restores"
      >
        <ConsoleDataGrid
          columns={columns(name)}
          defaultPageSize={25}
          defaultSorting={[{ desc: true, id: "started" }]}
          empty={
            <Empty
              title="No restores here"
              actions={
                <RouteButton view="Backups" subpage="restore">
                  Choose a backup
                </RouteButton>
              }
            >
              Choose a backup to restore it or to test it.
            </Empty>
          }
          fill
          getRowId={rowId}
          itemLabel="restores"
          loading={!available}
          onOpenRow={(row) => go("Backups", "restore_history", address(row))}
          onSearchChange={onSearchChange}
          rowActions={[
            {
              label: "Open job",
              onSelect: ([row]) =>
                go("Jobs", "history", { item: row.job_id, tab: row.client_id }),
              quick: ListChecks,
            },
          ]}
          rowHref={(row) => href("Backups", "restore_history", address(row))}
          rows={rows}
          remote={remote}
          search={search}
          searchPlaceholder="Server, result or backup ID"
          storageKey="vpsman.grid.backups.recentRestores"
          title="Recent restores"
        />
      </LoadProblem>
      {route.item && (
        <ReportSheet
          key={route.item}
          target={route.item}
          listed={opened}
          onChange={refresh}
        />
      )}
    </>
  );
}

/** A bookmarked receipt can be on another page or outside the current view.
 * Split only the job prefix. The rest of the address is the exact client ID. */
function ReportSheet({
  target,
  listed,
  onChange,
}: {
  target: string;
  listed?: Row;
  onChange: () => void;
}) {
  const { leave } = useNavigation();
  const separator = target.indexOf(":");
  const jobId = target.slice(0, separator);
  const clientId = target.slice(separator + 1);
  const valid = separator > 0 && !!clientId;
  const lookup = useEvidenceSearch<Row>(
    HISTORY,
    "",
    "id = " + JSON.stringify(jobId),
    {
      enabled: !listed && valid,
      clientId,
      refreshEvery,
      initialRequest: { query: "", pageSize: 1, sorting: [] },
    },
  );
  const row = listed ?? lookup.rows.find((row) => rowId(row) === target);
  return (
    <Sheet
      open
      onClose={() => leave("Backups", "restore_history")}
      title={row ? LABEL[row.kind] : "Restore report"}
    >
      {row ? (
        <RestoreReport row={row} onChange={onChange} />
      ) : (
        <LoadProblem
          available={false}
          what="restore details"
          error={lookup.remote.error}
          onRetry={lookup.refresh}
        >
          {!valid || lookup.available ? (
            <Empty title="This restore is no longer available">
              Check the job and server in the link.
            </Empty>
          ) : (
            <LoadingRows label="Loading the restore" />
          )}
        </LoadProblem>
      )}
    </Sheet>
  );
}

function resultText(row: Row) {
  const counts = row.report;
  if (counts) {
    if (row.kind === "undo")
      return counts.failed
        ? `${fileCount(counts.files)} put back, ${counts.failed} not`
        : `${fileCount(counts.files)} put back`;
    if (row.kind === "test") return `Passed, ${fileCount(counts.files)}`;
    return `${fileCount(counts.files)} restored${counts.command_failed ? ", command failed" : ""}`;
  }
  return targetReason(row) ?? targetStatusLook(row.status).label;
}

function Result({ row, summary = true }: { row: Row; summary?: boolean }) {
  const look = targetStatusLook(row.status);
  const partial = summary && (row.report?.command_failed || row.report?.failed);
  return (
    <Status pulse={look.active} tone={partial ? "warn" : look.tone}>
      {summary ? resultText(row) : look.label}
    </Status>
  );
}

function RestoreReport({ row, onChange }: { row: Row; onChange: () => void }) {
  const { byId } = useServers();
  const { permissions } = useConsole();
  const { job_id: jobId, client_id: serverId } = row;
  const [undone, setUndone] = useState<StepRun<UndoOutcome> | null>(null);
  const undo = useUndo({
    onStarted: (run) => {
      setUndone(run);
      onChange();
    },
    serverId,
  });
  const run = {
    jobId,
    problem: targetReason(row),
    running: !targetIsFinal(row.status),
  };
  const [undoing, setUndoing] = useState(false);
  const server = byId.get(serverId);
  const { outputs, error, retry, loading } = useServerOutput(
    jobId,
    permissions.readJobDetails && !run.running ? serverId : null,
    {
      done: true,
      version: row.status,
      stream: "status",
    },
  );
  const restored = useMemo(
    () => (row.kind !== "undo" ? restoreOutcome(outputs, serverId) : null),
    [outputs, row.kind, serverId],
  );
  const rolledBack = useMemo(
    () => (row.kind === "undo" ? undoOutcome(outputs, serverId) : null),
    [outputs, row.kind, serverId],
  );
  return (
    <div className="autoSheet">
      <Facts
        items={[
          { label: "Server", value: <ServerLink id={serverId} /> },
          { label: "Submitted", value: <Time value={row.created_at} /> },
          {
            label: "Status",
            value: <Result row={row} summary={!restored && !rolledBack} />,
          },
          {
            label: "Job",
            value: (
              <RouteLink
                view="Jobs"
                subpage="history"
                item={jobId}
                tab={serverId}
              >
                Open job
              </RouteLink>
            ),
          },
          row.backup_id
            ? {
                label: "Source",
                value: (
                  <RouteLink
                    view="Backups"
                    subpage="requests"
                    item={row.backup_id}
                  >
                    Open backup
                  </RouteLink>
                ),
              }
            : null,
          row.source_restore_job_id
            ? {
                label: "Source",
                value: (
                  <RouteLink
                    {...restoreAddress(row.source_restore_job_id, serverId)}
                  >
                    Open original restore
                  </RouteLink>
                ),
              }
            : null,
        ]}
      />
      {!run.running && !permissions.readJobDetails && (
        <p>Reading file reports requires job details access.</p>
      )}
      {loading && <LoadingRows label="Loading the file report" />}
      {error && (
        <Notice
          tone="bad"
          title="Could not read the file report"
          action={<Button onClick={retry}>Try again</Button>}
        >
          {error}
        </Notice>
      )}
      {!run.running &&
        permissions.readJobDetails &&
        !loading &&
        !error &&
        !restored &&
        !rolledBack && (
          <Notice
            tone="warn"
            action={<Button onClick={retry}>Check again</Button>}
          >
            No file report is available. The job may have stopped before
            reporting or its output may have expired.
          </Notice>
        )}
      {restored?.kind === "tested" && (
        <p>
          {fileCount(restored.files)} would be restored. No files were changed.
        </p>
      )}
      {restored?.kind === "restored" && (
        <RestoreResult
          includeJobLink={false}
          onUndo={() => setUndoing(true)}
          run={{ ...run, outcome: restored }}
          serverId={serverId}
          undone={!!undone?.running || undone?.outcome?.remaining === 0}
        />
      )}
      {undoing && (
        <UndoReview
          undo={undo}
          sourceId={jobId}
          serverId={serverId}
          report={outputs}
          seconds={automaticJobTimeout(DEFAULT_RESTORE_SECS)}
          withoutRoot={server ? !agentMay(server, "restore") : false}
          onClose={() => setUndoing(false)}
        />
      )}
      {rolledBack && (
        <UndoResult
          includeJobLink={false}
          run={{ ...run, outcome: rolledBack }}
        />
      )}
      {undone && <UndoResult run={undone} />}
    </div>
  );
}

function columns(
  name: (clientId: string) => string,
): ConsoleDataGridColumn<Row>[] {
  return [
    {
      cell: (row) => name(row.client_id),
      header: "Server",
      id: "name",
      sortValue: (row) => row.name,
      width: "fit",
    },
    {
      cell: (row) => LABEL[row.kind],
      header: "What",
      id: "kind",
      sortValue: (row) => row.kind,
      width: "fit",
    },
    {
      cell: (row) => <Result row={row} />,
      header: "Result",
      id: "state",
      minSize: 160,
      mobileState: true,
      size: 260,
      sortValue: (row) => row.status,
      width: "grow",
    },
    {
      cell: (row) => <Time value={row.created_at} />,
      header: "Submitted",
      id: "started",
      sortValue: (row) => timestampMillis(row.created_at),
      width: "fit",
    },
  ];
}
