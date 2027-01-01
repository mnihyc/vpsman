import { ServerLink } from "../../../console/navigation";
import { useByteCountFormatter } from "../../../panelDisplay";
import type {
  HostBlockDeviceRecord,
  HostMountRecord,
  HostStorageInventoryRecord,
} from "../../../types";
import {
  Facts,
  MeterCell,
  Status,
  usageTone,
  type Fact,
} from "../../../ui/display";
import { Disclosure } from "../../../ui/page";
import { HostCommands } from "../HostCommands";
import { ToolLink } from "../ToolLink";
import {
  deviceTypeText,
  deviceUse,
  isUnexpectedlyReadOnly,
  sameDevice,
  storageCommands,
  type FilesystemRow,
} from "./storageModel";

/** How full it is, in the colors that every other usage has. */
export function UsedMeter({
  path,
  percent,
}: {
  path: string;
  percent: number;
}) {
  return (
    <span className="remUsed">
      <MeterCell
        label={`${path} is ${percent}% full`}
        tone={usageTone(percent)}
        value={percent}
      />
    </span>
  );
}

export function FilesystemDetails({
  clientId,
  inventory,
  row,
}: {
  clientId: string;
  inventory: HostStorageInventoryRecord | null;
  row: FilesystemRow;
}) {
  const formatBytes = useByteCountFormatter();
  const { device } = row;
  return (
    <div className="remDetails">
      <OpenFilesHere clientId={clientId} path={row.mountPoint} />
      <HostCommands
        clientId={clientId}
        label="Storage commands"
        choices={storageCommands(row.mountPoint, device)}
      />
      <Facts
        items={[
          { label: "Server", value: <ServerLink id={clientId} /> },
          {
            label: "Used",
            value:
              row.usedPercent === null ? (
                "Not reported"
              ) : (
                <UsedMeter path={row.mountPoint} percent={row.usedPercent} />
              ),
          },
          row.availableBytes !== null && {
            label: "Free",
            value: formatBytes(row.availableBytes),
          },
          row.readOnly && {
            label: "Writing",
            value: <Status tone="warn">Read-only</Status>,
          },
          { label: "Type", value: device.filesystem_type ?? "Not reported" },
          { label: "Device", value: <code>{device.path}</code> },
          { label: "Device size", value: formatBytes(device.size_bytes) },
          Boolean(device.label) && { label: "Label", value: device.label },
        ]}
      />
      <DeviceContext
        clientId={clientId}
        device={device}
        inventory={inventory}
      />
      <DeviceTechnicalDetails device={device} />
    </div>
  );
}

export function DeviceDetails({
  clientId,
  inventory,
  device,
}: {
  clientId: string;
  inventory: HostStorageInventoryRecord | null;
  device: HostBlockDeviceRecord;
}) {
  const formatBytes = useByteCountFormatter();
  const folder = device.mount_points.find((path) => path.startsWith("/"));
  return (
    <div className="remDetails">
      {folder && <OpenFilesHere clientId={clientId} path={folder} />}
      <HostCommands
        clientId={clientId}
        label="Storage commands"
        choices={storageCommands(folder, device)}
      />
      <Facts
        items={[
          { label: "Server", value: <ServerLink id={clientId} /> },
          { label: "Type", value: deviceTypeText(device.device_type) },
          { label: "Size", value: formatBytes(device.size_bytes) },
          {
            label: "Used for",
            value: deviceUse(device) || "No filesystem reported",
          },
          device.filesystem_used_percent !== null && {
            label: "Used",
            value: (
              <UsedMeter
                path={device.path}
                percent={device.filesystem_used_percent}
              />
            ),
          },
          Boolean(device.parent_path) && {
            label: "Part of",
            value: <code>{device.parent_path}</code>,
          },
          Boolean(device.label) && { label: "Label", value: device.label },
          Boolean(device.model) && { label: "Model", value: device.model },
          {
            label: "Device mode",
            value: device.read_only ? "Read-only" : "Read-write",
          },
        ]}
      />
      <DeviceContext
        clientId={clientId}
        device={device}
        inventory={inventory}
      />
      <DeviceTechnicalDetails device={device} />
    </div>
  );
}

function DeviceTechnicalDetails({ device }: { device: HostBlockDeviceRecord }) {
  const code = (label: string, value: string | null): Fact | false =>
    value ? { label, value: <code>{value}</code> } : false;
  return (
    <Disclosure label="Technical details">
      <Facts
        items={[
          code("Kernel name", device.kernel_name),
          code("UUID", device.uuid),
          code("Filesystem version", device.filesystem_version),
          code("Serial number", device.serial),
          code("Connected through", device.transport),
          code("Device number", device.major_minor),
          { label: "Removable", value: device.removable ? "Yes" : "No" },
        ]}
      />
    </Disclosure>
  );
}

export function MountDetails({
  clientId,
  inventory,
  mount,
}: {
  clientId: string;
  inventory: HostStorageInventoryRecord | null;
  mount: HostMountRecord;
}) {
  const formatBytes = useByteCountFormatter();
  const device = inventory?.devices.find((candidate) =>
    sameDevice(candidate, mount),
  );
  const parent = inventory?.mounts.find(
    (candidate) =>
      candidate.mount_id === mount.parent_id &&
      candidate.mount_id !== mount.mount_id,
  );
  return (
    <div className="remDetails">
      <OpenFilesHere clientId={clientId} path={mount.target} />
      <HostCommands
        clientId={clientId}
        label="Storage commands"
        choices={storageCommands(mount.target, device)}
      />
      <Facts
        items={[
          { label: "Server", value: <ServerLink id={clientId} /> },
          { label: "Source", value: <code>{mount.source}</code> },
          device &&
            device.path !== mount.source && {
              label: "Device",
              value: <code>{device.path}</code>,
            },
          device?.parent_path
            ? { label: "Part of", value: <code>{device.parent_path}</code> }
            : null,
          device?.filesystem_available_bytes != null && {
            label: "Free",
            value: formatBytes(device.filesystem_available_bytes),
          },
          parent && {
            label: "Parent mount",
            value: (
              <ToolLink
                tool="files"
                clientId={clientId}
                params={{ path: parent.target }}
              >
                {parent.target}
              </ToolLink>
            ),
          },
          mount.root !== "/" && {
            label: "Folder in the source",
            value: <code>{mount.root}</code>,
          },
          { label: "Type", value: mount.filesystem_type },
          {
            label: "Writing",
            value: isUnexpectedlyReadOnly(mount) ? (
              <Status tone="warn">Read-only</Status>
            ) : mount.read_only ? (
              "Read-only"
            ) : (
              "Yes"
            ),
          },
          { label: "Options", value: <code>{mount.options.join(", ")}</code> },
        ]}
      />
      <Disclosure label="Technical details">
        <Facts
          items={[
            { label: "Mount ID", value: mount.mount_id },
            { label: "Parent mount ID", value: mount.parent_id },
            { label: "Device number", value: <code>{mount.major_minor}</code> },
            { label: "System mount", value: mount.pseudo ? "Yes" : "No" },
          ]}
        />
      </Disclosure>
    </div>
  );
}

function OpenFilesHere({ clientId, path }: { clientId: string; path: string }) {
  return (
    <div className="btnRow">
      <ToolLink clientId={clientId} params={{ path }} tool="files">
        Open the files here
      </ToolLink>
    </div>
  );
}

function DeviceContext({
  clientId,
  device,
  inventory,
}: {
  clientId: string;
  device: HostBlockDeviceRecord;
  inventory: HostStorageInventoryRecord | null;
}) {
  const children =
    inventory?.devices.filter(
      (candidate) => candidate.parent_path === device.path,
    ) ?? [];
  const mounts =
    inventory?.mounts.filter((mount) => sameDevice(device, mount)) ?? [];
  const other = device.mount_points.filter(
    (path) =>
      path.startsWith("/") && !mounts.some((mount) => mount.target === path),
  );
  if (
    !children.length &&
    !mounts.length &&
    !other.length &&
    !device.parent_path
  )
    return null;
  return (
    <Disclosure daily="storage.related" label="Related devices and mounts">
      <div className="remForm">
        {device.parent_path && (
          <div>
            On <code>{device.parent_path}</code>
          </div>
        )}
        {children.length > 0 && (
          <ul className="remPaths">
            {children.map((child) => (
              <li key={child.path}>
                <code>{child.path}</code> {deviceUse(child)}
                {child.mount_points
                  .filter((point) => point.startsWith("/"))
                  .map((path) => (
                    <ToolLink
                      key={path}
                      size="sm"
                      clientId={clientId}
                      tool="files"
                      params={{ path }}
                    >
                      Open {path}
                    </ToolLink>
                  ))}
              </li>
            ))}
          </ul>
        )}
        {mounts.map((mount) => (
          <div className="btnRow" key={mount.mount_id}>
            <ToolLink
              clientId={clientId}
              tool="files"
              size="sm"
              params={{ path: mount.target }}
            >
              {mount.target}
            </ToolLink>
            <span>{mount.read_only ? "Read-only" : "Read-write"}</span>
            <code>{mount.options.join(", ")}</code>
          </div>
        ))}
        {other.map((path) => (
          <ToolLink
            key={path}
            clientId={clientId}
            tool="files"
            size="sm"
            params={{ path }}
          >
            {path}
          </ToolLink>
        ))}
        {inventory?.mounts_truncated && (
          <p className="muted">
            The server reported only part of its mount list.
          </p>
        )}
      </div>
    </Disclosure>
  );
}
