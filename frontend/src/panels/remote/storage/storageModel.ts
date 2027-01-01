import type {
  HostBlockDeviceRecord,
  HostMountRecord,
  HostStorageInventoryRecord,
} from "../../../types";
import { usageTone } from "../../../ui/display";
import type { HostCommand } from "../HostCommands";
import { asSentence, counted } from "../text";

export const STORAGE_LIMIT = 2048;

export type StorageView = "disks" | "filesystems" | "mounts";

/** A mounted filesystem with its space, as `lsblk` reports it. */
export type FilesystemRow = {
  /** Null when this server's `lsblk` does not report it. */
  availableBytes: number | null;
  device: HostBlockDeviceRecord;
  mountPoint: string;
  otherMountPoints: string[];
  /** Nothing can be written although people would expect it. */
  readOnly: boolean;
  usedPercent: number | null;
};

/** What stands out about the disks of a server, in one line. */
export function storageSummary(
  inventory: HostStorageInventoryRecord,
  formatBytes: (bytes: number) => string,
): string {
  const { bytes, disks } = diskCapacity(inventory.devices);
  const filesystems = filesystemRows(inventory);
  const full = filesystems.filter(
    ({ usedPercent }) => usageTone(usedPercent) !== undefined,
  );
  const readOnly = filesystems.filter((row) => row.readOnly).length;
  return [
    disks > 0 && `${counted(disks, "disk")}, ${formatBytes(bytes)}`,
    full.length > 0 &&
      `${full[0].mountPoint} is ${full[0].usedPercent}% full${full.length > 1 ? `, and ${full.length - 1} more nearly` : ""}`,
    readOnly > 0 && `${readOnly} read-only`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** Fullest first; filesystems without a figure come last, by mount point. */
export function filesystemRows(
  inventory: HostStorageInventoryRecord | null,
): FilesystemRow[] {
  return (inventory?.devices ?? [])
    .filter((device) => device.mount_points.some(isMountPoint))
    .map((device) => {
      const [mountPoint, ...otherMountPoints] = [
        ...device.mount_points.filter(isMountPoint),
      ].sort((left, right) => left.length - right.length);
      return {
        availableBytes: device.filesystem_available_bytes,
        device,
        mountPoint,
        otherMountPoints,
        readOnly:
          !isReadOnlyFormat(device.filesystem_type) &&
          (device.read_only ||
            (inventory?.mounts ?? []).some(
              (mount) =>
                mount.target === mountPoint &&
                sameDevice(device, mount) &&
                mount.read_only,
            )),
        usedPercent: device.filesystem_used_percent,
      };
    })
    .sort(
      (left, right) =>
        (right.usedPercent ?? -1) - (left.usedPercent ?? -1) ||
        left.mountPoint.localeCompare(right.mountPoint),
    );
}

/** `lsblk` lists swap with the pseudo mount point "[SWAP]". */
function isMountPoint(value: string): boolean {
  return value.startsWith("/");
}

export type DiskRow = {
  depth: number;
  device: HostBlockDeviceRecord;
};

/** Disks with their partitions and volumes below them. */
export function diskTree(devices: readonly HostBlockDeviceRecord[]): DiskRow[] {
  const known = new Set(devices.map((device) => device.path));
  const children = new Map<string | null, HostBlockDeviceRecord[]>();
  for (const device of devices) {
    const parent =
      device.parent_path && known.has(device.parent_path)
        ? device.parent_path
        : null;
    children.set(parent, [...(children.get(parent) ?? []), device]);
  }
  const rows: DiskRow[] = [];
  const seen = new Set<string>();
  const visit = (parent: string | null, depth: number) => {
    const list = [...(children.get(parent) ?? [])].sort(
      (left, right) =>
        (depth === 0 ? Number(isMinor(left)) - Number(isMinor(right)) : 0) ||
        left.path.localeCompare(right.path, undefined, { numeric: true }),
    );
    for (const device of list) {
      // A volume over two disks is listed once, below the first of them.
      if (seen.has(device.path)) continue;
      seen.add(device.path);
      rows.push({ depth, device });
      visit(device.path, depth + 1);
    }
  };
  visit(null, 0);
  return rows;
}

/** Loop devices, optical drives and memory disks belong below real disks. */
function isMinor(device: HostBlockDeviceRecord): boolean {
  return device.device_type === "loop" || device.device_type === "rom";
}

export function deviceTypeText(type: string): string {
  switch (type) {
    case "disk":
      return "Disk";
    case "part":
      return "Partition";
    case "lvm":
      return "Logical volume";
    case "crypt":
      return "Encrypted volume";
    case "loop":
      return "Loop device";
    case "rom":
      return "Optical drive";
    default:
      return /^raid/i.test(type)
        ? type.toUpperCase()
        : type
          ? type[0].toUpperCase() + type.slice(1).replace(/_/g, " ")
          : "Unknown";
  }
}

/** What a disk or partition is used for: "ext4 at /", "swap", "Not used". */
export function deviceUse(device: HostBlockDeviceRecord): string {
  const mounts = device.mount_points.filter(isMountPoint);
  if (mounts.length > 0) {
    return `${device.filesystem_type ?? "Mounted"} at ${mounts.join(", ")}`;
  }
  if (
    device.filesystem_type === "swap" ||
    device.mount_points.includes("[SWAP]")
  ) {
    return "Swap";
  }
  return device.filesystem_type ? `${device.filesystem_type}, not mounted` : "";
}

/** Total of the physical disks. */
export function diskCapacity(devices: readonly HostBlockDeviceRecord[]): {
  bytes: number;
  disks: number;
} {
  const disks = devices.filter(
    (device) => device.device_type === "disk" && !device.parent_path,
  );
  return {
    bytes: disks.reduce((total, disk) => total + disk.size_bytes, 0),
    disks: disks.length,
  };
}

/**
 * Read-only is worth a word only where people expect to write. System mounts,
 * packages and optical media are always read-only.
 */
export function isUnexpectedlyReadOnly(mount: HostMountRecord): boolean {
  return (
    mount.read_only && !mount.pseudo && !isReadOnlyFormat(mount.filesystem_type)
  );
}

function isReadOnlyFormat(filesystemType: string | null): boolean {
  return ["erofs", "iso9660", "squashfs", "udf"].includes(filesystemType ?? "");
}

export function storageLimitsText(
  inventory: HostStorageInventoryRecord | null,
): string | null {
  const capability = inventory?.capability;
  if (!capability) return null;
  const because = capability.reason ? ` ${asSentence(capability.reason)}` : "";
  if (capability.status !== "supported") {
    return `The disks of this server could not be listed.${because}`;
  }
  return capability.can_report_filesystem_usage
    ? null
    : "This server does not report how full its filesystems are, its lsblk is too old. Use df in a terminal.";
}

/** The same path or the same kernel number. A name can be an alias, and btrfs
 * mounts report a number of their own that no device has. */
export function sameDevice(
  device: HostBlockDeviceRecord,
  mount: HostMountRecord,
): boolean {
  return (
    device.path === mount.source ||
    (!!device.major_minor && device.major_minor === mount.major_minor)
  );
}

export function storageCommands(
  folder?: string,
  device?: HostBlockDeviceRecord,
): HostCommand[] {
  const choices: HostCommand[] = [];
  if (folder?.startsWith("/")) {
    choices.push(
      {
        label: "Space by subfolder",
        argv: ["du", "-x", "-h", "-d", "1", "--", folder],
        hint: "Scans the selected filesystem. Large folders can take time.",
      },
      { label: "Filesystem space", argv: ["df", "-h", "--", folder] },
      { label: "Free inodes", argv: ["df", "-i", "--", folder] },
      { label: "Mount options", argv: ["findmnt", "--target", folder] },
    );
  }
  if (device?.path.startsWith("/"))
    choices.push({
      label: "Device tree and filesystems",
      argv: ["lsblk", "-f", "--", device.path],
    });
  return choices;
}
