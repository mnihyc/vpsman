import { useRef } from "react";
import { contentsText, type BackupRow } from "../../backups/backupRows";
import { scopeFromRecord } from "../../backups/backupScope";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../components/ConsoleDataGrid";
import { useConsole } from "../../console/ConsoleContext";
import { useNavigation, useServers } from "../../console/navigation";
import { useBackupRow } from "../../hooks/useBackupRow";
import { useBackupRows } from "../../hooks/useBackupRows";
import { exactServerExpression } from "../../serverChoice";
import { formatByteCount } from "../../telemetryMetrics";
import type { BackupRequestRecord } from "../../types";
import { Button, Segmented } from "../../ui/controls";
import { Empty, Notice, Status, Time, useCopy } from "../../ui/display";
import { PageActions, PageSummary } from "../../ui/page";
import "../../ui/pages/backups.css";
import { timestampMillis } from "../../utils";
import { LoadProblem } from "../../components/LoadProblem";
import { BackupSheet, StartedBy, useBackupDownload } from "./BackupSheet";
import { useBackUpNow } from "./useBackUpNow";

type Filter = "all" | "failed" | "stopped" | "no_file" | "ready";
const FILTERS: ReadonlyArray<{ label: string; value: Filter }> = [
  { label: "All", value: "all" },
  { label: "Ready", value: "ready" },
  { label: "Failed", value: "failed" },
  { label: "No file", value: "no_file" },
  { label: "Stopped", value: "stopped" },
];

/** Every backup that was made, with its stored file. */
export function BackupHistoryPage() {
  const { permissions } = useConsole();
  const { go, href, route, setTab } = useNavigation();
  const { name } = useServers();
  const backUp = useBackUpNow();
  const [, copy] = useCopy();
  const download = useBackupDownload();

  // An open backup takes the filter's place in the address.
  const lastFilter = useRef<string | null>(null);
  if (route.item === null) lastFilter.current = route.tab;
  const filter =
    FILTERS.find(({ value }) => value === lastFilter.current)?.value ?? "all";
  const condition =
    filter === "all"
      ? null
      : filter === "no_file"
        ? "state in [no_file, file_missing]"
        : `state = ${filter}`;
  const { rows, summary, available, remote, refresh } =
    useBackupRows(condition);
  const listed = rows.find((row) => row.id === route.item);
  const lookup = useBackupRow(listed ? null : route.item);
  const opened = listed ?? lookup.row;
  const count = (value: Filter) => {
    if (value === "failed") return summary?.failed;
    if (value === "stopped") return summary?.stopped;
    if (value === "no_file") return summary?.missing;
  };

  const open = (id: string | null) =>
    go("Backups", "requests", id ? { item: id } : { tab: lastFilter.current });
  const backUpAgain = (backup: BackupRequestRecord) =>
    backUp.open({
      scope: scopeFromRecord(backup),
      servers: exactServerExpression([backup.client_id]),
    });
  const backUpNow = (
    <Button
      disabledReason={!permissions.runJobs && "Your account may not run jobs"}
      onClick={() => backUp.open()}
      variant="primary"
    >
      Back up now
    </Button>
  );

  const rowActions: ConsoleDataGridAction<BackupRow>[] = [
    {
      hidden: (chosen) => chosen.length !== 1 || !isReady(chosen[0]),
      label: "Restore",
      onSelect: ([row]) => go("Backups", "restore", { item: row.id }),
    },
    {
      hidden: (chosen) => chosen.length !== 1 || !isReady(chosen[0]),
      label: "Download",
      onSelect: ([row]) => void download.start(row),
    },
    {
      disabled: () => !permissions.runJobs,
      hidden: (chosen) => chosen.length !== 1 || !chosen[0].backup,
      label: "Back up again",
      onSelect: ([row]) => row.backup && backUpAgain(row.backup),
    },
  ];
  const bulkActions: ConsoleDataGridAction<BackupRow>[] = [
    {
      label: "Copy backup IDs",
      onSelect: (chosen) =>
        void copy(chosen.flatMap((row) => row.backup?.id ?? []).join("\n")),
    },
    {
      disabled: (chosen) => chosen.every((row) => !row.file),
      label: "Copy paths in storage",
      onSelect: (chosen) =>
        void copy(
          chosen.flatMap((row) => row.file?.object_key ?? []).join("\n"),
        ),
    },
  ];

  return (
    <>
      <PageSummary>
        {summary && (
          <>
            {remote.total !== summary.total && `${remote.total} of `}
            {summary.total} {summary.total === 1 ? "backup" : "backups"},{" "}
            {formatByteCount(summary.stored_bytes)} stored in total
            {summary.failed > 0 && `, ${summary.failed} failed`}
          </>
        )}
      </PageSummary>
      <PageActions>{backUpNow}</PageActions>
      {backUp.outcome && <div className="pageNotice">{backUp.outcome}</div>}
      <LoadProblem
        available={available}
        error={remote.queryError ? null : remote.error}
        onRetry={refresh}
        what="backups"
      >
        {download.problem && (
          <div className="pageNotice">
            <Notice
              onDismiss={download.dismiss}
              title="The file could not be downloaded"
              tone="bad"
            >
              {download.problem}
            </Notice>
          </div>
        )}
        <ConsoleDataGrid
          actions={bulkActions}
          columns={historyColumns(name)}
          defaultSorting={[{ desc: true, id: "made" }]}
          empty={
            filter === "all" ? (
              <Empty actions={backUpNow} title="No backups yet">
                Backups of configuration files appear here, whether a plan or a
                person started them.
              </Empty>
            ) : (
              <Empty
                actions={
                  <Button onClick={() => setTab(null)}>Show all backups</Button>
                }
                title={EMPTY_FILTER[filter]}
              />
            )
          }
          fill
          getRowId={(row) => row.id}
          itemLabel="backups"
          loading={!available}
          onOpenRow={(row) => open(row.id)}
          pageResetKey={filter}
          rowActions={rowActions}
          rowHref={(row) => href("Backups", "requests", { item: row.id })}
          remote={remote}
          rows={rows}
          searchPlaceholder="Filter by server, path or plan"
          storageKey="vpsman.grid.backups.history"
          title="Backups"
          toolbarActions={
            <Segmented
              label="Show"
              onChange={(value) => setTab(value === "all" ? null : value)}
              options={FILTERS.filter(
                ({ value }) =>
                  value !== "stopped" ||
                  filter === "stopped" ||
                  !!summary?.stopped,
              ).map((option) => ({
                ...option,
                count: count(option.value) || undefined,
              }))}
              value={filter}
            />
          }
        />
      </LoadProblem>
      <BackupSheet
        lookupError={lookup.error}
        onRetry={lookup.retry}
        loading={lookup.loading}
        onClose={() => open(null)}
        onRunAgain={backUpAgain}
        open={route.item !== null}
        row={opened}
      />
      {backUp.sheet}
    </>
  );
}

const EMPTY_FILTER: Record<Exclude<Filter, "all">, string> = {
  failed: "No failed backups",
  stopped: "No stopped backups",
  no_file: "No missing files to review",
  ready: "No backup can be restored",
};

function isReady(row: BackupRow): boolean {
  return row.state.code === "ready";
}

/** Also lists the backups to choose from when restoring. */
export function historyColumns(
  name: (clientId: string) => string,
): ConsoleDataGridColumn<BackupRow>[] {
  return [
    {
      cell: (row) => name(row.clientId),
      header: "Server",
      id: "server",
      searchValue: (row) => `${name(row.clientId)} ${row.clientId} ${row.id}`,
      sortValue: (row) => name(row.clientId).toLowerCase(),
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
      cell: (row) => <Time value={row.createdAt} />,
      header: "Made",
      id: "made",
      sortValue: (row) => timestampMillis(row.createdAt),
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
        backup ? (
          <StartedBy backup={backup} />
        ) : (
          <span className="muted">–</span>
        ),
      header: "Started by",
      id: "origin",
      searchValue: ({ backup }) =>
        backup?.source_schedule_id
          ? `plan ${backup.source_schedule_id}`
          : "by hand",
      sortValue: ({ backup }) => backup?.source_schedule_id ?? "",
      width: "fit",
    },
    {
      cell: ({ backup }) =>
        backup ? (
          contentsText(backup)
        ) : (
          <span className="muted">Not known</span>
        ),
      header: "Contents",
      id: "contents",
      minSize: 120,
      searchValue: ({ backup }) =>
        `${backup?.paths.join(" ") ?? ""}${backup?.include_config ? " agent settings" : ""}`,
      size: 260,
      tooltip: ({ backup }) =>
        backup && backup.paths.length > 1 ? backup.paths.join("\n") : undefined,
      width: "grow",
    },
  ];
}
