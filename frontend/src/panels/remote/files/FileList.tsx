import {
  File,
  FileSymlink,
  FileText,
  Folder,
  type LucideIcon,
} from "lucide-react";
import { useMemo, type ReactNode } from "react";
import {
  ConsoleDataGrid,
  type ConsoleDataGridAction,
  type ConsoleDataGridColumn,
} from "../../../components/ConsoleDataGrid";
import type { FileBrowserEntry } from "../../../fileBrowser";
import { useByteCountFormatter } from "../../../panelDisplay";
import { Time } from "../../../ui/display";
import { formatTime } from "../../../utils";
import { modeText } from "./fileActions";

/** The entries of the open folder. */
export function FileList({
  actions,
  empty,
  entries,
  hrefOf,
  note,
  onOpen,
  onSearch,
  onSelect,
  path,
  rowActions,
  search,
  selected,
  toolbar,
}: {
  actions: ConsoleDataGridAction<FileBrowserEntry>[];
  empty: ReactNode;
  entries: FileBrowserEntry[];
  hrefOf: (entry: FileBrowserEntry) => string;
  /** "Showing 300 of 2,431", or null while everything is on screen. */
  note: string | null;
  onOpen: (entry: FileBrowserEntry) => void;
  onSearch: (search: string) => void;
  onSelect: (paths: string[]) => void;
  path: string;
  rowActions: ConsoleDataGridAction<FileBrowserEntry>[];
  search: string;
  selected: string[];
  toolbar: ReactNode;
}) {
  const formatBytes = useByteCountFormatter();
  const columns = useMemo<ConsoleDataGridColumn<FileBrowserEntry>[]>(
    () => [
      {
        cell: (entry) => <FileName entry={entry} />,
        header: "Name",
        id: "name",
        rowName: (entry) => entry.name,
        searchValue: (entry) => entry.name,
        size: 200,
        // Folders come first, as in every other file list.
        sortValue: (entry) =>
          `${entry.is_dir ? 0 : 1}${entry.name.toLocaleLowerCase()}`,
        width: "fit",
      },
      {
        align: "end",
        cell: (entry) =>
          entry.is_file ? (
            <span className="num">{formatBytes(entry.size_bytes)}</span>
          ) : (
            <span className="muted">–</span>
          ),
        header: "Size",
        id: "size",
        mobileState: true,
        sortValue: (entry) => (entry.is_file ? entry.size_bytes : -1),
        width: "fit",
      },
      {
        cell: (entry) => <ChangedAt value={modifiedAt(entry)} />,
        header: "Changed",
        hideBelow: 480,
        id: "changed",
        sortValue: (entry) => entry.mtime_unix,
        width: "fit",
      },
      {
        cell: (entry) => (
          <span className="code">{modeText(entry.mode)}</span>
        ),
        header: "Permissions",
        hideBelow: 620,
        id: "mode",
        searchValue: (entry) => modeText(entry.mode),
        sortValue: (entry) => entry.mode,
        width: "fit",
      },
      {
        cell: ownerText,
        header: "Owner",
        headerTitle: "Numbers of the user and the group on the server",
        hideBelow: 700,
        id: "owner",
        searchValue: ownerText,
        sortValue: (entry) => entry.uid,
        width: "fit",
      },
    ],
    [formatBytes],
  );
  return (
    <ConsoleDataGrid
      actions={actions}
      columns={columns}
      defaultPageSize={100}
      empty={empty}
      fill
      getRowId={(entry) => entry.path}
      itemLabel="files"
      onOpenRow={onOpen}
      onSearchChange={onSearch}
      onSelectedIdsChange={onSelect}
      pageResetKey={path}
      rowActions={rowActions}
      rowHref={hrefOf}
      rows={entries}
      rowsTruncated={note !== null}
      search={search}
      searchPlaceholder="Search in this folder"
      selectable
      selectedIds={selected}
      storageKey="vpsman.remote.files.list"
      title={`Files in ${path}`}
      toolbarActions={toolbar}
      truncatedStatus={note}
    />
  );
}

function FileName({ entry }: { entry: FileBrowserEntry }) {
  const Icon = iconOf(entry);
  return (
    <span className="remFileName" data-folder={entry.is_dir || undefined}>
      <Icon aria-hidden />
      {entry.name}
      {entry.symlink_target && (
        <span className="remBeside muted">to {entry.symlink_target}</span>
      )}
      <span className="srOnly">
        {entry.is_dir ? ", folder" : entry.is_symlink ? ", link" : ""}
      </span>
    </span>
  );
}

/** How long ago, and where there is room also when exactly. */
function ChangedAt({ value }: { value: string | null }) {
  return (
    <>
      <Time value={value} />
      {value && (
        <span className="remExactTime num">{formatTime(value)}</span>
      )}
    </>
  );
}

function iconOf(entry: FileBrowserEntry): LucideIcon {
  if (entry.is_dir) return Folder;
  if (entry.is_symlink) return FileSymlink;
  return entry.is_file ? FileText : File;
}

export function modifiedAt(entry: FileBrowserEntry): string | null {
  return entry.mtime_unix > 0
    ? new Date(entry.mtime_unix * 1_000).toISOString()
    : null;
}

/** "root", or the numbers: the agent does not send the names. */
export function ownerText(entry: FileBrowserEntry): string {
  if (entry.uid === 0 && entry.gid === 0) return "root";
  const user = entry.uid === 0 ? "root" : String(entry.uid);
  const group = entry.gid === 0 ? "root" : String(entry.gid);
  return user === group ? user : `${user}:${group}`;
}
