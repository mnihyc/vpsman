import { useMemo, useRef, useState, type ReactNode } from "react";
import type { SortingState } from "@tanstack/react-table";
import {
  ConsoleDataGrid,
  type ConsoleDataGridColumn,
} from "../../../components/ConsoleDataGrid";
import { useConsole } from "../../../console/ConsoleContext";
import { useTableMemory } from "../../../listMemory";
import { useByteCountFormatter } from "../../../panelDisplay";
import type {
  HostMountRecord,
  HostStorageInventoryRecord,
} from "../../../types";
import { Segmented, Switch } from "../../../ui/controls";
import { Empty, Status } from "../../../ui/display";
import { InventoryDownload } from "../HostCommands";
import { useServerAccess } from "../access";
import { useToolView } from "../pageParam";
import { counted } from "../text";
import {
  Freshness,
  SnapshotEmpty,
  SnapshotNotices,
  ToolSummary,
} from "../ToolNotices";
import { useSnapshot } from "../useSnapshot";
import { WaitingNote } from "../WaitingNote";
import {
  DeviceDetails,
  FilesystemDetails,
  MountDetails,
  UsedMeter,
} from "./StorageDetails";
import {
  deviceTypeText,
  deviceUse,
  diskCapacity,
  diskTree,
  filesystemRows,
  isUnexpectedlyReadOnly,
  STORAGE_LIMIT,
  storageLimitsText,
  storageSummary,
  type DiskRow,
  type FilesystemRow,
  type StorageView,
} from "./storageModel";

type ViewProps = {
  clientId: string;
  data: HostStorageInventoryRecord | null;
  empty: ReactNode;
  loading: boolean;
  /** The three lists are about the same things, so they share the search. */
  search: Pick<ReturnType<typeof useTableMemory>, "onSearchChange" | "search">;
  serverName: string;
  toolbar: ReactNode;
};

/** Free space of one server, the disks below it, and every mount. */
export function ServerStorage({ clientId }: { clientId: string }) {
  const { dashboard } = useConsole();
  const access = useServerAccess(clientId);
  const formatBytes = useByteCountFormatter();
  const { onSearchChange, search } = useTableMemory("storage");
  const [param, setParam] = useToolView("storage");
  const view: StorageView =
    param === "disks" || param === "mounts" ? param : "filesystems";
  // What was asked for last; a retry asks for the same.
  const wantsSystemMounts = useRef<boolean | null>(null);
  const [systemMounts, setSystemMounts] = useState<boolean | null>(null);
  const snapshot = useSnapshot({
    access,
    clientId,
    load: (id) => dashboard.loadHostStorageInventory(id, STORAGE_LIMIT),
    maxAgeSecs: 600,
    maxTimeoutSecs: 60,
    operation: (current) => ({
      type: "storage_inventory",
      include_pseudo_mounts:
        wantsSystemMounts.current ?? current?.include_pseudo_mounts ?? false,
      limit: STORAGE_LIMIT,
    }),
  });
  const { data } = snapshot;
  const changeSystemMounts = (next: boolean) => {
    wantsSystemMounts.current = next;
    setSystemMounts(next);
    // Keep the requested value available to Retry. After a response, the
    // switch describes the inventory that actually arrived.
    void snapshot.refresh().finally(() => setSystemMounts(null));
  };

  const View = VIEWS[view];
  const known = Boolean(data?.observed_at);
  return (
    <div className="fill">
      {data && known && (
        <ToolSummary>{storageSummary(data, formatBytes)}</ToolSummary>
      )}
      <WaitingNote clientId={clientId} />
      <SnapshotNotices
        access={access}
        observedAt={data?.observed_at}
        snapshot={snapshot}
      >
        {storageLimitsText(data)}
      </SnapshotNotices>
      <View
        clientId={clientId}
        data={data}
        empty={
          data?.observed_at ? (
            <Empty title="This server reported nothing here" />
          ) : (
            <SnapshotEmpty
              access={access}
              label="Read the disks"
              snapshot={snapshot}
            />
          )
        }
        loading={
          snapshot.loading || (snapshot.refreshing && !data?.observed_at)
        }
        search={{ onSearchChange, search }}
        serverName={access.name}
        toolbar={
          <>
            <Segmented
              label="Show"
              onChange={(next) =>
                setParam(next === "filesystems" ? null : next)
              }
              options={[
                {
                  count: known ? filesystemRows(data).length : undefined,
                  label: "Filesystems",
                  value: "filesystems",
                },
                {
                  // Partitions stand below their disk and do not count as one.
                  count: known
                    ? diskCapacity(data?.devices ?? []).disks || undefined
                    : undefined,
                  label: "Disks",
                  value: "disks",
                },
                {
                  count: known ? data?.mounts.length : undefined,
                  label: "Mounts",
                  value: "mounts",
                },
              ]}
              value={view}
            />
            {view === "mounts" && (
              <Switch
                checked={systemMounts ?? data?.include_pseudo_mounts ?? false}
                disabled={access.blocked !== null || snapshot.refreshing}
                label="System mounts"
                onChange={changeSystemMounts}
              />
            )}
            <InventoryDownload inventory={data} />
            <Freshness
              access={access}
              observedAt={data?.observed_at}
              onRefresh={() => void snapshot.refresh()}
              refreshing={snapshot.refreshing}
            />
          </>
        }
      />
    </div>
  );
}

const VIEWS: Record<StorageView, (props: ViewProps) => ReactNode> = {
  disks: Disks,
  filesystems: Filesystems,
  mounts: Mounts,
};

function ReadOnly() {
  return (
    <span className="remBeside">
      <Status tone="warn">Read-only</Status>
    </span>
  );
}

function Filesystems({
  clientId,
  data,
  empty,
  loading,
  search,
  serverName,
  toolbar,
}: ViewProps) {
  const formatBytes = useByteCountFormatter();
  const rows = useMemo(() => filesystemRows(data), [data]);
  const columns = useMemo<ConsoleDataGridColumn<FilesystemRow>[]>(
    () => [
      {
        cell: (row) => (
          <>
            {row.mountPoint}{" "}
            {row.otherMountPoints.length > 0 && (
              <span className="remBeside muted">
                and {row.otherMountPoints.length} more
              </span>
            )}{" "}
            {row.readOnly && <ReadOnly />}
          </>
        ),
        header: "Mounted at",
        id: "mount",
        searchValue: (row) =>
          `${[row.mountPoint, ...row.otherMountPoints].join(" ")} ${row.readOnly ? "read-only" : ""}`,
        size: 80,
        sortValue: (row) => row.mountPoint,
        width: "fit",
      },
      {
        cell: (row) =>
          row.usedPercent === null ? (
            <span className="muted">Not reported</span>
          ) : (
            <UsedMeter path={row.mountPoint} percent={row.usedPercent} />
          ),
        header: "Used",
        id: "used",
        mobileState: true,
        sortValue: (row) => row.usedPercent ?? -1,
        width: "fit",
      },
      {
        cell: (row) =>
          row.availableBytes === null ? (
            <span className="muted">Not reported</span>
          ) : (
            <strong className="num">{formatBytes(row.availableBytes)}</strong>
          ),
        header: "Free",
        id: "free",
        sortValue: (row) => row.availableBytes ?? -1,
        width: "fit",
      },
      {
        align: "end",
        cell: (row) =>
          // Beside "Not reported" it would pass for the space there is.
          row.usedPercent === null && row.availableBytes === null ? (
            <span className="muted">–</span>
          ) : (
            <span className="num">{formatBytes(row.device.size_bytes)}</span>
          ),
        header: "Size",
        headerTitle: "Size of the disk, partition or volume it is on",
        hideBelow: 560,
        id: "size",
        sortValue: (row) => row.device.size_bytes,
        width: "fit",
      },
      {
        cell: (row) => row.device.filesystem_type ?? "–",
        header: "Type",
        id: "type",
        searchValue: (row) => row.device.filesystem_type,
        width: "fit",
      },
      {
        cell: (row) => <span className="code">{row.device.path}</span>,
        header: "Device",
        hideBelow: 720,
        id: "device",
        searchValue: (row) =>
          [
            row.device.path,
            row.device.label,
            row.device.uuid,
            row.device.major_minor,
            row.device.parent_path,
          ].join(" "),
        size: 320,
        sortValue: (row) => row.device.path,
        width: "grow",
      },
    ],
    [formatBytes],
  );
  return (
    <ConsoleDataGrid
      {...search}
      columns={columns}
      defaultPageSize={100}
      defaultSorting={[{ desc: true, id: "used" }]}
      detailSize="md"
      detailTitle={(row) => row.mountPoint}
      empty={empty}
      fill
      getRowId={(row) => row.device.path}
      itemLabel="filesystems"
      loading={loading}
      pageResetKey={clientId}
      renderExpandedRow={(row) => (
        <FilesystemDetails clientId={clientId} inventory={data} row={row} />
      )}
      rows={rows}
      rowsTruncated={data?.devices_truncated ?? false}
      storageKey="vpsman.remote.filesystems"
      title={`Filesystems on ${serverName}`}
      toolbarActions={toolbar}
    />
  );
}

function Disks({
  clientId,
  data,
  empty,
  loading,
  search,
  serverName,
  toolbar,
}: ViewProps) {
  const formatBytes = useByteCountFormatter();
  const [sorting, setSorting] = useState<SortingState>([]);
  // Partitions stand below their disk until the list is sorted differently.
  const asTree = sorting.length === 0;
  const rows = useMemo(() => diskTree(data?.devices ?? []), [data]);
  const columns = useMemo<ConsoleDataGridColumn<DiskRow>[]>(
    () => [
      {
        cell: ({ depth, device }) => (
          <span
            className="remIndent"
            data-depth={asTree ? Math.min(depth, 4) : 0}
          >
            {device.name}
          </span>
        ),
        header: "Disk or partition",
        id: "name",
        searchValue: ({ device }) =>
          [
            device.name,
            device.path,
            device.label,
            device.uuid,
            device.major_minor,
            device.parent_path,
          ].join(" "),
        size: 120,
        sortValue: ({ device }) => device.name,
        width: "fit",
      },
      {
        align: "end",
        cell: ({ device }) => (
          <span className="num">{formatBytes(device.size_bytes)}</span>
        ),
        header: "Size",
        id: "size",
        mobileState: true,
        sortValue: ({ device }) => device.size_bytes,
        width: "fit",
      },
      {
        cell: ({ device }) => deviceTypeText(device.device_type),
        header: "Type",
        id: "type",
        searchValue: ({ device }) => deviceTypeText(device.device_type),
        width: "fit",
      },
      {
        cell: ({ device }) =>
          deviceUse(device) || <span className="muted">–</span>,
        header: "Used for",
        id: "use",
        searchValue: ({ device }) => deviceUse(device),
        size: 240,
        width: "grow",
      },
      {
        cell: ({ device }) =>
          device.filesystem_used_percent === null ? (
            <span className="muted">–</span>
          ) : (
            <UsedMeter
              path={device.path}
              percent={device.filesystem_used_percent}
            />
          ),
        header: "Used",
        hideBelow: 640,
        id: "used",
        sortValue: ({ device }) => device.filesystem_used_percent ?? -1,
        width: "fit",
      },
      {
        cell: ({ device }) =>
          device.read_only ? (
            <Status tone="warn">Read-only</Status>
          ) : (
            <span className="muted">Writable</span>
          ),
        header: "Mode",
        hideBelow: 900,
        id: "mode",
        searchValue: ({ device }) => (device.read_only ? "read-only" : ""),
        sortValue: ({ device }) => Number(device.read_only),
        width: "fit",
      },
      {
        cell: ({ device }) => device.model || <span className="muted">–</span>,
        header: "Model",
        hideBelow: 760,
        id: "model",
        searchValue: ({ device }) =>
          `${device.model ?? ""} ${device.serial ?? ""}`,
        sortValue: ({ device }) => device.model ?? "",
        width: "fit",
      },
    ],
    [asTree, formatBytes],
  );
  return (
    <ConsoleDataGrid
      {...search}
      columns={columns}
      defaultPageSize={100}
      detailSize="md"
      detailTitle={({ device }) => device.path}
      empty={empty}
      fill
      getRowId={({ device }) => device.path}
      itemLabel="devices"
      loading={loading}
      onSortingChange={setSorting}
      pageResetKey={clientId}
      renderExpandedRow={({ device }) => (
        <DeviceDetails clientId={clientId} inventory={data} device={device} />
      )}
      rows={rows}
      rowsTruncated={data?.devices_truncated ?? false}
      sorting={sorting}
      storageKey="vpsman.remote.disks"
      title={`Disks of ${serverName}`}
      toolbarActions={toolbar}
      truncatedStatus={`The first ${counted(rows.length, "device")}`}
    />
  );
}

function Mounts({
  clientId,
  data,
  empty,
  loading,
  search,
  serverName,
  toolbar,
}: ViewProps) {
  const rows = data?.mounts ?? [];
  const columns = useMemo<ConsoleDataGridColumn<HostMountRecord>[]>(
    () => [
      {
        cell: (mount) => (
          <>
            {mount.target} {isUnexpectedlyReadOnly(mount) && <ReadOnly />}
          </>
        ),
        header: "Mounted at",
        id: "target",
        searchValue: (mount) =>
          `${mount.target} ${mount.read_only ? "read-only" : ""}`,
        size: 140,
        sortValue: (mount) => mount.target,
        width: "fit",
      },
      {
        cell: (mount) => <span className="code">{mount.source}</span>,
        header: "Source",
        id: "source",
        searchValue: (mount) =>
          [mount.source, mount.root, mount.major_minor].join(" "),
        size: 140,
        sortValue: (mount) => mount.source,
        width: "grow",
      },
      {
        cell: (mount) => mount.filesystem_type,
        header: "Type",
        id: "type",
        mobileState: true,
        searchValue: (mount) => mount.filesystem_type,
        sortValue: (mount) => mount.filesystem_type,
        width: "fit",
      },
      {
        cell: (mount) => (
          <span className="code muted">{mount.options.join(", ")}</span>
        ),
        header: "Options",
        hideBelow: 640,
        id: "options",
        searchValue: (mount) => mount.options.join(" "),
        size: 260,
        width: "grow",
      },
    ],
    [],
  );
  return (
    <ConsoleDataGrid
      {...search}
      columns={columns}
      defaultPageSize={100}
      defaultSorting={[{ desc: false, id: "target" }]}
      detailSize="md"
      detailTitle={(mount) => mount.target}
      empty={empty}
      fill
      getRowId={(mount) => String(mount.mount_id)}
      itemLabel="mounts"
      loading={loading}
      pageResetKey={clientId}
      renderExpandedRow={(mount) => (
        <MountDetails clientId={clientId} inventory={data} mount={mount} />
      )}
      rows={rows}
      rowsTruncated={data?.mounts_truncated ?? false}
      storageKey="vpsman.remote.mounts"
      title={`Mounts on ${serverName}`}
      toolbarActions={toolbar}
      truncatedStatus={`The first ${counted(rows.length, "mount")}`}
    />
  );
}
