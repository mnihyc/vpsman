import type { ReactNode } from "react";
import type { FileBrowserEntry } from "../../../fileBrowser";
import { useByteCountFormatter } from "../../../panelDisplay";
import { CopyValue, Facts, Notice } from "../../../ui/display";
import { Sheet } from "../../../ui/overlays";
import { formatTime } from "../../../utils";
import { formatMode, modeText } from "./fileActions";
import { modifiedAt, ownerText } from "./FileList";

/** Everything known about one entry, for those that cannot be opened. */
export function FileDetails({
  actions,
  entry,
  onClose,
  reason,
}: {
  actions: ReactNode;
  /** Null while closed. */
  entry: FileBrowserEntry | null;
  onClose: () => void;
  /** Why it is not shown in the editor. */
  reason: string | null;
}) {
  const formatBytes = useByteCountFormatter();
  const changed = entry && modifiedAt(entry);
  return (
    <Sheet onClose={onClose} open={entry !== null} title={entry?.name ?? ""}>
      {entry && (
        <div className="remDetails">
          {reason && <Notice>{reason}</Notice>}
          <div className="btnRow">{actions}</div>
          <Facts
            items={[
              {
                label: "Path",
                value: <CopyValue label="path" value={entry.path} />,
              },
              { label: "Type", value: typeText(entry) },
              Boolean(entry.symlink_target) && {
                label: "Points to",
                value: <code>{entry.symlink_target}</code>,
              },
              entry.is_file && {
                label: "Size",
                value:
                  entry.size_bytes < 1024
                    ? formatBytes(entry.size_bytes)
                    : `${formatBytes(entry.size_bytes)} (${entry.size_bytes.toLocaleString("en-US")} bytes)`,
              },
              changed !== null && {
                label: "Changed",
                value: formatTime(changed),
              },
              { label: "Owner", value: ownerText(entry) },
              {
                label: "Permissions",
                value: (
                  <code>
                    {modeText(entry.mode)} ({formatMode(entry.mode)})
                  </code>
                ),
              },
            ]}
          />
        </div>
      )}
    </Sheet>
  );
}

function typeText(entry: FileBrowserEntry): string {
  if (entry.is_dir) return "Folder";
  if (entry.is_symlink) return "Link";
  return entry.is_file ? "File" : "Device, socket or pipe";
}
