import { ServerLink } from "../../../console/navigation";
import { useByteCountFormatter } from "../../../panelDisplay";
import type {
  HostBlockDeviceRecord,
  HostMountRecord,
} from "../../../types";
import { Facts, Status, type Fact } from "../../../ui/display";
import { Disclosure } from "../../../ui/page";
import { ToolLink } from "../ToolLink";
import {
  deviceTypeText,
  deviceUse,
  isUnexpectedlyReadOnly,
  type FilesystemRow,
} from "./storageModel";

export function FilesystemDetails({
  clientId,
  row,
}: {
  clientId: string;
  row: FilesystemRow;
}) {
  const formatBytes = useByteCountFormatter();
  const { device } = row;
  return (
    <div className="remDetails">
      <OpenFilesHere clientId={clientId} path={row.mountPoint} />
      <Facts
        items={[
          { label: "Server", value: <ServerLink id={clientId} /> },
          {
            label: "Used",
            value:
              row.usedPercent === null
                ? "Not reported"
                : `${row.usedPercent}% of ${formatBytes(device.size_bytes)}`,
          },
          row.availableBytes !== null && {
            label: "Free",
            value: formatBytes(row.availableBytes),
          },
          row.readOnly && {
            label: "Writing",
            value: <Status tone="warn">Read-only</Status>,
          },
          row.otherMountPoints.length > 0 && {
            label: "Also mounted at",
            value: <PathList paths={row.otherMountPoints} />,
          },
          { label: "Type", value: device.filesystem_type ?? "Not reported" },
          { label: "Device", value: <code>{device.path}</code> },
          Boolean(device.label) && { label: "Label", value: device.label },
        ]}
      />
      <DeviceTechnicalDetails device={device} />
    </div>
  );
}

export function DeviceDetails({
  clientId,
  device,
}: {
  clientId: string;
  device: HostBlockDeviceRecord;
}) {
  const formatBytes = useByteCountFormatter();
  const folder = device.mount_points.find((path) => path.startsWith("/"));
  return (
    <div className="remDetails">
      {folder && <OpenFilesHere clientId={clientId} path={folder} />}
      <Facts
        items={[
          { label: "Server", value: <ServerLink id={clientId} /> },
          { label: "Type", value: deviceTypeText(device.device_type) },
          { label: "Size", value: formatBytes(device.size_bytes) },
          { label: "Used for", value: deviceUse(device) || "Nothing" },
          device.filesystem_used_percent !== null && {
            label: "Full",
            value: `${device.filesystem_used_percent}%`,
          },
          Boolean(device.parent_path) && {
            label: "Part of",
            value: <code>{device.parent_path}</code>,
          },
          Boolean(device.label) && { label: "Label", value: device.label },
          Boolean(device.model) && { label: "Model", value: device.model },
          { label: "Writing", value: device.read_only ? "Read-only" : "Yes" },
        ]}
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
  mount,
}: {
  clientId: string;
  mount: HostMountRecord;
}) {
  return (
    <div className="remDetails">
      <OpenFilesHere clientId={clientId} path={mount.target} />
      <Facts
        items={[
          { label: "Server", value: <ServerLink id={clientId} /> },
          { label: "Source", value: <code>{mount.source}</code> },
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
            { label: "Mounted below", value: mount.parent_id },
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

function PathList({ paths }: { paths: readonly string[] }) {
  return (
    <ul className="remPaths">
      {paths.map((path) => (
        <li key={path}>
          <code>{path}</code>
        </li>
      ))}
    </ul>
  );
}
