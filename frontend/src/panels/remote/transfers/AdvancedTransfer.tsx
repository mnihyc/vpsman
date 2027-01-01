import { useCallback, useEffect, useRef, useState } from "react";
import { ServerPicker, TargetSummary } from "../../../components/ServerPicker";
import { useServers } from "../../../console/navigation";
import { useConsole } from "../../../console/ConsoleContext";
import { browserSavesToDisk } from "../../../downloadSink";
import { errorText } from "../../../errorText";
import {
  FILE_TRANSFER_CHUNK_BYTES,
  parseFileMode,
} from "../../../fileTransfer";
import { useDiscard } from "../../../hooks/useDiscard";
import { useServerResolution } from "../../../hooks/useServerResolution";
import { automaticJobTimeout } from "../../../jobMaxTimeout";
import {
  MAX_BROWSER_RESUMABLE_DOWNLOAD_BYTES,
  MAX_BROWSER_RESUMABLE_UPLOAD_BYTES,
  MAX_FILE_TRANSFER_RATE_LIMIT_KBPS,
  uploadSourceHash,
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
import { Disclosure } from "../../../ui/page";
import { Sheet } from "../../../ui/overlays";
import { useRemoteBackground } from "../background";
import type { FileOwnershipPolicy } from "../../../types";
import { FormColumns, FormPart } from "../../automation/FormPart";
import { UploadOwnershipFields } from "./UploadOwnershipFields";
import { formatMode, ownerProblem, ownerSummary } from "../files/fileActions";
import {
  intoFolder,
  normalizePath,
  parentPath,
  pathName,
} from "../files/paths";
import { sendDestination } from "../many/manyFilesForm";
import type { TransferStart } from "./NewTransfer";
import type { TransferRow } from "./transferRows";
import { PART_TIMEOUT_SECS } from "./transferRun";
import { LoadTransfer } from "./TransferRecovery";
import { TRANSFER_ID, type TransferSettings } from "./recoverySettings";

type TransferProps = {
  onClose: () => void;
  /** It is on its way, with the file from the form beside the list. */
  onSent?: () => void;
  row: TransferRow | null;
  /** What was entered in the form beside the list. */
  start?: TransferStart;
};

type Direction = TransferSettings["direction"];
/** What belongs to one direction: a source file is not a partial download. */
type OwnFields = {
  file: File | null;
  selection: string;
  session: string;
  token: string;
};

export function AdvancedTransfer(props: TransferProps) {
  const [settings, setSettings] = useState<TransferSettings | null>(null);
  return (
    <TransferForm
      key={settings?.sessionId ?? "manual"}
      {...props}
      settings={settings}
      setSettings={setSettings}
    />
  );
}

/** Only this mounted form and the in-memory task hold the resume token. */
function TransferForm({
  row,
  onClose,
  onSent,
  settings,
  setSettings,
  start,
}: TransferProps & {
  settings: TransferSettings | null;
  setSettings: (next: TransferSettings | null) => void;
}) {
  const originalIds = row ? [row.clientId] : settings?.clientIds;
  // What is resumed says by itself what it needs.
  const given = originalIds ? undefined : start;
  const [selectedIds, setSelectedIds] = useState(originalIds ?? []);
  const { name } = useServers();
  const originalUpload = settings?.direction === "upload" ? settings : null;
  const originalDownload = settings?.direction === "download" ? settings : null;
  const knownSize = settings?.sizeBytes ?? row?.sizeBytes;
  const { privilege } = useConsole();
  const { transfers } = useRemoteBackground();
  const [direction, setDirection] = useState(
    settings?.direction ?? row?.direction ?? given?.direction ?? "upload",
  );
  const upload = direction === "upload";
  // Each direction keeps what only it can use, so a look at the other one
  // costs nothing.
  const [own, setOwn] = useState<Record<Direction, OwnFields>>(() => {
    const fields: OwnFields = {
      file: null,
      selection: given?.clientId ? exactServerExpression([given.clientId]) : "",
      session: settings?.sessionId ?? row?.sessionId ?? "",
      token: "",
    };
    return {
      download: fields,
      upload: { ...fields, file: given?.file ?? null },
    };
  });
  // A file field can be given its file in no other way than this.
  const source = useCallback((field: HTMLInputElement | null) => {
    if (!field || !given?.file) return;
    const chosen = new DataTransfer();
    chosen.items.add(given.file);
    field.files = chosen.files;
    // Only what it starts with.
  }, []);
  const { file, selection, session, token } = own[direction];
  const change = (part: Partial<OwnFields>) =>
    setOwn((known) => ({
      ...known,
      [direction]: { ...known[direction], ...part },
    }));
  const resolution = useServerResolution(
    originalIds ? exactServerExpression(selectedIds) : selection,
  );
  const [path, setPath] = useState(
    settings?.path ?? row?.path ?? given?.path ?? "",
  );
  const [chunk, setChunk] = useState(
    String(
      settings?.chunkSizeBytes ??
        row?.record?.chunk_size_bytes ??
        FILE_TRANSFER_CHUNK_BYTES,
    ),
  );
  const [rate, setRate] = useState(
    String(
      settings?.rateLimitKbps ??
        row?.record?.rate_limit_kbps ??
        given?.rateLimitKbps ??
        0,
    ),
  );
  const [mode, setMode] = useState(
    originalUpload
      ? formatMode(originalUpload.options.mode)
      : (given?.mode ?? "0644"),
  );
  const [replace, setReplace] = useState(
    (originalUpload?.options.existingPolicy ?? given?.existing) === "replace",
  );
  const owned = originalUpload?.options ?? given;
  const [owner, setOwner] = useState(owned?.owner ?? "");
  const [group, setGroup] = useState(owned?.group ?? "");
  const [ownershipPolicy, setOwnershipPolicy] = useState<FileOwnershipPolicy>(
    owned?.ownershipPolicy ?? "fail",
  );
  const ownershipLabel = ownerSummary(owner, group);
  const invalidOwner = upload ? ownerProblem(owner, group) : null;
  const [shared, setShared] = useState(originalUpload?.sharedOffset ?? false);
  const [filename, setFilename] = useState(originalDownload?.fileName ?? "");
  const [follow, setFollow] = useState(
    originalDownload?.followSymlinks ?? false,
  );
  const [disk, setDisk] = useState(
    !!knownSize && knownSize > MAX_BROWSER_RESUMABLE_DOWNLOAD_BYTES,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const entered = [
    chunk,
    disk,
    filename,
    follow,
    group,
    mode,
    own,
    owner,
    ownershipPolicy,
    path,
    rate,
    replace,
    selectedIds,
    shared,
  ];
  const untouched = useRef(entered);
  const discard = useDiscard({
    dirty:
      !busy && entered.some((value, at) => value !== untouched.current[at]),
    title: "Discard this transfer?",
    unsaved: "This transfer has not been started.",
  });
  const cancel = () => void discard(onClose);
  const failureNote = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) failureNote.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  const destination = upload ? sendDestination({ file, path }) : path.trim();
  const plan = planRun(resolution.servers, { leaveOutOffline: true });
  const exact =
    !originalIds ||
    (selectedIds.length === plan.now.length &&
      selectedIds.every((id) => plan.now.some((server) => server.id === id)));
  const ready = resolution.state === "ready" && plan.now.length > 0 && exact;
  const sessionId = session.trim().toLowerCase();
  function turn(next: Direction) {
    setError(null);
    setDirection(next);
    // One server fits both. Several cannot be the source of a download.
    if (own[next].selection || plan.now.length !== 1) return;
    setOwn((known) => ({
      ...known,
      [next]: { ...known[next], selection },
    }));
  }
  async function submit() {
    if (busy || !ready) return;
    setError(null);
    setBusy(true);
    try {
      const remote = normalizePath(destination);
      if (remote === "/") throw new Error("Choose a file path.");
      if (!upload && destination.endsWith("/"))
        throw new Error("Enter the path of a file, not of a folder.");
      if (sessionId && !TRANSFER_ID.test(sessionId))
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
      // Each part has to arrive within the time limit of its own job.
      const slowest = Math.ceil(
        (chunkSizeBytes * 8) / (1000 * PART_TIMEOUT_SECS),
      );
      if (rateLimitKbps > 0 && rateLimitKbps < slowest)
        throw new Error(
          `At this speed a part takes longer than its limit of ${PART_TIMEOUT_SECS / 60} minutes. Use at least ${slowest} Kbit/s or smaller parts.`,
        );
      if (upload && !file?.size)
        throw new Error("Choose a non-empty source file.");
      if (upload && file && file.size > MAX_BROWSER_RESUMABLE_UPLOAD_BYTES)
        throw new Error("The file is larger than 1 GiB.");
      if (upload && file && knownSize != null && file.size !== knownSize)
        throw new Error(
          "Choose the original file. Its size must match the transfer.",
        );
      if (!upload && disk && !browserSavesToDisk())
        throw new Error(
          "Open this transfer in a browser that can stream to disk.",
        );
      if (!upload && plan.now.length !== 1)
        throw new Error("Choose one online download source.");
      if (invalidOwner) throw new Error(invalidOwner);
      const expectedSha256 = settings?.sha256 ?? row?.record?.sha256_hex;
      if (upload && file && expectedSha256)
        await uploadSourceHash(file, expectedSha256);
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
        expectedSha256,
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
              group,
              owner,
              ownershipPolicy,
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
              size_bytes: knownSize ?? 0,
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
      if (upload && file === given?.file) onSent?.();
      onClose();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }
  const tokenField = (
    <Field
      help={
        sessionId
          ? "Use the token from the original transfer."
          : "Choose a token or let the console generate one. Open the running transfer to save settings and copy the token."
      }
      label="Resume token"
      optional={!sessionId}
    >
      <TextInput
        autoComplete="off"
        disabled={busy}
        onChange={(e) => change({ token: e.target.value })}
        type="password"
        value={token}
      />
    </Field>
  );
  const transportFields = (
    <div className="remPaneFields">
      <Field label="Chunk bytes">
        <TextInput
          inputMode="numeric"
          onChange={(e) => setChunk(e.target.value)}
          readOnly={!!settings}
          value={chunk}
        />
      </Field>
      <Field help="0 means unlimited." label="Speed limit in Kbit/s">
        <TextInput
          inputMode="numeric"
          onChange={(e) => setRate(e.target.value)}
          readOnly={!!settings}
          value={rate}
        />
      </Field>
    </div>
  );
  const sessionField = (
    <Field
      help={
        originalIds
          ? undefined
          : "Leave empty for a new transfer. To resume, match the original session and settings."
      }
      label="Transfer session ID"
      optional={!originalIds}
    >
      <TextInput
        onChange={(e) => change({ session: e.target.value })}
        readOnly={!!originalIds}
        value={session}
      />
    </Field>
  );
  const directions: Direction[] = originalIds
    ? [direction]
    : ["upload", "download"];
  return (
    <Sheet
      closeDisabled={busy}
      footer={
        <>
          <Button disabled={busy} onClick={cancel}>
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
            onClick={() => void submit()}
            variant={upload && replace ? "danger" : "primary"}
          >
            {upload ? (replace ? "Upload and replace" : "Upload") : "Download"}
          </Button>
        </>
      }
      onClose={cancel}
      open
      size="xl"
      title={row || settings ? "Resume transfer" : "Advanced transfer"}
    >
      <div className="remForm">
        {settings ? (
          <Notice
            action={
              <Button disabled={busy} onClick={() => setSettings(null)}>
                Clear settings
              </Button>
            }
            title={`Resume ${settings.direction} of ${settings.fileName}`}
            tone="info"
          >
            {originalUpload && ownershipLabel
              ? `Owner ${ownershipLabel}. ${ownershipPolicy === "fail" ? "Skip the upload if the account is missing." : "Upload even if the account is missing."} `
              : ""}
            Check the destination and enter your saved token.
          </Notice>
        ) : (
          <LoadTransfer disabled={busy} onLoad={setSettings} row={row} />
        )}
        {!originalIds && (
          <Segmented
            label="Direction"
            onChange={turn}
            options={[
              { label: "Upload", value: "upload" },
              { label: "Download", value: "download" },
            ]}
            value={direction}
          />
        )}
        <FormColumns>
          <FormPart title="File">
            {originalIds ? (
              <>
                {originalIds.length === 1 ? (
                  <Field label="Server ID">
                    <TextInput readOnly value={originalIds[0]} />
                  </Field>
                ) : (
                  <div
                    aria-label="Original servers"
                    className="remOriginalServers"
                    role="group"
                  >
                    {originalIds.map((id) => (
                      <Checkbox
                        checked={selectedIds.includes(id)}
                        disabled={busy}
                        hint={name(id) !== id ? id : undefined}
                        key={id}
                        label={name(id)}
                        onChange={(checked) =>
                          setSelectedIds(
                            originalIds.filter((item) =>
                              item === id
                                ? checked
                                : selectedIds.includes(item),
                            ),
                          )
                        }
                      />
                    ))}
                  </div>
                )}
                {resolution.error && (
                  <Notice
                    action={
                      <Button onClick={resolution.retry}>Try again</Button>
                    }
                    tone="bad"
                  >
                    {resolution.error}
                  </Notice>
                )}
                {resolution.state === "ready" && !ready && (
                  <Notice tone="warn">
                    {originalIds.length === 1
                      ? "The original server must be online to resume."
                      : "Uncheck any unavailable servers to continue on the others."}
                  </Notice>
                )}
              </>
            ) : (
              <ServerPicker
                error={resolution.error}
                label={upload ? "Servers" : "Server"}
                onChange={(next) => change({ selection: next })}
                resolution={resolution}
                single={!upload}
                value={selection}
              />
            )}
            <TargetSummary
              leaveOutOffline
              servers={resolution.servers}
              waitSecs={automaticJobTimeout(PART_TIMEOUT_SECS)}
            />
            <Field
              hint={destination !== path.trim() && `It becomes ${destination}.`}
              label="Server file path"
            >
              <TextInput
                onChange={(e) => setPath(e.target.value)}
                readOnly={!!originalIds}
                value={path}
              />
            </Field>
            {originalIds && tokenField}
            {/* Each keeps its own file, which only the browser can show. */}
            {directions.map((way) => (
              <div hidden={way !== direction} key={way}>
                <Field
                  hint={
                    way === "upload"
                      ? settings
                        ? "The file must match the saved size and SHA-256."
                        : "On resume, use the same file, permissions and existing-file policy."
                      : "Choose the saved beginning of the file to continue there. With no local copy, download from the start. The final hash is checked."
                  }
                  label={
                    way === "upload" ? "Original file" : "Partial download"
                  }
                  optional={way === "download"}
                >
                  <input
                    className="remTransferFile"
                    disabled={busy}
                    onChange={(e) => {
                      change({ file: e.target.files?.[0] ?? null });
                      // The path ends with the name of the file it came with.
                      if (
                        way === "upload" &&
                        given?.file &&
                        path === given.path
                      )
                        setPath(intoFolder(parentPath(path)));
                    }}
                    ref={way === "upload" ? source : undefined}
                    type="file"
                  />
                </Field>
              </div>
            ))}
            {!upload && (
              <Field label="Save as" optional>
                <TextInput
                  onChange={(e) => setFilename(e.target.value)}
                  placeholder={path.split("/").pop() || "File name"}
                  value={filename}
                />
              </Field>
            )}
          </FormPart>
          <FormPart title="Options">
            {upload ? (
              <>
                <Field label="File mode">
                  <TextInput
                    onChange={(e) => setMode(e.target.value)}
                    readOnly={!!settings}
                    value={mode}
                  />
                </Field>
                {!settings && (
                  <div className="remPaneFields">
                    <UploadOwnershipFields
                      error={invalidOwner}
                      group={group}
                      owner={owner}
                      ownershipPolicy={ownershipPolicy}
                      setGroup={setGroup}
                      setOwner={setOwner}
                      setOwnershipPolicy={setOwnershipPolicy}
                    />
                  </div>
                )}
                <Checkbox
                  checked={replace}
                  disabled={!!settings}
                  label="Replace existing files"
                  onChange={setReplace}
                />
                {plan.now.length > 1 && (
                  <Checkbox
                    checked={shared}
                    hint="Otherwise each server continues from its own position."
                    label="Require the same offset on all servers"
                    onChange={setShared}
                  />
                )}
              </>
            ) : (
              <>
                <Checkbox
                  checked={follow}
                  disabled={!!settings}
                  label="Follow symbolic links"
                  onChange={setFollow}
                />
                <Checkbox
                  checked={disk}
                  disabled={!browserSavesToDisk()}
                  hint="Required above 128 MiB. Choose a separate destination when resuming."
                  label="Stream directly to disk"
                  onChange={setDisk}
                />
              </>
            )}
            {settings ? (
              // They came from the recovery file and cannot be changed.
              <Disclosure
                label="Transfer settings"
                summary={Number(rate) ? rate + " Kbit/s" : "Unlimited speed"}
              >
                <div className="remForm">
                  {transportFields}
                  {sessionField}
                </div>
              </Disclosure>
            ) : (
              <>
                {transportFields}
                {sessionField}
              </>
            )}
            {!originalIds && tokenField}
          </FormPart>
        </FormColumns>
        {error && (
          <div ref={failureNote}>
            <Notice tone="bad">{error}</Notice>
          </div>
        )}
      </div>
    </Sheet>
  );
}
