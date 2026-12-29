import type { FileBrowserEntry } from "../../../fileBrowser";
import {
  NewItemDialog,
  OwnerDialog,
  PermissionsDialog,
  PlaceItemsDialog,
  RenameItemDialog,
} from "./FileDialogs";
import type { FolderChanges } from "./useFolderChanges";

type Entries = FileBrowserEntry[];

export type OpenDialog =
  | { entries: Entries; kind: "copy" | "move" }
  | { entries: Entries; kind: "owner" }
  | { entries: Entries; kind: "permissions" }
  | { entry: FileBrowserEntry; kind: "rename" }
  | { kind: "file" | "folder" };

/** The one form that is open, if any. Its button does what it says. */
export function FileDialogHost({
  changes,
  dialog,
  folder,
  known,
  names,
  onClose,
  onCreated,
}: {
  changes: FolderChanges;
  dialog: OpenDialog;
  folder: string;
  /** Folders that have been seen, as suggestions. */
  known: string[];
  /** Names that are taken in the open folder. */
  names: ReadonlySet<string>;
  onClose: () => void;
  /** Opens a new file for editing. */
  onCreated: (path: string) => void;
}) {
  switch (dialog.kind) {
    case "file":
    case "folder":
      return (
        <NewItemDialog
          folder={folder}
          kind={dialog.kind}
          onClose={onClose}
          onCreate={(item) => {
            onClose();
            void changes
              .create(dialog.kind, item)
              .then(
                (done) => done && dialog.kind === "file" && onCreated(item.path),
              );
          }}
          taken={names}
        />
      );
    case "rename":
      return (
        <RenameItemDialog
          entry={dialog.entry}
          onClose={onClose}
          onRename={(path) => {
            onClose();
            void changes.rename(dialog.entry, path);
          }}
          taken={names}
        />
      );
    case "copy":
    case "move":
      return (
        <PlaceItemsDialog
          entries={dialog.entries}
          folders={known}
          intent={dialog.kind}
          onClose={onClose}
          onPlace={(places) => {
            onClose();
            void changes.place(dialog.kind, places);
          }}
        />
      );
    case "permissions":
      return (
        <PermissionsDialog
          entries={dialog.entries}
          onChange={(mode, recursive) => {
            onClose();
            void changes.setPermissions(dialog.entries, mode, recursive);
          }}
          onClose={onClose}
        />
      );
    case "owner":
      return (
        <OwnerDialog
          entries={dialog.entries}
          onChange={(owner, group, recursive) => {
            onClose();
            void changes.setOwner(dialog.entries, owner, group, recursive);
          }}
          onClose={onClose}
        />
      );
  }
}
