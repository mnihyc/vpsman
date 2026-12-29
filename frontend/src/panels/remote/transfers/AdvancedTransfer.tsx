import { useEffect, useRef, useState } from "react";
import { ServerPicker, TargetSummary } from "../../../components/ServerPicker";
import { useConsole } from "../../../console/ConsoleContext";
import { browserSavesToDisk } from "../../../downloadSink";
import { errorText } from "../../../errorText";
import {
  FILE_TRANSFER_CHUNK_BYTES,
  parseFileMode,
} from "../../../fileTransfer";
import { useServerResolution } from "../../../hooks/useServerResolution";
import { automaticJobTimeout } from "../../../jobMaxTimeout";
import {
  MAX_BROWSER_RESUMABLE_DOWNLOAD_BYTES,
  MAX_BROWSER_RESUMABLE_UPLOAD_BYTES,
  MAX_FILE_TRANSFER_RATE_LIMIT_KBPS,
} from "../../../resumableFileTransfer";
import { planRun } from "../../../runTargets";
import { exactServerExpression } from "../../../serverChoice";
import {
  Button,
  Checkbox,
  Field,
  Segmented,
  TextInput,
} from "../../../ui/controls";
import { Notice } from "../../../ui/display";
import { Sheet } from "../../../ui/overlays";
import { useRemoteBackground } from "../background";
import { normalizePath, pathName } from "../files/paths";
import type { TransferRow } from "./transferRows";
import { PART_TIMEOUT_SECS } from "./transferRun";

/** Only this mounted form and the in-memory task hold the resume token. */
export function AdvancedTransfer({
  row,
  onClose,
}: {
  row: TransferRow | null;
  onClose: () => void;
}) {
  const { privilege } = useConsole();
  const { transfers } = useRemoteBackground();
  const [direction, setDirection] = useState(row?.direction ?? "upload");
  const upload = direction === "upload";
  const [session, setSession] = useState(row?.sessionId ?? "");
  const [token, setToken] = useState("");
  const [selection, setSelection] = useState(
    row ? exactServerExpression([row.clientId]) : "",
  );
  const resolution = useServerResolution(selection);
  const [path, setPath] = useState(row?.path ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [chunk, setChunk] = useState(
    String(row?.record?.chunk_size_bytes ?? FILE_TRANSFER_CHUNK_BYTES),
  );
  const [rate, setRate] = useState(String(row?.record?.rate_limit_kbps ?? 0));
  const [mode, setMode] = useState("0644");
  const [replace, setReplace] = useState(false);
  const [shared, setShared] = useState(false);
  const [filename, setFilename] = useState("");
  const [follow, setFollow] = useState(false);
  const [disk, setDisk] = useState(
    !!row?.sizeBytes && row.sizeBytes > MAX_BROWSER_RESUMABLE_DOWNLOAD_BYTES,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const failureNote = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) failureNote.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  const plan = planRun(resolution.servers, { leaveOutOffline: true });
  const ready = resolution.state === "ready" && plan.now.length > 0;
  const sessionId = session.trim().toLowerCase();
  async function submit() {
    if (busy || !ready) return;
    setError(null);
    setBusy(true);
    try {
      const remote = normalizePath(path);
      if (remote === "/") throw new Error("Choose a file path.");
      if (
        sessionId &&
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(sessionId)
      )
        throw new Error("Enter the transfer session ID as a UUID.");
      if (sessionId && !token.trim())
        throw new Error("Enter the original resume token.");
      if (
        sessionId &&
        transfers.get(sessionId) &&
        !transfers.canRetrySettings(sessionId)
      )
        throw new Error("Use Continue for the transfer already open here.");
      const chunkSizeBytes = Number(chunk);
      const rateLimitKbps = Number(rate);
      if (
        !Number.isSafeInteger(chunkSizeBytes) ||
        chunkSizeBytes < 1 ||
        chunkSizeBytes > FILE_TRANSFER_CHUNK_BYTES
      )
        throw new Error(
          `Use a chunk size from 1 to ${FILE_TRANSFER_CHUNK_BYTES} bytes.`,
        );
      if (
        !Number.isSafeInteger(rateLimitKbps) ||
        rateLimitKbps < 0 ||
        rateLimitKbps > MAX_FILE_TRANSFER_RATE_LIMIT_KBPS
      )
        throw new Error(
          `Use a speed limit from 0 to ${MAX_FILE_TRANSFER_RATE_LIMIT_KBPS} Kbit/s.`,
        );
      if (upload && !file?.size)
        throw new Error("Choose a non-empty source file.");
      if (upload && file && file.size > MAX_BROWSER_RESUMABLE_UPLOAD_BYTES)
        throw new Error("The file is larger than 1 GiB.");
      if (
        upload &&
        file &&
        row?.sizeBytes != null &&
        file.size !== row.sizeBytes
      )
        throw new Error(
          "Choose the original file. Its size must match the transfer.",
        );
      if (!upload && disk && !browserSavesToDisk())
        throw new Error(
          "Open this transfer in a browser that can stream to disk.",
        );
      if (!upload && plan.now.length !== 1)
        throw new Error("Choose one online download source.");
      const permissions = upload ? parseFileMode(mode) : 0;
      const material = await privilege.ensure(
        upload ? "to send this file" : "to download this file",
      );
      if (!material) return;
      const identity = {
        sessionId: sessionId || crypto.randomUUID(),
        resumeToken: token.trim(),
      };
      const [first, ...others] = plan.now;
      const common = {
        clientId: first.id,
        material,
        chunkSizeBytes,
        expectedSha256: row?.record?.sha256_hex,
      };
      if (upload && file) {
        transfers.upload(
          {
            ...common,
            file,
            path: remote,
            sharedOffset: shared,
            plan: { kind: "parts", save: "browser" },
            options: {
              mode: permissions,
              existingPolicy: replace ? "replace" : "skip",
              group: "",
              owner: "",
              ownershipPolicy: "fail",
              rateLimitKbps,
            },
          },
          { identity, alsoTo: others.map((server) => server.id) },
        );
      } else {
        const accepted = await transfers.download(
          {
            ...common,
            item: {
              path: remote,
              is_dir: false,
              is_symlink: follow,
              size_bytes: row?.sizeBytes ?? 0,
            },
            plan: { kind: "parts", save: disk ? "disk" : "browser" },
            fileName: filename.trim() || pathName(remote),
            prefix: file ?? undefined,
            rateLimitKbps,
          },
          identity,
        );
        if (!accepted) return;
      }
      onClose();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet
      open
      size="lg"
      title={row ? "Resume transfer" : "Advanced transfer"}
      onClose={onClose}
      closeDisabled={busy}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            busy={busy}
            disabledReason={
              !ready &&
              (resolution.error ??
                (resolution.state === "checking"
                  ? "Checking selected servers"
                  : "Choose an online server"))
            }
            variant={upload && replace ? "danger" : "primary"}
            onClick={() => void submit()}
          >
            {upload ? (replace ? "Upload and replace" : "Upload") : "Download"}
          </Button>
        </>
      }
    >
      <div className="remForm">
        {!row && (
          <Segmented
            label="Direction"
            value={direction}
            options={[
              { label: "Upload", value: "upload" },
              { label: "Download", value: "download" },
            ]}
            onChange={(next) => {
              setDirection(next);
              setFile(null);
              setSelection("");
              setSession("");
              setToken("");
              setError(null);
            }}
          />
        )}
        {row ? (
          <>
            <Field label="Server ID">
              <TextInput readOnly value={row.clientId} />
            </Field>
            {resolution.error && (
              <Notice
                tone="bad"
                action={<Button onClick={resolution.retry}>Retry</Button>}
              >
                {resolution.error}
              </Notice>
            )}
            {resolution.state === "ready" && !ready && (
              <Notice tone="warn">
                The original server must be online to resume.
              </Notice>
            )}
          </>
        ) : (
          <ServerPicker
            value={selection}
            onChange={setSelection}
            single={!upload}
            resolution={resolution}
            error={resolution.error}
          />
        )}
        <TargetSummary
          servers={resolution.servers}
          leaveOutOffline
          waitSecs={automaticJobTimeout(PART_TIMEOUT_SECS)}
        />
        <Field label="Server file path">
          <TextInput
            readOnly={!!row}
            value={path}
            onChange={(e) => setPath(e.target.value)}
          />
        </Field>
        <Field
          label={upload ? "Original file" : "Partial download"}
          optional={!upload}
          hint={
            upload
              ? "On resume, use the same file, permissions and existing-file policy."
              : "Choose the saved beginning of the file to continue there. With no local copy, download from the start. The final hash is checked."
          }
        >
          <input
            key={direction}
            className="remTransferFile"
            type="file"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </Field>
        {upload ? (
          <>
            <Field label="File mode">
              <TextInput
                value={mode}
                onChange={(e) => setMode(e.target.value)}
              />
            </Field>
            <Checkbox
              label="Replace existing files"
              checked={replace}
              onChange={setReplace}
            />
            {plan.now.length > 1 && (
              <Checkbox
                label="Require the same offset on all servers"
                checked={shared}
                onChange={setShared}
                hint="Otherwise each server continues from its own position."
              />
            )}
          </>
        ) : (
          <>
            <Field label="Save as" optional>
              <TextInput
                placeholder={path.split("/").pop() || "File name"}
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
              />
            </Field>
            <Checkbox
              label="Follow symbolic links"
              checked={follow}
              onChange={setFollow}
            />
            <Checkbox
              label="Stream directly to disk"
              checked={disk}
              disabled={!browserSavesToDisk()}
              onChange={setDisk}
              hint="Required above 128 MiB. Choose a separate destination when resuming."
            />
          </>
        )}
        <Field label="Chunk bytes">
          <TextInput
            inputMode="numeric"
            value={chunk}
            onChange={(e) => setChunk(e.target.value)}
          />
        </Field>
        <Field label="Speed limit in Kbit/s" hint="0 means unlimited">
          <TextInput
            inputMode="numeric"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
          />
        </Field>
        <Field
          label="Transfer session ID"
          optional={!row}
          hint={
            row
              ? undefined
              : "Leave empty for a new transfer. To resume, match the original session and settings."
          }
        >
          <TextInput
            value={session}
            disabled={!!row}
            onChange={(e) => setSession(e.target.value)}
          />
        </Field>
        <Field
          label="Resume token"
          optional={!sessionId}
          hint="To continue after closing this tab, supply your own token and keep it with the session ID. This browser does not save it."
        >
          <TextInput
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
        </Field>
        {error && (
          <div ref={failureNote}>
            <Notice tone="bad">{error}</Notice>
          </div>
        )}
      </div>
    </Sheet>
  );
}
