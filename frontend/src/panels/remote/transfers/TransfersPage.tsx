import { Archive, Download, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { isRestoreCopy } from "../../../backups/restore";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../../components/ConsoleDataGrid";
import { useConsole } from "../../../console/ConsoleContext";
import { useNavigation, useServers } from "../../../console/navigation";
import { useEvidenceSearch } from "../../../hooks/useEvidenceSearch";
import type { FileTransferSessionRecord } from "../../../typesFileTransfer";
import { useByteCountFormatter } from "../../../panelDisplay";
import { Button, Segmented } from "../../../ui/controls";
import { Empty, Status, Time } from "../../../ui/display";
import { PageActions, PageFill, PageSummary } from "../../../ui/page";
import { LOOK_ONLY, remotePermissionsOf, serverAccess } from "../access";
import { useRemoteBackground } from "../background";
import { parentPath } from "../files/paths";
import { ToolNotice } from "../ToolNotices";
import { counted } from "../text";
import { SavedFilesSheet } from "./SavedFiles";
import { TransferServers } from "./TransfersButton";
import { TransferDetails } from "./TransferDetails";
import {
  transferRows,
  transferStages,
  type TransferRow,
  type TransferStage,
} from "./transferRows";
import { AdvancedTransfer } from "./AdvancedTransfer";
import { UploadSheet, type UploadStart } from "./UploadSheet";
import { useRowActions } from "./useRowActions";
import { useSaveTransfers } from "./useSaveTransfers";
import { useLocalTransfers, useRowLook } from "./useTransfers";

const SOURCE = ["fileTransfers"] as const;
/** Transfers of other browsers are only seen by asking for the list again. */
const WATCH_OTHERS_MS = 15_000;
const STAGES = ["all", "moving", "broken", "ready"] as const;

type Filter = (typeof STAGES)[number];

/** Uploads and downloads of all servers: running, broken off, and finished. */
export function TransfersPage() {
  const {
    agents,
    dashboard,
    scope,
    permissions: { readJobDetails },
  } = useConsole();
  const { route, setTab } = useNavigation();
  const { byId, name } = useServers();
  const formatBytes = useByteCountFormatter();
  const local = useLocalTransfers(null);
  const { transfers } = useRemoteBackground();
  const { fileTransfers, loadFileTransfers, operator } = dashboard;
  const history = route.tab === "history" && readJobDetails;
  const retained = useEvidenceSearch<FileTransferSessionRecord>(
    "/api/v1/file-transfers/search",
    "Search retained multipart transfers by file, remote path, server, session, SHA-256 or job. Try direction = download && time >= now-7d.",
    null,
    { enabled: history, source: fileTransfers },
  );
  const loadError = history
    ? retained.remote.queryError
      ? null
      : retained.remote.error
    : dashboard.jobSourcesError(SOURCE);
  const permissions = useMemo(() => remotePermissionsOf(operator), [operator]);
  const [now, setNow] = useState(Date.now);
  const [advanced, setAdvanced] = useState<TransferRow | "new" | null>(null);
  const [uploading, setUploading] = useState<UploadStart | null>(null);
  const selectedFile = route.tab?.startsWith("saved:") ? route.tab.slice(6) : null;
  const [showSaved, setShowSaved] = useState(false);
  function closeSaved() {
    if (selectedFile) setTab(null, { replace: true });
    setShowSaved(false);
  }
  const saving = useSaveTransfers();

  const rows = useMemo(() => {
    // History records each server separately. Live actions such as Stop
    // belong to the whole upload and stay on its original tab entry.
    if (history) return transferRows([], retained.rows);
    const shown = new Set(
      (scope.active ? scope.agents : agents).map((server) => server.id),
    );
    return transferRows(local, readJobDetails ? fileTransfers : []).filter(
      (row) =>
        // What this browser is doing is shown whatever the scope is.
        row.local ||
        // A restore copies its backup to the server first. That is a step of
        // the restore, and nobody has the file to start it over.
        ((!scope.active || shown.has(row.clientId)) &&
          !isRestoreCopy(row.path)),
    );
  }, [
    agents,
    fileTransfers,
    local,
    scope.active,
    scope.agents,
    history,
    retained.rows,
    readJobDetails,
  ]);
  const stages = useMemo(() => transferStages(rows, now), [now, rows]);
  const stageOf = (row: TransferRow) => stages.get(row.id) ?? "finished";
  const look = useRowLook(now, stageOf);
  const count = (stage: TransferStage) =>
    rows.filter((row) => stageOf(row) === stage).length;
  const filter: Filter = STAGES.find((stage) => stage === route.tab) ?? "all";
  const visible =
    filter === "all" ? rows : rows.filter((row) => stageOf(row) === filter);

  /* Keeping the list up to date ----------------------------------------------- */

  const refresh = useRef(() => {});
  refresh.current = () => {
    setNow(Date.now());
    if (readJobDetails) void loadFileTransfers();
  };
  // The control plane learns of every step of a transfer; one look at its list
  // after each change of state is enough.
  const states = local.map(({ id, state }) => `${id}:${state}`).join();
  const previousStates = useRef(states);
  useEffect(() => {
    // The dashboard already reads this list on entry. Only actual changes
    // need a follow-up read, including the last local transfer going away.
    if (states === previousStates.current) return;
    previousStates.current = states;
    const timer = window.setTimeout(() => refresh.current(), 400);
    return () => window.clearTimeout(timer);
  }, [states]);
  const othersMove = rows.some(
    (row) => !row.local && stageOf(row) === "moving",
  );
  const watching = othersMove && dashboard.documentVisible;
  useEffect(() => {
    if (!watching) return undefined;
    const timer = window.setInterval(() => refresh.current(), WATCH_OTHERS_MS);
    return () => window.clearInterval(timer);
  }, [watching]);

  /* Starting something ----------------------------------------------------------- */

  const startUpload = () =>
    setUploading({ clientId: null, files: [], folder: null });
  // The command palette opens the form through the address.
  const asked = route.tab === "new";
  const open = useRef(startUpload);
  open.current = startUpload;
  useEffect(() => {
    if (!asked) return;
    open.current();
    setTab(null, { replace: true });
  }, [asked, setTab]);

  const accessOf = (row: TransferRow) =>
    serverAccess(
      byId.get(row.clientId) ?? null,
      name(row.clientId),
      permissions,
    );
  const { menu: basic, problem, clearProblem, quick } = useRowActions({
    accessOf,
    onSave: (row) => void saving.save([row]),
    onUploadAgain: (row) =>
      setUploading({
        clientId: row.clientId,
        files: [],
        folder: parentPath(row.path),
        note: `Choose ${row.name} again. A browser does not keep files after its page was closed.`,
      }),
    saving: saving.saving,
    stageOf,
  });

  const menu: ConsoleDataGridAction<TransferRow>[] = [
    ...basic,
    {
      hidden: ([row]) => !row?.record || stageOf(row) !== "broken" ||
        (!!row.local && !transfers.canRetrySettings(row.sessionId)),
      label: "Resume transfer",
      disabled: ([row]) => !!accessOf(row).blocked,
      description: ([row]) => accessOf(row).blocked ?? "Use your original file and resume token",
      onSelect: ([row]) => setAdvanced(row),
    },
  ];
  const columns: ConsoleDataGridColumn<TransferRow>[] = [
    {
      cell: (row) => {
        const Icon = row.direction === "upload" ? Upload : Download;
        return (
          <span className="remFileName">
            <Icon aria-hidden />
            {row.name}
            <span className="srOnly">, {row.direction}</span>
          </span>
        );
      },
      header: "File",
      id: "name",
      searchValue: (row) => `${row.name} ${row.direction}`,
      size: 260,
      sortValue: (row) => row.name.toLocaleLowerCase(),
      width: "fit",
    },
    {
      cell: (row) => <TransferServers clientIds={row.clientIds} />,
      header: "Server",
      id: "server",
      searchValue: (row) =>
        row.clientIds.map((id) => `${name(id)} ${id}`).join(" "),
      sortValue: (row) => name(row.clientId),
      width: "fit",
    },
    {
      cell: (row) => {
        const { active, detail, label, tone } = look(row);
        const action = quick(row);
        return (
          <span className="remTransferCell">
            <Status pulse={active} tone={tone}>
              {label}
            </Status>
            {detail && <span className="muted num">{detail}</span>}
            {action && (
              <Button
                busy={action.busy}
                disabledReason={action.disabledReason}
                onClick={(event) => {
                  event.stopPropagation();
                  action.onSelect();
                }}
                size="sm"
              >
                {action.label}
              </Button>
            )}
          </span>
        );
      },
      header: "State",
      id: "state",
      // The state and its button side by side; only the progress may be cut.
      minSize: 260,
      mobileState: true,
      searchValue: (row) => look(row).label,
      size: 620,
      sortValue: (row) => STAGE_ORDER[stageOf(row)],
      width: "grow",
    },
    {
      align: "end",
      cell: (row) =>
        row.sizeBytes === null ? (
          <span className="muted">–</span>
        ) : (
          <span className="num">{formatBytes(row.sizeBytes)}</span>
        ),
      header: "Size",
      id: "size",
      sortValue: (row) => row.sizeBytes ?? -1,
      width: "fit",
    },
    {
      cell: (row) => <span className="code">{row.path}</span>,
      header: "Path on the server",
      hideBelow: 860,
      id: "path",
      searchValue: (row) => row.path,
      size: 320,
      sortValue: (row) => row.path,
      width: "grow",
    },
    {
      cell: (row) => <Time value={new Date(row.at).toISOString()} />,
      header: "Time",
      id: "time",
      // What is on its way stays on top while the newest come first.
      sortValue: (row) =>
        stageOf(row) === "moving" ? Number.MAX_SAFE_INTEGER : row.at,
      width: "fit",
    },
  ];

  const saveable = (selected: TransferRow[]) =>
    selected.filter((row) => stageOf(row) === "ready");
  const actions: ConsoleDataGridAction<TransferRow>[] = [
    {
      description: (selected) =>
        saveable(selected).length === 0
          ? "Only finished downloads can be saved"
          : `Saves ${counted(saveable(selected).length, "file")}, one after another`,
      disabled: (selected) =>
        !permissions.operate ||
        saveable(selected).length === 0 ||
        saving.saving.size > 0,
      label: "Save",
      onSelect: (selected) => void saving.save(saveable(selected)),
    },
  ];

  const moving = count("moving");
  const broken = count("broken");
  return (
    <PageFill>
      <PageSummary>
        {history
          ? "Recorded multipart transfers by server"
          : [
              !readJobDetails &&
                dashboard.operator &&
                "Only transfers from this tab",
              moving > 0 && `${moving} on the way`,
              broken > 0 && `${broken} not finished`,
            ]
              .filter(Boolean)
              .join(", ")}
      </PageSummary>
      <PageActions>
        <Button
          disabledReason={!permissions.operate && LOOK_ONLY}
          onClick={() => setAdvanced("new")}
        >
          Advanced transfer
        </Button>
        {readJobDetails &&
          (history || dashboard.fileTransfersTruncated || !!loadError) && (
            <Button onClick={() => setTab(history ? null : "history")}>
              {history ? "Recent transfers" : "Search history"}
            </Button>
          )}
        <Button
          icon={Archive}
          onClick={() => setShowSaved(true)}
          variant="quiet"
        >
          Saved files
        </Button>
        <Button
          disabledReason={permissions.operate ? null : LOOK_ONLY}
          icon={Upload}
          onClick={startUpload}
          variant="primary"
        >
          Upload
        </Button>
      </PageActions>
      {loadError && (
        <ToolNotice
          action={
            <Button
              onClick={() =>
                history ? retained.refresh() : void loadFileTransfers()
              }
              size="sm"
            >
              Retry
            </Button>
          }
          title="Could not load the list"
          tone="bad"
        >
          {loadError}
        </ToolNotice>
      )}
      {problem && (
        <ToolNotice onDismiss={clearProblem} title={problem.title} tone="bad">
          {problem.text}
        </ToolNotice>
      )}
      {saving.problem && (
        <ToolNotice
          action={
            <Button
              onClick={() =>
                void saving.save(
                  saving.problem!.failed.map(({ row }) => row),
                )
              }
              size="sm"
            >
              Try again
            </Button>
          }
          onDismiss={saving.clearProblem}
          title={
            saving.problem.total === 1
              ? `Could not save ${saving.problem.failed[0].row.name}`
              : `${saving.problem.failed.length} of ${saving.problem.total} files could not be saved`
          }
          tone="bad"
        >
          {saving.problem.total === 1 ? (
            saving.problem.failed[0].text
          ) : (
            <ul className="remPaths">
              {saving.problem.failed.map(({ row, text }) => (
                <li key={row.id}>
                  {row.name} from {name(row.clientId)}: {text}
                </li>
              ))}
            </ul>
          )}
        </ToolNotice>
      )}
      <ConsoleDataGrid
        key={history ? "history" : "recent"}
        actions={actions}
        columns={columns}
        defaultSorting={[{ desc: true, id: "time" }]}
        detailSize="md"
        detailTitle={(row) => row.name}
        empty={
          // The notice above says why there are none.
          loadError ? null : history ? (
            <Empty title="No matching transfer records" />
          ) : !readJobDetails ? (
            <Empty title="No transfers in this tab">
              Your account may not read earlier transfers.
            </Empty>
          ) : dashboard.fileTransfersTruncated ? (
            <Empty
              title="No matches in recent transfers"
              actions={
                <Button onClick={() => setTab("history")}>
                  Search all transfer records
                </Button>
              }
            />
          ) : (
            <Empty
              title={
                filter === "all" ? "No uploads or downloads yet" : EMPTY[filter]
              }
            >
              {filter === "all" &&
                "Files you upload or download are listed here, with their progress."}
            </Empty>
          )
        }
        fill
        getRowId={(row) => row.id}
        itemLabel="transfers"
        loading={rows.length === 0 && dashboard.jobSourcesLoading(SOURCE)}
        renderExpandedRow={(row) => (
          <TransferDetails
            actions={menu
              .filter((action) => !action.hidden?.([row]))
              .map((action) => (
                <Button
                  disabledReason={
                    action.disabled?.([row]) ? action.description?.([row]) : null
                  }
                  key={action.label}
                  onClick={() => action.onSelect([row])}
                  variant={action.tone === "danger" ? "quiet-danger" : "default"}
                >
                  {action.label}
                </Button>
              ))}
            look={look(row)}
            row={row}
          />
        )}
        rowActions={menu}
        rows={visible}
        rowsTruncated={!history && dashboard.fileTransfersTruncated}
        remote={history ? retained.remote : undefined}
        searchPlaceholder={
          history ? "File, path, server, SHA-256 or job" : undefined
        }
        storageKey={
          history
            ? "vpsman.remote.transfers.history"
            : "vpsman.remote.transfers"
        }
        title={history ? "Transfer history" : "Transfers"}
        toolbarActions={
          history ? (
            <Button busy={retained.remote.loading} onClick={retained.refresh}>
              Refresh
            </Button>
          ) : (
            <Segmented
              label="Show"
              onChange={(next: Filter) =>
                setTab(next === "all" ? null : next, { replace: true })
              }
              options={[
                {
                  label: dashboard.fileTransfersTruncated ? "Recent" : "All",
                  value: "all",
                },
                {
                  count: moving || undefined,
                  label: "On the way",
                  value: "moving",
                },
                {
                  count: broken || undefined,
                  label: "Not finished",
                  value: "broken",
                },
                {
                  count: count("ready") || undefined,
                  label: "Ready to save",
                  value: "ready",
                },
              ]}
              value={filter}
            />
          )
        }
        truncatedStatus={`The newest ${fileTransfers.length} transfers`}
      />
      <SavedFilesSheet
        selectedId={selectedFile}
        onClose={closeSaved}
        onUpload={(file) => {
          closeSaved();
          setUploading({ clientId: null, files: [file], folder: null });
        }}
        open={showSaved || !!selectedFile}
      />
      {advanced && <AdvancedTransfer row={advanced === "new" ? null : advanced} onClose={() => setAdvanced(null)} />}
      <UploadSheet onClose={() => setUploading(null)} start={uploading} />
    </PageFill>
  );
}

const STAGE_ORDER: Record<TransferStage, number> = {
  broken: 1,
  finished: 3,
  moving: 0,
  ready: 2,
};

const EMPTY: Record<Exclude<Filter, "all">, string> = {
  broken: "Nothing has broken off",
  moving: "Nothing is on its way",
  ready: "No finished downloads are kept",
};
