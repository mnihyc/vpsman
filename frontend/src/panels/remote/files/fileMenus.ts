import { Download, PencilLine, Trash2 } from "lucide-react";
import type { ConsoleDataGridAction } from "../../../components/ConsoleDataGrid";
import type { FileBrowserEntry } from "../../../fileBrowser";
import type { FileClipboard } from "./fileActions";
import type { OpenDialog } from "./FileDialogHost";

type Action = ConsoleDataGridAction<FileBrowserEntry>;
type Entries = FileBrowserEntry[];

/** What can be done with one entry, and with several that are selected. */
export function fileMenus({
  blocked,
  onCopyPath,
  onDelete,
  onDetails,
  onDownload,
  onForm,
  onHold,
  onManyServers,
  onOpen,
}: {
  /** Why nothing can be done on the server now, or null. */
  blocked: string | null;
  onCopyPath: (entry: FileBrowserEntry) => void;
  onDelete: (entries: Entries) => void;
  onDetails: (entry: FileBrowserEntry) => void;
  onDownload: (entries: Entries) => void;
  onForm: (dialog: OpenDialog) => void;
  onHold: (intent: FileClipboard["intent"], entries: Entries) => void;
  onManyServers: (entry: FileBrowserEntry) => void;
  onOpen: (entry: FileBrowserEntry) => void;
}): { several: Action[]; single: Action[] } {
  const needsServer = {
    description: () => blocked ?? "",
    disabled: () => blocked !== null,
  };
  const copy: Action = {
    label: "Copy",
    onSelect: (entries) => onHold("copy", entries),
    separatorBefore: true,
  };
  const cut: Action = {
    label: "Cut",
    onSelect: (entries) => onHold("move", entries),
  };
  const download: Action = {
    ...needsServer,
    label: "Download",
    onSelect: onDownload,
    quick: Download,
  };
  const moveTo: Action = {
    ...needsServer,
    label: "Move to",
    onSelect: (entries) => onForm({ entries, kind: "move" }),
  };
  const copyTo: Action = {
    ...needsServer,
    label: "Copy to",
    onSelect: (entries) => onForm({ entries, kind: "copy" }),
  };
  const permissions: Action = {
    ...needsServer,
    label: "Permissions",
    onSelect: (entries) => onForm({ entries, kind: "permissions" }),
    separatorBefore: true,
  };
  const owner: Action = {
    ...needsServer,
    label: "Owner",
    onSelect: (entries) => onForm({ entries, kind: "owner" }),
  };
  const remove: Action = {
    ...needsServer,
    label: "Delete",
    onSelect: onDelete,
    quick: Trash2,
    separatorBefore: true,
    tone: "danger",
  };
  return {
    several: [
      download,
      moveTo,
      copyTo,
      remove,
      copy,
      cut,
      permissions,
      owner,
    ],
    single: [
      { ...needsServer, label: "Open", onSelect: ([entry]) => onOpen(entry) },
      download,
      {
        ...needsServer,
        label: "Rename",
        onSelect: ([entry]) => onForm({ entry, kind: "rename" }),
        quick: PencilLine,
      },
      copy,
      cut,
      moveTo,
      copyTo,
      permissions,
      owner,
      {
        label: "Copy path",
        onSelect: ([entry]) => onCopyPath(entry),
        separatorBefore: true,
      },
      { label: "Details", onSelect: ([entry]) => onDetails(entry) },
      {
        label: "Compare with other servers",
        onSelect: ([entry]) => onManyServers(entry),
      },
      remove,
    ],
  };
}
