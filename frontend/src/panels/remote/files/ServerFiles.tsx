import { Upload } from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import { useConfirm } from "../../../console/confirm";
import { useConsole } from "../../../console/ConsoleContext";
import { useNavigation, useUnsavedGuard } from "../../../console/navigation";
import type { FileBrowserEntry } from "../../../fileBrowser";
import { keepInStep, keptInStep } from "../../../historyEntryState";
import { useListMemory } from "../../../listMemory";
import { useByteCountFormatter } from "../../../panelDisplay";
import { exactServerExpression } from "../../../serverChoice";
import { Button, Switch } from "../../../ui/controls";
import { Empty, LoadingRows, toast } from "../../../ui/display";
import { PageFill } from "../../../ui/page";
import { useServerAccess } from "../access";
import { useRemoteBackground } from "../background";
import { requestManyFiles } from "../many/manyFilesRequest";
import { pageUrl, usePageParams } from "../pageParam";
import { useOpenTool } from "../ToolLink";
import { ToolNotice } from "../ToolNotices";
import { WaitingNote } from "../WaitingNote";
import { TransfersButton } from "../transfers/TransfersButton";
import { UploadSheet } from "../transfers/UploadSheet";
import { UploadWatcher } from "../transfers/UploadWatcher";
import type { FileClipboard } from "./fileActions";
import { FileDetails } from "./FileDetails";
import { FileDialogHost, type OpenDialog } from "./FileDialogHost";
import { FileEditor } from "./FileEditor";
import { FileList } from "./FileList";
import { FileListToolbar } from "./FileListToolbar";
import { fileMenus } from "./fileMenus";
import { FileNotices, FolderProblemNotice } from "./FileNotices";
import {
  readFilesMemory,
  rememberFiles,
  withLastFolder,
  type FilesMemory,
} from "./filesMemory";
import { FolderBar } from "./FolderBar";
import { FolderTree } from "./FolderTree";
import {
  hasMoreEntries,
  listingNote,
  listingSummary,
  withEntry,
} from "./listing";
import { parentPath, pathName, pathOr } from "./paths";
import { useDownloads } from "./useDownloads";
import { useFolderChanges } from "./useFolderChanges";
import { useFolders } from "./useFolders";
import { useListFocus } from "./useListFocus";
import { useOpenFile } from "./useOpenFile";

/** Marks the step that opened a file, from the folder it lies in. */
const FILE_OPENED = "files:opened";

/** The files of one server: folders, a text editor, and transfers. */
export function ServerFiles({ clientId }: { clientId: string }) {
  const { privilege } = useConsole();
  const access = useServerAccess(clientId);
  const confirm = useConfirm();
  const { go } = useNavigation();
  const { clipboards, shells } = useRemoteBackground();
  const formatBytes = useByteCountFormatter();
  const openTool = useOpenTool(clientId);
  const [memory, setMemory] = useState(readFilesMemory);
  const [params, setParams] = usePageParams(["path", "file"]);
  const path = pathOr(params.path ?? memory.folders[clientId]);

  const known = useFolders({
    clientId,
    serverName: access.name,
    showHidden: memory.showHidden,
  });
  const { folders, load, open, update } = known;
  const folder = folders.get(path);
  const listing = folder?.listing ?? null;
  const entries = useMemo(() => listing?.entries ?? [], [listing]);
  const names = useMemo(
    () => new Set(entries.map((entry) => entry.name)),
    [entries],
  );
  const opener = useOpenFile({
    clientId,
    onSaved: (entry) =>
      update(parentPath(entry.path), (known) => withEntry(known, entry)),
    serverName: access.name,
  });
  const changes = useFolderChanges({
    clientId,
    folders: known,
    path,
    serverName: access.name,
  });
  const downloads = useDownloads(clientId, access.name);

  const [search, setSearch] = useFolderMemory<string>(
    "files:search",
    clientId,
    path,
    "",
  );
  const [selected, setSelected] = useFolderMemory<string[]>(
    "files:selected",
    clientId,
    path,
    NOTHING,
  );
  const [clipboard, setHeld] = useState(() => clipboards.get(clientId) ?? null);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [details, setDetails] = useState<{
    entry: FileBrowserEntry;
    reason: string | null;
  } | null>(null);
  const [uploading, setUploading] = useState<readonly File[] | null>(null);
  const [dropping, setDropping] = useState(false);
  const unlocked = privilege.material !== null;
  const file = opener.file;
  const editing = file !== null && params.file === file.document.path;
  const listFocus = useListFocus({
    editing: editing ? file.document.path : null,
    entries: listing?.entries ?? null,
    path,
  });

  /* Moving around ------------------------------------------------------------- */

  function remember(change: (memory: FilesMemory) => FilesMemory) {
    setMemory(rememberFiles(change));
  }

  const goTo = (next: string) => setParams({ file: null, path: next });

  /** A step of its own, unless the address named the file already. */
  function showFile(next: string, replace = false) {
    setParams({ file: next }, { replace });
    if (!replace) keepInStep(FILE_OPENED, true);
  }

  /** It waits while another tool or another server is open. */
  function setClipboard(next: FileClipboard | null) {
    if (next) clipboards.set(clientId, next);
    else clipboards.delete(clientId);
    setHeld(next);
  }

  useEffect(() => {
    if (unlocked) void open(path);
  }, [open, path, unlocked]);
  const loaded = listing !== null;
  useEffect(() => {
    if (!loaded) return;
    // The address names the folder from now on, for Back: what is remembered
    // moves on with the next one.
    if (!params.path) setParams({ path }, { replace: true });
    setMemory(rememberFiles((known) => withLastFolder(known, clientId, path)));
  }, [clientId, loaded, path]);
  // Back leaves the editor. What was typed is kept; the rest is let go.
  const { close: closeFile, edited } = opener;
  useEffect(() => {
    if (!params.file && file && !edited) closeFile();
  }, [closeFile, edited, file, params.file]);
  useUnsavedGuard(
    edited,
    `${file ? pathName(file.document.path) : "The file"} has changes that are not saved.`,
  );

  async function openEntry(entry: FileBrowserEntry | string, replace = false) {
    if (typeof entry !== "string" && entry.is_dir) {
      goTo(entry.path);
      return;
    }
    const wanted = typeof entry === "string" ? entry : entry.path;
    if (file?.document.path === wanted) {
      showFile(wanted);
      return;
    }
    if (edited && !(await giveUpChanges())) return;
    const opened = await opener.open(entry);
    if (!opened) return;
    if (opened.kind === "folder") goTo(opened.path);
    else if (opened.kind === "text") showFile(opened.entry.path, replace);
    else {
      setDetails({ entry: opened.entry, reason: opened.reason });
      if (params.file) setParams({ file: null }, { replace: true });
    }
  }

  function giveUpChanges(): Promise<boolean> {
    return confirm({
      cancelLabel: "Keep editing",
      confirmLabel: "Discard changes",
      detail: "What you have typed since the last save is lost.",
      run: () => undefined,
      title: `Discard the changes to ${file ? pathName(file.document.path) : "the file"}?`,
      tone: "danger",
    });
  }

  // A link, a reload or Forward names a file that is not open yet.
  const asked = useRef<string | null>(null);
  const latest = useRef({ openEntry });
  latest.current = { openEntry };
  useEffect(() => {
    if (!params.file) asked.current = null;
    if (!params.file || !unlocked) return;
    if (file?.document.path === params.file) {
      asked.current = null;
    } else if (asked.current !== params.file && !opener.opening) {
      asked.current = params.file;
      void latest.current.openEntry(params.file, true);
    }
  }, [file, opener.opening, params.file, unlocked]);

  /** Back to the folder, as the step back where one led here. */
  function leaveFile() {
    // Until the browser takes that step, the address still names the file.
    asked.current = params.file;
    closeFile();
    if (keptInStep(FILE_OPENED)) window.history.back();
    else setParams({ file: null }, { replace: true });
  }

  /* What can be done with entries ------------------------------------------------ */

  async function remove(items: FileBrowserEntry[]) {
    if (await changes.remove(items)) setSelected([]);
  }

  async function paste() {
    if (!clipboard) return;
    if (clipboard.intent === "move") setClipboard(null);
    await changes.paste(clipboard);
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    setDropping(false);
    if (access.blocked) return;
    const items = [...event.dataTransfer.items];
    const isFolder = (item: DataTransferItem) =>
      Boolean(item.webkitGetAsEntry?.()?.isDirectory);
    const files = items.some(isFolder)
      ? items.flatMap((item) => {
          const dropped = isFolder(item) ? null : item.getAsFile();
          return dropped ? [dropped] : [];
        })
      : [...event.dataTransfer.files];
    if (items.some(isFolder)) {
      toast({
        detail: "Pack a folder into an archive first, and unpack it in a terminal.",
        title: "Folders cannot be uploaded",
        tone: "warn",
      });
    }
    if (files.length > 0) setUploading(files);
  }

  const menus = fileMenus({
    blocked: access.blocked,
    onCopyPath: (entry) => void copyPath(entry.path),
    onDelete: (items) => void remove(items),
    onDetails: (entry) => setDetails({ entry, reason: null }),
    onDownload: (items) => void downloads.download(items),
    onForm: setDialog,
    onHold: hold,
    onManyServers,
    onOpen: (entry) => void openEntry(entry),
  });

  function hold(intent: FileClipboard["intent"], items: FileBrowserEntry[]) {
    setClipboard({ intent, items });
    setSelected([]);
  }

  async function copyPath(value: string) {
    await navigator.clipboard.writeText(value);
    toast({ title: "Path copied" });
  }

  function onManyServers(entry: FileBrowserEntry) {
    requestManyFiles(
      { action: "fetch", path: entry.path },
      exactServerExpression([clientId]),
    );
    go("Remote Operations", "bulk_files");
  }

  function openTerminalHere() {
    shells.requestStart({ clientId, directory: path });
    openTool.open("terminal");
  }

  function handleKey(event: KeyboardEvent<HTMLElement>) {
    const target = event.target as HTMLElement;
    if (event.defaultPrevented || target.closest("input, textarea, [role=menu]")) {
      return;
    }
    const focused = target.closest<HTMLElement>("[data-row-id]")?.dataset.rowId;
    const items = entries.filter((entry) =>
      selected.length > 0
        ? selected.includes(entry.path)
        : entry.path === focused,
    );
    const letter =
      (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey
        ? event.key.toLowerCase()
        : null;
    const copying = letter === "c" && !window.getSelection()?.toString();
    if (event.key === "Backspace" && path !== "/") goTo(parentPath(path));
    else if (letter === "v" && clipboard) void paste();
    else if (letter === "a" && focused) {
      setSelected(entries.map((entry) => entry.path));
    } else if (items.length === 0) return;
    else if (event.key === "Delete") void remove(items);
    else if (event.key === "F2" && items.length === 1) {
      setDialog({ entry: items[0], kind: "rename" });
    } else if (copying) hold("copy", items);
    else if (letter === "x") hold("move", items);
    else return;
    event.preventDefault();
  }

  /* Screen ------------------------------------------------------------------------- */

  if (!access.operate) {
    return (
      <Empty title="Your account may not open files on servers">
        An administrator can allow it under Settings, Team.
      </Empty>
    );
  }

  const editorEntry = file?.entry;
  const folderProblem = folder?.problem && (
    <FolderProblemNotice
      inPlace={!listing}
      onRetry={() => void load(path)}
      onUp={path === "/" ? null : () => goTo(parentPath(path))}
      path={path}
      problem={folder.problem}
    />
  );
  return (
    <PageFill scrollPage>
      <div className="remFiles">
        {!access.reachable && (
          <ToolNotice title={access.blocked} tone="warn">
            Its files can be seen again when it is back.
          </ToolNotice>
        )}
        <FolderBar
          loading={folder?.loading ?? false}
          onCopy={() => void copyPath(path)}
          onOpen={goTo}
          onPin={() =>
            remember((known) => ({
              ...known,
              pinned: known.pinned.includes(path)
                ? known.pinned.filter((pin) => pin !== path)
                : [...known.pinned, path],
            }))
          }
          onRefresh={() => void load(path)}
          path={path}
          pinned={memory.pinned.includes(path)}
          summary={listing && listingSummary(listing, formatBytes)}
        >
          <TransfersButton clientId={clientId} />
          <Button
            disabledReason={access.blocked}
            onClick={openTerminalHere}
            variant="quiet"
          >
            Terminal here
          </Button>
          <Switch
            checked={memory.showHidden}
            label="Hidden files"
            onChange={(showHidden) =>
              remember((known) => ({ ...known, showHidden }))
            }
          />
        </FolderBar>
        <WaitingNote clientId={clientId} />
        <FileNotices
          changes={changes}
          downloadProblem={downloads.problem}
          draft={
            edited && !editing && file
              ? {
                  name: pathName(file.document.path),
                  onOpen: () => showFile(file.document.path),
                }
              : null
          }
          onCloseDownloadProblem={downloads.clearProblem}
          opener={opener}
        />
        {listing && folderProblem}
        {!listing && !folder?.loading && !folder?.problem && !editing ? (
          <Empty
            actions={
              <Button
                disabledReason={access.blocked}
                onClick={() => void open(path)}
                variant="primary"
              >
                {unlocked ? "Open the files" : "Unlock"}
              </Button>
            }
            title={
              unlocked
                ? `Files of ${access.name}`
                : `Unlock to see the files of ${access.name}`
            }
          />
        ) : (
          <div className="remFilesBody">
            <FolderTree
              current={path}
              folders={folders}
              onExpand={(next) => void open(next)}
              onOpen={goTo}
              pinned={memory.pinned}
            />
            {editing && editorEntry ? (
              <FileEditor
                blocked={access.blocked}
                menu={[
                  {
                    label: "Details",
                    onSelect: () =>
                      setDetails({ entry: editorEntry, reason: null }),
                  },
                  {
                    label: "Copy path",
                    onSelect: () => void copyPath(editorEntry.path),
                  },
                  {
                    label: "Compare with other servers",
                    onSelect: () => onManyServers(editorEntry),
                  },
                ]}
                onClose={() => {
                  void (async () => {
                    if (edited && !(await giveUpChanges())) return;
                    leaveFile();
                  })();
                }}
                onDownload={() => void downloads.download([editorEntry])}
                opener={opener}
                serverName={access.name}
              />
            ) : (
              <div
                className="fill remFilesList"
                onDragEnter={(event) => {
                  if (event.dataTransfer.types.includes("Files")) {
                    setDropping(true);
                  }
                }}
                onDragLeave={(event) => {
                  const next = event.relatedTarget as Node | null;
                  if (!next || !event.currentTarget.contains(next)) {
                    setDropping(false);
                  }
                }}
                onDragOver={(event) => event.preventDefault()}
                onDrop={drop}
                onKeyDown={handleKey}
                {...listFocus}
              >
                {dropping && (
                  <div className="remDrop">
                    {access.blocked ?? `Drop to upload into ${path}`}
                  </div>
                )}
                {listing ? (
                  <FileList
                    actions={menus.several}
                    empty={
                      <Empty
                        actions={
                          <Button
                            disabledReason={access.blocked}
                            icon={Upload}
                            onClick={() => setUploading([])}
                          >
                            Upload
                          </Button>
                        }
                        title="This folder is empty"
                      >
                        {!memory.showHidden && "Hidden files are not shown."}
                      </Empty>
                    }
                    entries={entries}
                    hrefOf={(entry) =>
                      pageUrl(
                        entry.is_dir
                          ? { file: null, path: entry.path }
                          : { file: entry.path, path },
                      )
                    }
                    note={listingNote(listing)}
                    onOpen={(entry) => void openEntry(entry)}
                    onSearch={setSearch}
                    onSelect={setSelected}
                    path={path}
                    rowActions={menus.single}
                    search={search}
                    selected={selected}
                    toolbar={
                      <FileListToolbar
                        blocked={access.blocked}
                        clipboard={clipboard}
                        more={
                          hasMoreEntries(listing)
                            ? {
                                busy: folder?.loading ?? false,
                                onLoad: () => void load(path, { more: true }),
                              }
                            : null
                        }
                        onForgetClipboard={() => setClipboard(null)}
                        onNew={(kind) => setDialog({ kind })}
                        onPaste={() => void paste()}
                        onUpload={() => setUploading([])}
                        opening={opener.opening}
                        running={changes.running}
                      />
                    }
                  />
                ) : (
                  folderProblem || (
                    <LoadingRows label={`Reading ${path}`} rows={8} />
                  )
                )}
              </div>
            )}
          </div>
        )}
      </div>
      <UploadWatcher
        clientId={clientId}
        folder={path}
        onArrived={() => void load(path)}
      />
      {dialog && (
        <FileDialogHost
          changes={changes}
          dialog={dialog}
          folder={path}
          known={[...folders.keys()].sort()}
          names={names}
          onClose={() => setDialog(null)}
          onCreated={(created) => void openEntry(created)}
        />
      )}
      <FileDetails
        actions={
          details && (
            <>
              <Button
                disabledReason={access.blocked}
                onClick={() => void downloads.download([details.entry])}
              >
                Download
              </Button>
              <Button
                disabledReason={access.blocked}
                onClick={() => {
                  setDialog({ entries: [details.entry], kind: "permissions" });
                  setDetails(null);
                }}
              >
                Permissions
              </Button>
              <Button
                disabledReason={access.blocked}
                onClick={() => {
                  setDialog({ entries: [details.entry], kind: "owner" });
                  setDetails(null);
                }}
              >
                Owner
              </Button>
            </>
          )
        }
        entry={details?.entry ?? null}
        onClose={() => setDetails(null)}
        reason={details?.reason ?? null}
      />
      <UploadSheet
        onClose={() => setUploading(null)}
        start={
          uploading && { clientId, files: uploading, folder: path, taken: names }
        }
      />
    </PageFill>
  );
}

const NOTHING: string[] = [];

/**
 * What is searched for or ticked in one folder. The next one shows everything
 * in it, and Back or closing a file shows again what was found before.
 */
function useFolderMemory<T extends string | string[]>(
  slot: string,
  clientId: string,
  path: string,
  first: T,
): [T, (next: T) => void] {
  const [kept, keep] = useListMemory<{ folder: string; value: T } | null>(
    slot,
    null,
  );
  const folder = `${clientId}:${path}`;
  return [
    kept?.folder === folder ? kept.value : first,
    (value) => keep(value.length > 0 ? { folder, value } : null),
  ];
}
