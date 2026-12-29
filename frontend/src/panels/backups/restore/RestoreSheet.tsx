import { useState } from "react";
import { contentsText } from "../../../backups/backupRows";
import {
  afterCommandProblem,
  copyPath,
  DEFAULT_RESTORE_SECS,
  restoreFolder,
} from "../../../backups/restore";
import {
  LazyDetails,
  RequestDetails,
} from "../../../components/RequestDetails";
import { useConfirm } from "../../../console/confirm";
import { useConsole } from "../../../console/ConsoleContext";
import {
  RouteLink,
  useNavigation,
  useServers,
} from "../../../console/navigation";
import { useBackupRow } from "../../../hooks/useBackupRow";
import { agentMay, reachText } from "../../../runTargets";
import { formatByteCount } from "../../../telemetryMetrics";
import type {
  AgentView,
  BackupArtifactRecord,
  BackupRequestRecord,
  RestorePlanRecord,
} from "../../../types";
import {
  Button,
  Checkbox,
  DurationInput,
  Field,
  TextArea,
} from "../../../ui/controls";
import {
  CopyValue,
  Empty,
  Facts,
  LoadingRows,
  Notice,
  Time,
  toast,
} from "../../../ui/display";
import { Sheet } from "../../../ui/overlays";
import { Disclosure } from "../../../ui/page";
import "../../../ui/pages/backups.css";
import { useBackupDownload } from "../BackupSheet";
import { PlanContents } from "../PlanSheet";
import { fileCount, RestoreSteps } from "./RestoreSteps";
import { ReplacementField, RestoreTarget } from "./RestoreTarget";
import {
  useKnownReplacement,
  useRestore,
  type Replacement,
  type RestoreOptions,
} from "./useRestore";

const STILL_LOCKED =
  "Nothing was started, because the console is still locked.";

/** Restores one backup: where to, copy, test, restore, undo. */
export function RestoreSheet({
  backupId,
  onClose,
  prepared,
  serverId,
}: {
  backupId: string;
  onClose: () => void;
  prepared?: RestorePlanRecord;
  /** Named in the address when it is not the server the backup came from. */
  serverId: string | null;
}) {
  const { error, loading, row } = useBackupRow(backupId);
  const { byId, name } = useServers();
  if (row?.backup && row.file && row.state.code === "ready") {
    const target = serverId ?? row.clientId;
    return (
      <RestoreFlow
        backup={
          prepared
            ? {
                ...row.backup,
                paths: prepared.paths,
                include_config: prepared.include_config,
              }
            : row.backup
        }
        prepared={prepared}
        file={row.file}
        key={prepared?.id ?? `${backupId}:${target}`}
        onClose={onClose}
        server={byId.get(target) ?? null}
        serverId={target}
      />
    );
  }
  return (
    <Sheet
      onClose={onClose}
      open
      size="lg"
      title={row ? `Restore ${name(row.clientId)}` : "Restore a backup"}
    >
      {loading ? (
        <LoadingRows label="Loading the backup" rows={4} />
      ) : (
        <Empty
          actions={<Button onClick={onClose}>Choose another backup</Button>}
          title={
            error
              ? "The backup could not be read"
              : "This backup cannot be restored"
          }
        >
          {error ??
            (row
              ? (row.state.detail ?? "No file is stored for it.")
              : "It was removed, or the link is wrong.")}
        </Empty>
      )}
    </Sheet>
  );
}

function RestoreFlow({
  backup,
  file,
  onClose,
  prepared,
  server,
  serverId,
}: {
  backup: BackupRequestRecord;
  file: BackupArtifactRecord;
  onClose: () => void;
  prepared?: RestorePlanRecord;
  server: AgentView | null;
  serverId: string;
}) {
  const { permissions, privilege } = useConsole();
  const { go } = useNavigation();
  const { name } = useServers();
  const confirm = useConfirm();
  const [afterCommand, setAfterCommand] = useState("");
  const [timeLimitSecs, setTimeLimitSecs] = useState<number | null>(
    DEFAULT_RESTORE_SECS,
  );
  const [withoutRoot, setWithoutRoot] = useState(false);
  const [replaces, setReplaces] = useState(false);
  const [note, setNote] = useState("");
  const [draftNote, setDraftNote] = useState("");
  // Restore plan notes are limited in UTF-8 bytes by the API.
  const draftTooLong = new TextEncoder().encode(draftNote.trim()).length > 1024;
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);

  const defaultFolder = restoreFolder(backup.id, serverId);
  const folder = prepared ? prepared.destination_root : defaultFolder;
  const customDestination = folder !== defaultFolder;
  const destination = folder || "Original file paths";
  const restore = useRestore({ backup, file, serverId });
  const known = useKnownReplacement(backup, serverId, folder, prepared?.id);
  const elsewhere = serverId !== backup.client_id;
  const options: RestoreOptions = {
    afterCommand,
    folder,
    timeLimitSecs: timeLimitSecs ?? DEFAULT_RESTORE_SECS,
    withoutRoot,
  };
  const replacement: Replacement | null =
    elsewhere && (replaces || known.link !== null)
      ? {
          folder,
          // A saved note has to be sent again exactly as it is.
          note: known.link ? known.link.note : note.trim() || null,
          plan: known.plan,
        }
      : null;

  const away = server && reachText(server);
  const asRoot = server !== null && agentMay(server, "restore");
  const wrongCommand = afterCommandProblem(afterCommand);
  const blocked = !permissions.runJobs
    ? "Your account may not run jobs"
    : !server
      ? "This server no longer exists"
      : away
        ? `${name(serverId)} is ${away.toLowerCase()}`
        : !asRoot && !withoutRoot
          ? "The agent there does not run as root"
          : wrongCommand
            ? "The command afterwards has a mistake"
            : null;
  const busy = restore.busy || savingDraft;
  const tested =
    restore.test?.outcome?.kind === "tested" ? restore.test.outcome : null;
  const done = restore.restored?.outcome?.kind === "restored";

  async function askToRestore() {
    const job = await restore.prepare(options);
    if (!job) return;
    await confirm({
      children: (
        <>
          <Facts
            items={[
              {
                label: "Backup",
                value: (
                  <>
                    {name(backup.client_id)}, made{" "}
                    <Time value={backup.created_at} />
                  </>
                ),
              },
              { label: "Into", value: <code>{destination}</code> },
              {
                label: "Afterwards",
                value: afterCommand.trim() ? (
                  <code>{afterCommand.trim()}</code>
                ) : (
                  "Nothing is run"
                ),
              },
              replacement && {
                label: "Recorded",
                value: `${name(serverId)} replaces ${name(backup.client_id)}`,
              },
            ]}
          />
          <LazyDetails>
            {() => <RequestDetails operation={job.operation} />}
          </LazyDetails>
        </>
      ),
      confirmLabel: `Restore on ${name(serverId)}`,
      detail: customDestination
        ? "This plan uses a custom destination. Files already at the listed paths can be replaced."
        : `${tested ? `${fileCount(tested.files)} go` : "The files go"} into a folder of their own. Files in use are not touched${afterCommand.trim() ? ", unless your command does that" : ""}.`,
      run: async () => {
        const material = await privilege.ensure("to restore this backup");
        if (!material) throw new Error(STILL_LOCKED);
        await restore.send(job, material, replacement);
      },
      title: `Restore this backup on ${name(serverId)}?`,
      tone: "warning",
    });
  }

  async function askToUndo() {
    const { restored } = restore;
    if (!restored) return;
    await confirm({
      confirmLabel: "Undo restore",
      detail:
        "Every restored file is put back to what was there before, unless somebody has changed it since.",
      run: async () => {
        const material = await privilege.ensure("to undo this restore");
        if (!material) throw new Error(STILL_LOCKED);
        await restore.undo.send(
          await restore.undo.freeze(restored.jobId, options),
          material,
        );
      },
      title: `Undo the restore on ${name(serverId)}?`,
      tone: "danger",
    });
  }

  async function saveDraft() {
    if (busy || draftTooLong) return;
    setSavingDraft(true);
    setDraftError(null);
    try {
      const material = await privilege.ensure("to save the restore plan");
      if (!material) return;
      await restore.saveDraft(folder, draftNote.trim() || null, material);
      toast({ title: "Restore draft saved" });
      go("Backups", "restore", { item: "prepared", replace: true });
    } catch (error) {
      setDraftError(
        error instanceof Error
          ? error.message
          : "The draft could not be saved.",
      );
    } finally {
      setSavingDraft(false);
    }
  }

  async function askToRecord() {
    if (!replacement) return;
    await confirm({
      confirmLabel: "Record replacement",
      detail: `No files are copied or restored.${replacement.note ? "" : " A note cannot be added later."}`,
      run: async () => {
        const material = await privilege.ensure("to record this replacement");
        if (!material) throw new Error(STILL_LOCKED);
        await restore.recordReplacement(replacement, material);
        toast({ title: "Replacement recorded" });
      },
      title: `Record that ${name(serverId)} replaces ${name(backup.client_id)}?`,
    });
  }

  return (
    <Sheet
      description={
        <>
          Made <Time value={backup.created_at} />,{" "}
          {formatByteCount(file.size_bytes)}
        </>
      }
      footer={
        done ? (
          <Button onClick={onClose} variant="primary">
            Done
          </Button>
        ) : (
          <>
            <Button
              disabledReason={
                blocked ?? (busy && "Wait until the current step has ended")
              }
              onClick={() =>
                tested ? void restore.runTest(options) : void askToRestore()
              }
            >
              {tested ? "Test again" : "Restore without a test"}
            </Button>
            <Button
              busy={busy}
              disabledReason={blocked}
              onClick={() =>
                tested ? void askToRestore() : void restore.runTest(options)
              }
              variant="primary"
            >
              {tested ? "Restore" : restore.copy ? "Test" : "Copy and test"}
            </Button>
          </>
        )
      }
      onClose={onClose}
      closeDisabled={savingDraft}
      open
      size="lg"
      title={`Restore ${name(backup.client_id)}`}
    >
      <div className="autoSheet">
        {prepared ? (
          <>
            <Facts
              items={[
                { label: "Restore to", value: name(serverId) },
                { label: "Destination", value: <code>{destination}</code> },
                !!prepared.note && {
                  label: "Draft note",
                  value: prepared.note,
                },
              ]}
            />
            {customDestination && (
              <Notice tone="warn">
                This plan can replace files at the destination. Check the paths
                under Contents.
              </Notice>
            )}
          </>
        ) : (
          <RestoreTarget
            disabled={busy || done}
            onChange={(target) =>
              go("Backups", "restore", {
                item: backup.id,
                replace: true,
                tab: target === backup.client_id ? null : target,
              })
            }
            serverId={serverId}
            sourceId={backup.client_id}
          />
        )}
        {elsewhere && !done && (
          <div className="bakTarget">
            <ReplacementField
              link={known.link}
              note={note}
              onChange={setReplaces}
              onNoteChange={setNote}
              onRecordOnly={
                permissions.manageBackups ? () => void askToRecord() : null
              }
              replaces={replaces}
              serverId={serverId}
              sourceId={backup.client_id}
            />
          </div>
        )}
        {away && (
          <Notice tone="warn">
            {name(serverId)} is {away.toLowerCase()}. It has to be online to
            receive the file.
          </Notice>
        )}
        {server && !away && !asRoot && (
          <Notice
            action={
              <Checkbox
                checked={withoutRoot}
                label="Try anyway"
                onChange={setWithoutRoot}
              />
            }
            tone="warn"
          >
            The agent on {name(serverId)} does not run as root, so it may not
            write some of the files.
          </Notice>
        )}
        <RestoreSteps
          onCopyAgain={
            busy || done || blocked ? null : () => void restore.copyAgain()
          }
          onUndo={() => void askToUndo()}
          restore={restore}
          serverId={serverId}
        />
        {!customDestination && (
          <p className="muted">
            Nothing in use is overwritten. Compare the restored files with the
            current ones and move what you need.
          </p>
        )}
        <Disclosure
          needed={wrongCommand}
          label="Command afterwards"
          summary={afterCommand.trim() || "None"}
        >
          <div className="autoForm">
            <Field
              error={wrongCommand}
              hint="Starts on the server once the files are in place, without a shell"
              label="Command"
              optional
            >
              <TextArea
                code
                disabled={busy}
                onChange={(event) => setAfterCommand(event.target.value)}
                rows={2}
                spellCheck={false}
                value={afterCommand}
              />
            </Field>
            <Field
              hint="For the files and the command together"
              label="Time limit"
            >
              <DurationInput
                onChange={setTimeLimitSecs}
                value={timeLimitSecs}
              />
            </Field>
          </div>
        </Disclosure>
        {!prepared && permissions.manageBackups && server && !done && (
          <Disclosure label="Save draft" summary="Plan a restore for later">
            <div className="autoForm">
              <p>
                Save the backup, destination and paths under Prepared. This
                leaves files and server relationships unchanged.
              </p>
              <Field
                label="Draft note"
                optional
                error={
                  draftTooLong ? "Use up to 1024 bytes for the note." : null
                }
              >
                <TextArea
                  rows={2}
                  disabled={savingDraft}
                  value={draftNote}
                  onChange={(event) => setDraftNote(event.target.value)}
                />
              </Field>
              {draftError && <Notice tone="bad">{draftError}</Notice>}
              <Button
                busy={savingDraft}
                disabled={busy || draftTooLong}
                onClick={() => void saveDraft()}
              >
                Save restore draft
              </Button>
            </div>
          </Disclosure>
        )}
        <Disclosure
          label="Contents"
          needed={customDestination}
          summary={contentsText(backup)}
        >
          <PlanContents plan={backup} />
        </Disclosure>
        {!restore.copy && (
          <CopyByHand backup={backup} file={file} serverId={serverId} />
        )}
        <LazyDetails>
          {() => (
            <Facts
              items={[
                {
                  label: "Folder",
                  value: folder ? (
                    <CopyValue label="folder" value={folder} />
                  ) : (
                    destination
                  ),
                },
                {
                  label: "Backup ID",
                  value: <CopyValue label="backup ID" value={backup.id} />,
                },
                {
                  label: "File, SHA-256",
                  value: <CopyValue label="SHA-256" value={file.sha256_hex} />,
                },
              ]}
            />
          )}
        </LazyDetails>
      </div>
    </Sheet>
  );
}

/** For a browser that cannot pass the file on, or a file that is there anyway. */
function CopyByHand({
  backup,
  file,
  serverId,
}: {
  backup: BackupRequestRecord;
  file: BackupArtifactRecord;
  serverId: string;
}) {
  const { name } = useServers();
  const download = useBackupDownload();
  return (
    <Disclosure label="Copy the file yourself" summary="Not needed">
      <div className="autoForm">
        <p>
          Download the backup and upload it to {name(serverId)} in{" "}
          <RouteLink item={serverId} subpage="files" view="Remote Operations">
            Remote, Files
          </RouteLink>
          . It is recognized here by its contents, whatever its name is.
        </p>
        <Facts
          items={[
            {
              label: "Usual path",
              value: <CopyValue label="path" value={copyPath(backup.id)} />,
            },
          ]}
        />
        {download.problem && <Notice tone="bad">{download.problem}</Notice>}
        <span>
          <Button
            busy={download.running !== null}
            onClick={() => void download.start({ backup, file })}
          >
            Download the backup
          </Button>
        </span>
      </div>
    </Disclosure>
  );
}
