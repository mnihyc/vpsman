import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import { useConsole } from "../../../console/ConsoleContext";
import type { FileBrowserEntry } from "../../../fileBrowser";
import { useHistoryEntryState } from "../../../historyEntryState";
import { useByteCountFormatter } from "../../../panelDisplay";
import { MAX_BROWSER_RESUMABLE_DOWNLOAD_BYTES } from "../../../resumableFileTransfer";
import { Button, Field, Segmented, TextInput } from "../../../ui/controls";
import { Notice } from "../../../ui/display";
import { Sheet } from "../../../ui/overlays";
import { useServerAccess } from "../access";
import { useRemoteBackground } from "../background";
import { chosenServer } from "../chosenServer";
import { readEntry } from "../files/openItem";
import {
  intoFolder,
  normalizePath,
  parentPath,
  pathName,
  pathProblem,
} from "../files/paths";
import { startDownload } from "../files/useDownloads";
import { ServerSwitcher } from "../ServerChooser";
import { readSpeedLimit } from "./transferChoice";
import { describeTransferError } from "./transferErrors";
import {
  dropFiles,
  NEW_UPLOAD,
  SpeedField,
  UploadFields,
  uploadFolder,
  useUpload,
  type UploadDraft,
} from "./UploadFields";

type Direction = "download" | "upload";

export type TransferDraft = UploadDraft & {
  /** Null: the server the other tools are working on. */
  clientId: string | null;
  direction: Direction;
  /** Chosen for an upload. */
  files: readonly File[];
  /** What to download. Null: something in the folder uploads go to. */
  path: string | null;
};

const NEW_TRANSFER: TransferDraft = {
  ...NEW_UPLOAD,
  clientId: null,
  direction: "upload",
  files: [],
  path: null,
};

/**
 * Both directions share the server, the folder and the speed. It waits while
 * other pages are open, and Back shows each step as it was.
 */
export function useTransferDraft() {
  const { drafts } = useRemoteBackground();
  const [draft, setDraft] = useHistoryEntryState<TransferDraft>(
    "transfer",
    (shown) => shown ?? drafts.current.transfer ?? NEW_TRANSFER,
  );
  useEffect(() => {
    drafts.current = { ...drafts.current, transfer: draft };
  }, [draft, drafts]);
  const clientId = draft.clientId ?? chosenServer();
  const folder = uploadFolder(draft, clientId);
  return {
    add: (added: readonly File[]) =>
      setDraft((known) => ({ ...known, files: [...known.files, ...added] })),
    change: (change: Partial<TransferDraft>) =>
      setDraft((known) => ({ ...known, ...change })),
    clientId,
    draft,
    path: draft.path ?? intoFolder(folder),
    /** The next files mostly go to the same place. Replacing is asked anew. */
    sent: () =>
      setDraft((known) => ({
        ...known,
        existing: "skip",
        files: [],
        rename: null,
      })),
    turn: (direction: Direction) =>
      setDraft((known) => ({
        ...known,
        direction,
        // What was typed for a download says where an upload would go.
        folder:
          known.folder ??
          (known.path && !pathProblem(known.path)
            ? parentPath(normalizePath(known.path))
            : null),
      })),
  };
}

/** The same transfer for the form with every setting. */
export type TransferStart = Pick<
  TransferDraft,
  "direction" | "existing" | "group" | "mode" | "owner" | "ownershipPolicy"
> & {
  clientId: string | null;
  /** Null: none, or several, of which it can send only one. */
  file: File | null;
  /** On the server. After a trailing slash the name is still missing. */
  path: string;
  rateLimitKbps: number;
};

export function transferStart({
  clientId,
  draft,
  path,
}: ReturnType<typeof useTransferDraft>): TransferStart {
  const file = draft.files.length === 1 ? draft.files[0] : null;
  const name = file ? (draft.rename ?? file.name) : "";
  return {
    clientId,
    direction: draft.direction,
    existing: draft.existing,
    file,
    group: draft.group,
    mode: draft.mode,
    owner: draft.owner,
    ownershipPolicy: draft.ownershipPolicy,
    path:
      draft.direction === "download"
        ? path
        : intoFolder(uploadFolder(draft, clientId)) + name,
    rateLimitKbps: readSpeedLimit(draft.speed).kbps,
  };
}

/** Sends or fetches files, beside the list of all that are on their way. */
export function NewTransferPane({
  pane,
  transfer: { add, change, clientId, draft, path, sent, turn },
}: {
  pane: RefObject<HTMLElement>;
  transfer: ReturnType<typeof useTransferDraft>;
}) {
  const upload = useUpload({
    clientId,
    draft,
    files: draft.files,
    onSent: sent,
  });
  const download = useDownload({ clientId, path, speed: draft.speed });
  const uploads = draft.direction === "upload";
  return (
    <section aria-label="New transfer" className="remPane" ref={pane}>
      <Segmented
        label="Direction"
        onChange={turn}
        options={[
          { label: "Upload", value: "upload" },
          { label: "Download", value: "download" },
        ]}
        value={draft.direction}
      />
      <form
        className="remForm"
        noValidate
        onSubmit={uploads ? upload.submit : download.submit}
        {...(uploads && dropFiles(add))}
      >
        <ServerField
          clientId={clientId}
          onChange={(next) => change({ clientId: next })}
        />
        {uploads ? (
          <UploadFields
            draft={draft}
            files={draft.files}
            onChange={change}
            onFiles={(files) => change({ files })}
            upload={upload}
          />
        ) : (
          <DownloadFields
            download={download}
            onPath={(next) => change({ path: next })}
            onSpeed={(speed) => change({ speed })}
            path={path}
            speed={draft.speed}
          />
        )}
        <div className="remPaneFoot">
          <Button
            busy={!uploads && download.busy}
            disabledReason={uploads ? upload.blocked : download.blocked}
            type="submit"
            variant="primary"
          >
            {uploads ? upload.label : "Download"}
          </Button>
        </div>
      </form>
    </section>
  );
}

/** The same for a download where there is no room beside the list. */
export function DownloadSheet({
  onClose,
  open,
  transfer,
}: {
  onClose: () => void;
  open: boolean;
  transfer: ReturnType<typeof useTransferDraft>;
}) {
  return open && <DownloadForm onClose={onClose} transfer={transfer} />;
}

function DownloadForm({
  onClose,
  transfer: { change, clientId, draft, path },
}: {
  onClose: () => void;
  transfer: ReturnType<typeof useTransferDraft>;
}) {
  const form = useId();
  const download = useDownload({
    clientId,
    onStarted: onClose,
    path,
    speed: draft.speed,
  });
  return (
    <Sheet
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            busy={download.busy}
            disabledReason={download.blocked}
            form={form}
            type="submit"
            variant="primary"
          >
            Download
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={onClose}
      open
      title="Download a file"
    >
      <form className="remForm" id={form} noValidate onSubmit={download.submit}>
        <ServerField
          clientId={clientId}
          onChange={(next) => change({ clientId: next })}
        />
        <DownloadFields
          download={download}
          onPath={(next) => change({ path: next })}
          onSpeed={(speed) => change({ speed })}
          path={path}
          speed={draft.speed}
        />
      </form>
    </Sheet>
  );
}

function ServerField({
  clientId,
  onChange,
}: {
  clientId: string | null;
  onChange: (clientId: string | null) => void;
}) {
  return (
    <div className="field">
      <span className="fieldLabel">Server</span>
      <ServerSwitcher
        allowAll={false}
        clientId={clientId}
        onChoose={onChange}
      />
    </div>
  );
}

function DownloadFields({
  download,
  onPath,
  onSpeed,
  path,
  speed,
}: {
  download: ReturnType<typeof useDownload>;
  onPath: (path: string) => void;
  onSpeed: (speed: string) => void;
  path: string;
  speed: string;
}) {
  const { failure, problems, tried } = download;
  return (
    <>
      <Field
        error={tried ? problems.path : null}
        hint="A folder arrives as one archive."
        label="File on the server"
      >
        <TextInput
          autoComplete="off"
          code
          onChange={(event) => onPath(event.target.value)}
          placeholder="/var/log/syslog"
          value={path}
        />
      </Field>
      <SpeedField
        onChange={onSpeed}
        problem={tried ? problems.speed : null}
        value={speed}
      />
      {failure && (
        <Notice title={failure.title} tone={failure.tone ?? "bad"}>
          {failure.text}
        </Notice>
      )}
    </>
  );
}

/** Looks the path up first, because its size decides how it travels. */
function useDownload({
  clientId,
  onStarted,
  path,
  speed,
}: {
  clientId: string | null;
  onStarted?: () => void;
  path: string;
  speed: string;
}) {
  const { dashboard, privilege } = useConsole();
  const { transfers } = useRemoteBackground();
  const access = useServerAccess(clientId ?? "");
  const formatBytes = useByteCountFormatter();
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{
    /** The file it is about. Another path or server leaves it behind. */
    file: string;
    text: string;
    title: string;
    tone?: "info";
  } | null>(null);
  /** Looked up, but too large to go anywhere but straight to the disk. */
  const large = useRef<{ entry: FileBrowserEntry; file: string } | null>(null);
  const { kbps, problem: speedProblem } = readSpeedLimit(speed);
  const problems = { path: pathProblem(path), speed: speedProblem };
  const file = JSON.stringify([clientId, path]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    if (!clientId || problems.path || problems.speed || busy) return;
    const wanted = normalizePath(path);
    const name = pathName(wanted);
    setFailure(null);
    const material = await privilege.ensure(
      `to download ${name} from ${access.name}`,
    );
    if (!material) return;
    setBusy(true);
    try {
      const jobs = { clientId, dashboard, material };
      const known = large.current?.file === file ? large.current.entry : null;
      const entry = known ?? (await readEntry(jobs, wanted));
      // A browser only asks where to save right after a click.
      if (
        !known &&
        entry.size_bytes > MAX_BROWSER_RESUMABLE_DOWNLOAD_BYTES &&
        navigator.userActivation?.isActive === false
      ) {
        large.current = { entry, file };
        setFailure({
          file,
          text: "Press Download again to choose where to save it.",
          title: `${name} has ${formatBytes(entry.size_bytes)}`,
          tone: "info",
        });
        return;
      }
      large.current = null;
      await startDownload(jobs, transfers, entry, formatBytes, kbps);
      setTried(false);
      onStarted?.();
    } catch (error) {
      setFailure({
        file,
        text: describeTransferError(error).text,
        title: `Could not download ${name}`,
      });
    } finally {
      setBusy(false);
    }
  }

  return {
    blocked: clientId ? access.blocked : "Choose a server first",
    busy,
    failure: failure?.file === file ? failure : null,
    problems,
    submit,
    tried,
  };
}
