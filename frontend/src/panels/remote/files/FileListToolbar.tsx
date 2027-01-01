import { FilePlus, FolderPlus, Upload, X } from "lucide-react";
import { Button, IconButton } from "../../../ui/controls";
import { Status } from "../../../ui/display";
import { counted } from "../text";
import type { FileClipboard } from "./fileActions";
import { pathName } from "./paths";
import type { FolderChanges } from "./useFolderChanges";

/** What can be done in a folder, and what is being done in it. */
export function FileListToolbar({
  blocked,
  clipboard,
  more,
  onForgetClipboard,
  onNew,
  onPaste,
  onUpload,
  opening,
  running,
}: {
  blocked: string | null;
  clipboard: FileClipboard | null;
  /** Null when the whole folder is listed. */
  more: { busy: boolean; onLoad: () => void } | null;
  onForgetClipboard: () => void;
  onNew: (kind: "file" | "folder") => void;
  onPaste: () => void;
  onUpload: () => void;
  /** The path that is being opened. */
  opening: string | null;
  running: FolderChanges["running"];
}) {
  return (
    <>
      <Button
        disabledReason={blocked}
        icon={FilePlus}
        iconOnPhone
        onClick={() => onNew("file")}
      >
        New file
      </Button>
      <Button
        disabledReason={blocked}
        icon={FolderPlus}
        iconOnPhone
        onClick={() => onNew("folder")}
      >
        New folder
      </Button>
      <Button
        disabledReason={blocked}
        icon={Upload}
        iconOnPhone
        onClick={onUpload}
      >
        Upload
      </Button>
      {clipboard && (
        <span className="remPaste">
          <Button disabledReason={blocked} onClick={onPaste}>
            {clipboard.intent === "copy" ? "Paste" : "Move"}{" "}
            {counted(clipboard.items.length, "item")} here
          </Button>
          <IconButton
            icon={X}
            label="Forget what was copied"
            onClick={onForgetClipboard}
            size="sm"
          />
        </span>
      )}
      {more && (
        <Button busy={more.busy} onClick={more.onLoad}>
          Load more
        </Button>
      )}
      {opening && (
        <Status pulse tone="info">
          Opening {pathName(opening)}
        </Status>
      )}
      {running && (
        <Status pulse tone="info">
          {running.doing}
          {running.total > 1 && ` ${running.done + 1} of ${running.total}`}
        </Status>
      )}
    </>
  );
}
