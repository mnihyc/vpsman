import { ChevronDown, FileText, Plus } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRecordById } from "../../../hooks/useRecordById";
import { useConsole } from "../../../console/ConsoleContext";
import { bytesToBase64, sha256Hex } from "../../../fileTransfer";
import { useByteCountFormatter } from "../../../panelDisplay";
import type { FileTransferSourceArtifactRecord } from "../../../typesFileTransfer";
import { Button, Field, Menu, TextInput } from "../../../ui/controls";
import {
  Empty,
  LoadingRows,
  Notice,
  Status,
  Time,
  toast,
  type Tone,
} from "../../../ui/display";
import { Sheet } from "../../../ui/overlays";
import { LOOK_ONLY, remotePermissionsOf } from "../access";
import { describeTransferError } from "./transferErrors";

/** Of the control plane: a saved file is sent to it in one piece. */
const SAVED_FILE_LIMIT_BYTES = 16 * 1024 * 1024;
const SOURCE = ["fileTransferSources"] as const;

/** Files kept on the control plane, for uploads to any server. */
function useSavedFiles() {
  const {
    dashboard,
    permissions: { readJobDetails },
  } = useConsole();
  const { downloadFileTransferSource, loadFileTransferSources } = dashboard;
  useEffect(() => {
    if (readJobDetails) void loadFileTransferSources();
  }, [loadFileTransferSources, readJobDetails]);
  return {
    files: readJobDetails ? dashboard.fileTransferSources : [],
    get: async (saved: FileTransferSourceArtifactRecord) =>
      new File(
        [await downloadFileTransferSource(saved.download_path)],
        saved.name,
      ),
  };
}

/** Adds saved files to an upload. Not shown while there are none. */
export function SavedFilesMenu({
  onChoose,
}: {
  onChoose: (file: File) => void;
}) {
  const { files, get } = useSavedFiles();
  const formatBytes = useByteCountFormatter();
  const [getting, setGetting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const usable = files.filter(({ status }) => status === "active");
  if (usable.length === 0) return null;

  async function choose(saved: FileTransferSourceArtifactRecord) {
    setProblem(null);
    setGetting(true);
    try {
      onChoose(await get(saved));
    } catch (error) {
      setProblem(
        `${saved.name} could not be read. ${describeTransferError(error).text}`,
      );
    } finally {
      setGetting(false);
    }
  }

  return (
    <>
      <Menu
        align="start"
        items={usable.map((saved) => ({
          description: formatBytes(saved.size_bytes),
          key: saved.id,
          label: saved.name,
          onSelect: () => void choose(saved),
        }))}
        label="Saved files"
        trigger={
          <Button busy={getting} iconRight={ChevronDown} variant="quiet">
            Use a saved file
          </Button>
        }
      />
      {problem && <span className="fieldError">{problem}</span>}
    </>
  );
}

const STATES: Record<string, { label: string; tone: Tone }> = {
  deleted: { label: "Deleted", tone: "off" },
  tombstoned: { label: "Removed", tone: "off" },
  creating: { label: "Being saved", tone: "info" },
  delete_failed: { label: "Could not be deleted", tone: "warn" },
  deleting: { label: "Being deleted", tone: "off" },
};

export function SavedFilesSheet({
  selectedId,
  onClose,
  onUpload,
  open,
}: {
  onClose: () => void;
  selectedId?: string | null;
  /** Starts an upload of this file; the server is chosen there. */
  onUpload: (file: File) => void;
  open: boolean;
}) {
  return (
    <Sheet onClose={onClose} open={open} title="Saved files">
      <SavedFiles onUpload={onUpload} selectedId={selectedId} />
    </Sheet>
  );
}

function SavedFiles({
  onUpload,
  selectedId,
}: {
  selectedId?: string | null;
  onUpload: (file: File) => void;
}) {
  const {
    dashboard,
    permissions: { readJobDetails },
  } = useConsole();
  const { files: all, get } = useSavedFiles();
  const listed = all.find((file) => file.id === selectedId);
  const remote = useRecordById<FileTransferSourceArtifactRecord>(
    "/api/v1/file-transfer-sources",
    listed || !readJobDetails ? null : (selectedId ?? null),
  );
  const selected = listed ?? remote.value;
  const files = selectedId ? (selected ? [selected] : []) : all;
  const formatBytes = useByteCountFormatter();
  const [adding, setAdding] = useState<File | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const loading = selectedId
    ? remote.loading
    : files.length === 0 && dashboard.jobSourcesLoading(SOURCE);
  const loadError = selectedId
    ? remote.error
    : dashboard.jobSourcesError(SOURCE);
  const blocked = remotePermissionsOf(dashboard.operator).operate
    ? null
    : LOOK_ONLY;

  async function act(
    saved: FileTransferSourceArtifactRecord,
    action: () => Promise<void>,
  ) {
    setProblem(null);
    setBusy(saved.id);
    try {
      await action();
    } catch (error) {
      setProblem(
        `${saved.name} could not be read. ${describeTransferError(error).text}`,
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="remForm">
      <p className="muted">
        Kept on the control plane, ready to be uploaded to any server.
      </p>
      <input
        aria-label="File to save"
        hidden
        onChange={(event) => {
          setAdding(event.target.files?.[0] ?? null);
          event.target.value = "";
        }}
        ref={picker}
        type="file"
      />
      {adding ? (
        <SaveFileForm
          file={adding}
          key={`${adding.name}:${adding.lastModified}`}
          onClose={() => setAdding(null)}
        />
      ) : (
        <div>
          <Button
            disabledReason={blocked}
            icon={Plus}
            onClick={() => picker.current?.click()}
          >
            Save a file
          </Button>
        </div>
      )}
      {(loadError || problem) && (
        <Notice
          action={
            loadError && (
              <Button
                onClick={
                  selectedId
                    ? remote.retry
                    : () => void dashboard.loadFileTransferSources()
                }
                size="sm"
              >
                Retry
              </Button>
            )
          }
          onDismiss={problem ? () => setProblem(null) : undefined}
          title={loadError ? "Could not load the saved files" : undefined}
          tone="bad"
        >
          {problem ?? loadError}
        </Notice>
      )}
      {!readJobDetails ? (
        <Empty compact title="Reading saved files requires jobs:read" />
      ) : loading ? (
        <LoadingRows label="Loading saved files" rows={3} />
      ) : files.length === 0 ? (
        !loadError && <Empty compact title="No saved files" />
      ) : (
        <ul className="remTransfers">
          {files.map((saved) => (
            <li aria-label={saved.name} key={saved.id}>
              <FileText aria-hidden />
              <div>
                <strong>{saved.name}</strong>
                <span className="muted">
                  {formatBytes(saved.size_bytes)}, saved{" "}
                  <Time value={saved.created_at} />
                </span>
                {STATES[saved.status] && (
                  <Status tone={STATES[saved.status].tone}>
                    {STATES[saved.status].label}
                  </Status>
                )}
              </div>
              {saved.status === "active" && (
                <div className="btnRow">
                  <Button
                    busy={busy === saved.id}
                    disabledReason={blocked}
                    onClick={() =>
                      void act(saved, async () => onUpload(await get(saved)))
                    }
                    size="sm"
                  >
                    Upload to a server
                  </Button>
                  <Button
                    onClick={() =>
                      void act(saved, () =>
                        dashboard.saveFileTransferHandoff(saved.download_path, {
                          expectedSha256Hex: saved.sha256_hex,
                          expectedSizeBytes: saved.size_bytes,
                          fileName: saved.name,
                          mode: "browser-download",
                        }),
                      )
                    }
                    size="sm"
                    variant="quiet"
                  >
                    Download
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SaveFileForm({ file, onClose }: { file: File; onClose: () => void }) {
  const { dashboard } = useConsole();
  const formatBytes = useByteCountFormatter();
  const [name, setName] = useState(file.name);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const tooLarge = file.size > SAVED_FILE_LIMIT_BYTES;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || tooLarge) return;
    setSaving(true);
    setProblem(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await dashboard.uploadFileTransferSource({
        confirmed: true,
        name: name.trim() || file.name,
        sha256_hex: await sha256Hex(bytes),
        size_bytes: bytes.length,
        source_base64: bytesToBase64(bytes),
      });
      toast({ title: `Saved ${name.trim() || file.name}`, tone: "ok" });
      onClose();
    } catch (error) {
      setProblem(describeTransferError(error).text);
      setSaving(false);
    }
  }

  return (
    <form className="remForm" onSubmit={(event) => void save(event)}>
      <Field
        error={
          tooLarge
            ? `Files larger than ${formatBytes(SAVED_FILE_LIMIT_BYTES)} cannot be saved here.`
            : problem
        }
        hint={`${file.name}, ${formatBytes(file.size)}`}
        label="Name"
      >
        <TextInput
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
          value={name}
        />
      </Field>
      <div className="btnRow">
        <Button
          busy={saving}
          disabledReason={tooLarge ? "This file is too large" : null}
          type="submit"
          variant="primary"
        >
          Save file
        </Button>
        <Button disabled={saving} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
