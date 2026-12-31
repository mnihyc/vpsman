import { useEffect, useRef, useState } from "react";
import { ServerPicker, TargetSummary } from "../../../components/ServerPicker";
import { useServers } from "../../../console/navigation";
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
import { UploadOwnershipFields } from "./UploadOwnershipFields";
import { formatMode, ownerProblem, ownerSummary } from "../files/fileActions";
import { normalizePath, pathName } from "../files/paths";
import type { TransferRow } from "./transferRows";
import { PART_TIMEOUT_SECS } from "./transferRun";
import { LoadTransfer } from "./TransferRecovery";
import { TRANSFER_ID, type TransferSettings } from "./recoverySettings";

type TransferProps = { row: TransferRow | null; onClose: () => void };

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
  settings,
  setSettings,
}: TransferProps & {
  settings: TransferSettings | null;
  setSettings: (next: TransferSettings | null) => void;
}) {
  const originalIds = row ? [row.clientId] : settings?.clientIds;
  const [selectedIds, setSelectedIds] = useState(originalIds ?? []);
  const { name } = useServers();
  const originalUpload = settings?.direction === "upload" ? settings : null;
  const originalDownload = settings?.direction === "download" ? settings : null;
  const knownSize = settings?.sizeBytes ?? row?.sizeBytes;
  const { privilege } = useConsole();
  const { transfers } = useRemoteBackground();
  const [direction, setDirection] = useState(
    settings?.direction ?? row?.direction ?? "upload",
  );
  const upload = direction === "upload";
  const [session, setSession] = useState(
    settings?.sessionId ?? row?.sessionId ?? "",
  );
  const [token, setToken] = useState("");
  const [selection, setSelection] = useState("");
  const resolution = useServerResolution(
    originalIds ? exactServerExpression(selectedIds) : selection,
  );
  const [path, setPath] = useState(settings?.path ?? row?.path ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [chunk, setChunk] = useState(
    String(
      settings?.chunkSizeBytes ??
        row?.record?.chunk_size_bytes ??
        FILE_TRANSFER_CHUNK_BYTES,
    ),
  );
  const [rate, setRate] = useState(
    String(settings?.rateLimitKbps ?? row?.record?.rate_limit_kbps ?? 0),
  );
  const [mode, setMode] = useState(
    originalUpload ? formatMode(originalUpload.options.mode) : "0644",
  );
  const [replace, setReplace] = useState(
    originalUpload?.options.existingPolicy === "replace",
  );
  const [owner, setOwner] = useState(originalUpload?.options.owner ?? "");
  const [group, setGroup] = useState(originalUpload?.options.group ?? "");
  const [ownershipPolicy, setOwnershipPolicy] = useState<FileOwnershipPolicy>(
    originalUpload?.options.ownershipPolicy ?? "fail",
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
  const failureNote = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) failureNote.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  const plan = planRun(resolution.servers, { leaveOutOffline: true });
  const exact =
    !originalIds ||
    (selectedIds.length === plan.now.length &&
      selectedIds.every((id) => plan.now.some((server) => server.id === id)));
  const ready = resolution.state === "ready" && plan.now.length > 0 && exact;
  const sessionId = session.trim().toLowerCase();
  async function submit() {
    if (busy || !ready) return;
    setError(null);
    setBusy(true);
    try {
      const remote = normalizePath(path);
      if (remote === "/") throw new Error("Choose a file path.");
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
      onClose();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }
  const tokenField = (
    <Field
      label="Resume token"
      optional={!sessionId}
      hint={
        sessionId
          ? "Use the token from the original transfer."
          : "Choose a token or let the console generate one. Open the running transfer to save settings and copy the token."
      }
    >
      <TextInput
        disabled={busy}
        type="password"
        autoComplete="off"
        value={token}
        onChange={(e) => setToken(e.target.value)}
      />
    </Field>
  );
  const transportFields = (
    <div className="remForm">
      <Field label="Chunk bytes">
        <TextInput
          inputMode="numeric"
          readOnly={!!settings}
          value={chunk}
          onChange={(e) => setChunk(e.target.value)}
        />
      </Field>
      <Field label="Speed limit in Kbit/s" hint="0 means unlimited">
        <TextInput
          inputMode="numeric"
          readOnly={!!settings}
          value={rate}
          onChange={(e) => setRate(e.target.value)}
        />
      </Field>
      <Field
        label="Transfer session ID"
        optional={!originalIds}
        hint={
          originalIds
            ? undefined
            : "Leave empty for a new transfer. To resume, match the original session and settings."
        }
      >
        <TextInput
          value={session}
          readOnly={!!originalIds}
          onChange={(e) => setSession(e.target.value)}
        />
      </Field>
    </div>
  );
  return (
    <Sheet
      open
      size="lg"
      title={row || settings ? "Resume transfer" : "Advanced transfer"}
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
        {settings ? (
          <Notice
            tone="info"
            title={`Resume ${settings.direction} of ${settings.fileName}`}
            action={
              <Button disabled={busy} onClick={() => setSettings(null)}>
                Clear settings
              </Button>
            }
          >
            {originalUpload && ownershipLabel
              ? `Owner ${ownershipLabel}. ${ownershipPolicy === "fail" ? "Skip the upload if the account is missing." : "Upload even if the account is missing."} `
              : ""}
            Check the destination and enter your saved token.
          </Notice>
        ) : (
          <LoadTransfer disabled={busy} row={row} onLoad={setSettings} />
        )}
        {!originalIds && (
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
        {originalIds ? (
          <>
            {originalIds.length === 1 ? (
              <Field label="Server ID">
                <TextInput readOnly value={originalIds[0]} />
              </Field>
            ) : (
              <div
                className="remOriginalServers"
                role="group"
                aria-label="Original servers"
              >
                {originalIds.map((id) => (
                  <Checkbox
                    key={id}
                    disabled={busy}
                    label={name(id)}
                    hint={name(id) !== id ? id : undefined}
                    checked={selectedIds.includes(id)}
                    onChange={(checked) =>
                      setSelectedIds(
                        originalIds.filter((item) =>
                          item === id ? checked : selectedIds.includes(item),
                        ),
                      )
                    }
                  />
                ))}
              </div>
            )}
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
                {originalIds.length === 1
                  ? "The original server must be online to resume."
                  : "Uncheck any unavailable servers to continue on the others."}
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
            readOnly={!!originalIds}
            value={path}
            onChange={(e) => setPath(e.target.value)}
          />
        </Field>
        {originalIds && tokenField}
        <Field
          label={upload ? "Original file" : "Partial download"}
          optional={!upload}
          hint={
            upload
              ? settings
                ? "The file must match the saved size and SHA-256."
                : "On resume, use the same file, permissions and existing-file policy."
              : "Choose the saved beginning of the file to continue there. With no local copy, download from the start. The final hash is checked."
          }
        >
          <input
            disabled={busy}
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
                readOnly={!!settings}
                value={mode}
                onChange={(e) => setMode(e.target.value)}
              />
            </Field>
            <Checkbox
              label="Replace existing files"
              disabled={!!settings}
              checked={replace}
              onChange={setReplace}
            />
            {!settings && (
              <Disclosure
                label="Owner and group"
                summary={ownershipLabel || "Agent user"}
                needed={invalidOwner}
              >
                <div className="remForm">
                  <UploadOwnershipFields
                    owner={owner}
                    group={group}
                    ownershipPolicy={ownershipPolicy}
                    setOwner={setOwner}
                    setGroup={setGroup}
                    setOwnershipPolicy={setOwnershipPolicy}
                    error={invalidOwner}
                  />
                </div>
              </Disclosure>
            )}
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
              disabled={!!settings}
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
        {settings ? (
          <Disclosure
            label="Transfer settings"
            summary={Number(rate) ? rate + " Kbit/s" : "Unlimited speed"}
          >
            {transportFields}
          </Disclosure>
        ) : (
          transportFields
        )}
        {!originalIds && tokenField}
        {error && (
          <div ref={failureNote}>
            <Notice tone="bad">{error}</Notice>
          </div>
        )}
      </div>
    </Sheet>
  );
}
