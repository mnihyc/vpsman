import { Download, Ellipsis, WrapText, X } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { useBrowserFlag } from "../../../hooks/useBrowserFlag";
import { retryTransientModuleLoad } from "../../../lazyImport";
import { useByteCountFormatter } from "../../../panelDisplay";
import {
  Button,
  IconButton,
  Menu,
  type MenuItem,
} from "../../../ui/controls";
import { Badge, LoadingRows, Notice, Time } from "../../../ui/display";
import { Dialog } from "../../../ui/overlays";
import { DiffView } from "./DiffView";
import { modeText } from "./fileActions";
import { modifiedAt, ownerText } from "./FileList";
import { pathName } from "./paths";
import type { useOpenFile } from "./useOpenFile";

/** Loaded with the first file: it is as large as the rest of this tool. */
const TextEditor = lazy(() =>
  retryTransientModuleLoad(() => import("./TextEditor")),
);

/** One text file, its state, and the two questions saving can ask. */
export function FileEditor({
  blocked,
  menu,
  onClose,
  onDownload,
  opener,
  serverName,
}: {
  /** Why nothing can be saved, or null. */
  blocked: string | null;
  menu: MenuItem[];
  onClose: () => void;
  onDownload: () => void;
  opener: ReturnType<typeof useOpenFile>;
  serverName: string;
}) {
  const [wrap, setWrap] = useBrowserFlag("vpsman.editor.wrap", false);
  const [reviewing, setReviewing] = useState(false);
  const formatBytes = useByteCountFormatter();
  const { edited, file, saveError, saving } = opener;
  if (!file) return null;
  const { document, link } = file;
  const name = pathName(document.path);
  const changedAt = modifiedAt(file.entry);
  const review = () => {
    if (edited && blocked === null) setReviewing(true);
  };

  return (
    <div className="remEditor">
      <div className="remEditorBar">
        <h2 title={document.path}>{name}</h2>
        {edited && <Badge tone="info">Edited</Badge>}
        {link && <span className="muted">opened through {link}</span>}
        <span className="muted num">
          {[
            formatBytes(file.entry.size_bytes),
            modeText(file.entry.mode),
            ownerText(file.entry),
          ].join(", ")}
          {changedAt && (
            <>
              , changed <Time value={changedAt} />
            </>
          )}
        </span>
        <span className="remSpace" />
        <IconButton
          icon={WrapText}
          label={wrap ? "Do not wrap long lines" : "Wrap long lines"}
          onClick={() => setWrap(!wrap)}
          pressed={wrap}
        />
        <IconButton icon={Download} label="Download" onClick={onDownload} />
        <Menu
          items={menu}
          label={`More for ${name}`}
          trigger={<IconButton icon={Ellipsis} label={`More for ${name}`} />}
        />
        <Button
          disabledReason={blocked ?? (!edited && "Nothing has changed")}
          onClick={review}
          tooltip="Ctrl+S"
          variant="primary"
        >
          Save
        </Button>
        <IconButton icon={X} label="Close the file" onClick={onClose} />
      </div>
      <Suspense
        fallback={<LoadingRows label="Loading the editor" rows={8} />}
      >
        <TextEditor
          initialText={document.text}
          key={`${document.path}:${file.revision}`}
          label={`Text of ${name}`}
          onChange={opener.edit}
          onSave={review}
          path={document.path}
          readOnly={saving}
          wrap={wrap}
        />
      </Suspense>
      <Dialog
        closeDisabled={saving}
        footer={
          <>
            <Button disabled={saving} onClick={() => setReviewing(false)}>
              Cancel
            </Button>
            <Button
              autoFocus
              busy={saving}
              onClick={() =>
                void opener
                  .save(document)
                  .then((saved) => saved && setReviewing(false))
              }
              variant="primary"
            >
              Save changes
            </Button>
          </>
        }
        onClose={() => setReviewing(false)}
        onOpenAutoFocus={(event) => {
          // Enter saves; the changes are in view.
          event.preventDefault();
          (event.currentTarget as HTMLElement)
            .querySelector<HTMLElement>(".overlayFoot .btn[data-variant=primary]")
            ?.focus();
        }}
        open={reviewing && document.conflict === null}
        size="lg"
        title={`Save changes to ${name}?`}
      >
        <div className="remForm">
          <p className="muted">
            {document.path} on {serverName}
          </p>
          {saveError && (
            <Notice title="It was not saved" tone="bad">
              {saveError}
            </Notice>
          )}
          <DiffView after={document.text} before={document.savedText} />
        </div>
      </Dialog>
      <Dialog
        closeDisabled={saving}
        footer={
          <>
            <Button
              disabled={saving}
              onClick={() => {
                setReviewing(false);
                opener.takeTheirs();
              }}
            >
              Use the server's version
            </Button>
            <Button
              disabled={saving}
              onClick={() => {
                setReviewing(false);
                opener.keepMine();
              }}
            >
              Keep editing mine
            </Button>
            <Button
              busy={saving}
              onClick={() =>
                void opener
                  .replaceWithMine()
                  .then((saved) => saved && setReviewing(false))
              }
              variant="danger"
            >
              Replace with mine
            </Button>
          </>
        }
        keepOnOutsideClick
        onClose={() => {
          setReviewing(false);
          opener.keepMine();
        }}
        open={document.conflict !== null}
        size="lg"
        title={`${name} was changed on the server`}
      >
        {document.conflict && (
          <div className="remForm">
            <p>
              Somebody has changed it since you opened it, so nothing was
              saved. This is what your version would change in it now.
            </p>
            <DiffView after={document.text} before={document.conflict.text} />
          </div>
        )}
      </Dialog>
    </div>
  );
}
