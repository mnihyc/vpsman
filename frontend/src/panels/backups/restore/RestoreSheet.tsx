import { useState } from "react";
import { backupTime } from "../../../backups/protection";
import {
  afterCommandProblem,
  copyPath,
  DEFAULT_RESTORE_SECS,
  freezeRestoreJob,
  restoreFolder,
} from "../../../backups/restore";
import {
  LazyDetails,
  RequestDetails,
} from "../../../components/RequestDetails";
import { useConfirm } from "../../../console/confirm";
import { useConsole } from "../../../console/ConsoleContext";
import {
  JobLink,
  RouteButton,
  useNavigation,
  useServers,
} from "../../../console/navigation";
import { errorText } from "../../../errorText";
import { normalizePath, pathProblem } from "../../remote/files/paths";
import { automaticJobTimeout, jobTimeoutProblem } from "../../../jobMaxTimeout";
import { durationText } from "../../../jobLabels";
import { useBackupRow } from "../../../hooks/useBackupRow";
import { useDiscard } from "../../../hooks/useDiscard";
import { wasUnanswered } from "../../../runRequest";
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
import { useLastOf } from "../../../useLastOf";
import {
  CopyByHand,
  RestoreContents,
  RestoreCopyProgress,
} from "./RestoreContents";
import type { FrozenJob } from "../../../frozenJob";
import { PlanContents } from "../PlanSheet";
import { fileCount, RestoreSteps } from "./RestoreSteps";
import { UndoReview } from "./UndoReview";
import { ReplacementField, RestoreTarget } from "./RestoreTarget";
import {
  useKnownReplacement,
  useRestore,
  type Replacement,
  type RestoreOptions,
} from "./useRestore";

const STILL_LOCKED =
  "Nothing was started, because the console is still locked.";

/** Whether a server takes the place of the old one, said for each by itself. */
type ReplacementDraft = { note: string; replaces: boolean };
const NO_REPLACEMENT: ReplacementDraft = { note: "", replaces: false };

/** These choices describe the work. Switching the destination keeps them,
 * while each server gets a fresh test, its own replacement and root check. */
function useRestoreChoices() {
  const [afterCommand, setAfterCommand] = useState("");
  const [timeLimitSecs, setTimeLimitSecs] = useState<number | null>(
    automaticJobTimeout(DEFAULT_RESTORE_SECS),
  );
  const [draftNote, setDraftNote] = useState("");
  const [chosenPaths, setPaths] = useState<string[] | null>(null);
  const [configChoice, setIncludeConfig] = useState<boolean | null>(null);
  const [chosenFolder, setChosenFolder] = useState<string | null>(null);
  const [replacements, setReplacements] = useState<
    Record<string, ReplacementDraft>
  >({});
  return {
    replacements,
    setReplacements,
    afterCommand,
    setAfterCommand,
    timeLimitSecs,
    setTimeLimitSecs,
    draftNote,
    setDraftNote,
    chosenPaths,
    setPaths,
    configChoice,
    setIncludeConfig,
    chosenFolder,
    setChosenFolder,
  };
}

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
  const { error, loading, row, retry } = useBackupRow(backupId);
  const choices = useRestoreChoices();
  const lastServer = useLastOf(serverId, serverId === null ? "same" : "other");
  const { byId, name } = useServers();
  if (row?.backup && row.file && row.state.code === "ready") {
    const target = serverId ?? row.clientId;
    return (
      <RestoreFlow
        choices={choices}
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
        otherServer={lastServer("other") ?? null}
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
          actions={
            <>
              {error && <Button onClick={retry}>Try again</Button>}
              <RouteButton subpage="restore" view="Backups">
                Choose another backup
              </RouteButton>
            </>
          }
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
  choices,
  backup: original,
  file,
  onClose,
  otherServer,
  prepared,
  server,
  serverId,
}: {
  choices: ReturnType<typeof useRestoreChoices>;
  backup: BackupRequestRecord;
  file: BackupArtifactRecord;
  onClose: () => void;
  otherServer: string | null;
  prepared?: RestorePlanRecord;
  server: AgentView | null;
  serverId: string;
}) {
  const { dashboard, permissions, privilege } = useConsole();
  const { go } = useNavigation();
  const { name } = useServers();
  const confirm = useConfirm();
  const {
    afterCommand,
    setAfterCommand,
    timeLimitSecs,
    setTimeLimitSecs,
    draftNote,
    setDraftNote,
    chosenPaths,
    setPaths,
    configChoice,
    setIncludeConfig,
    chosenFolder,
    setChosenFolder,
  } = choices;
  const [withoutRoot, setWithoutRoot] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const { note, replaces } = choices.replacements[serverId] ?? NO_REPLACEMENT;
  const setReplacement = (next: Partial<ReplacementDraft>) =>
    choices.setReplacements((all) => ({
      ...all,
      [serverId]: { note, replaces, ...next },
    }));
  // Restore plan notes are limited in UTF-8 bytes by the API.
  const draftTooLong = new TextEncoder().encode(draftNote.trim()).length > 1024;
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);

  const paths = chosenPaths ?? original.paths;
  const includeConfig = configChoice ?? original.include_config;
  const backup = { ...original, paths, include_config: includeConfig };
  const [other, setOther] = useState(serverId !== original.client_id);
  const awaitingTarget = other && serverId === original.client_id;
  const defaultFolder = restoreFolder(original.id, serverId);
  const folderText = chosenFolder ?? defaultFolder;
  const setFolderText = (value: string) =>
    setChosenFolder(value === defaultFolder ? null : value);
  const folderError = prepared
    ? null
    : (pathProblem(folderText) ??
      (new TextEncoder().encode(folderText.trim()).length > 4096
        ? "The folder path is longer than 4096 bytes"
        : null));
  const folder = prepared
    ? prepared.destination_root
    : folderError
      ? folderText
      : normalizePath(folderText);
  const scopeError = awaitingTarget
    ? "Choose the destination server"
    : !paths.length && !includeConfig
      ? "Choose at least one path or the agent settings"
      : folderError;
  const limitError = jobTimeoutProblem(timeLimitSecs);
  const customDestination = folder !== defaultFolder;
  const destination = folder || "Original file paths";
  const restore = useRestore({ backup, file, serverId });
  const known = useKnownReplacement(backup, serverId, folder, prepared?.id);
  const elsewhere = serverId !== backup.client_id;
  const replacementError = dashboard.backupSourcesError([
    "restorePlans",
    "migrationLinks",
  ]);
  const canRecord =
    permissions.manageBackups &&
    dashboard.restorePlansKnown &&
    dashboard.migrationLinksKnown &&
    !replacementError;
  const options: RestoreOptions = {
    afterCommand,
    folder,
    timeLimitSecs: timeLimitSecs ?? automaticJobTimeout(DEFAULT_RESTORE_SECS),
    withoutRoot,
  };
  const replacement: Replacement | null =
    elsewhere && canRecord && (replaces || known.link !== null)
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
  const blocked =
    scopeError ??
    limitError ??
    (!permissions.runJobs
      ? "Your account may not run jobs"
      : !permissions.readJobDetails
        ? "Reading job results is required to verify the copy on the server"
        : restore.receipt.checking
          ? "Checking for a matching copy"
          : restore.receipt.error
            ? "Check the upload record before sending a copy"
            : !server
              ? "This server no longer exists"
              : away
                ? `${name(serverId)} is ${away.toLowerCase()}`
                : !asRoot && !withoutRoot
                  ? "The agent there does not run as root"
                  : wrongCommand
                    ? "The command afterwards has a mistake"
                    : null);
  // Do not turn a requested replacement into an ordinary restore when
  // a refresh or a permission change makes the link unavailable.
  const restoreBlock =
    blocked ??
    (elsewhere && replaces && !canRecord
      ? "Check the replacement record or clear the replacement choice"
      : null);
  const busy = restore.busy || savingDraft;
  const tested =
    restore.test?.outcome?.kind === "tested" ? restore.test.outcome : null;
  const done = restore.restored?.outcome?.kind === "restored";
  const entered =
    chosenPaths !== null ||
    configChoice !== null ||
    chosenFolder !== null ||
    timeLimitSecs !== automaticJobTimeout(DEFAULT_RESTORE_SECS) ||
    Boolean(afterCommand.trim() || draftNote.trim()) ||
    replaces;
  const discard = useDiscard({
    dirty: entered && !restore.restored,
    // Another server to restore to keeps all of this.
    stays: (next) => next.item === original.id,
    title: "Discard this restore?",
    unsaved: "This restore has not been started.",
  });

  async function askToRestore() {
    if (restoreBlock || busy) return;
    if (!restore.copy && !(await privilege.ensure("to restore this backup")))
      return;
    // A lost submission response must not start another transfer, produce
    // another session ID or turn a retry into a second restore.
    let toSend: FrozenJob | null = null;
    const existing = restore.copy
      ? freezeRestoreJob({
          copy: restore.copy,
          dryRun: false,
          scope: backup,
          serverId,
          ...options,
        })
      : null;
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
                    <Time value={backupTime(backup)} />
                  </>
                ),
              },
              backup.artifact_output_job_id &&
              backup.artifact_output_job_id !== backup.source_job_id
                ? {
                    label: "File from job",
                    value: <code>{backup.artifact_output_job_id}</code>,
                  }
                : null,
              { label: "Into", value: <code>{destination}</code> },
              { label: "Contents", value: <PlanContents plan={backup} /> },
              {
                label: "Archive",
                value: <code>{restore.copy?.path ?? copyPath(backup.id)}</code>,
              },
              {
                label: "Time limit",
                value: durationText(options.timeLimitSecs),
              },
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
          {!existing && (
            <RestoreCopyProgress backupId={backup.id} serverId={serverId} />
          )}
          <LazyDetails>
            {() =>
              existing ? (
                <RequestDetails operation={existing.operation} />
              ) : (
                <Facts
                  items={[
                    {
                      label: "Backup ID",
                      value: <CopyValue label="backup ID" value={backup.id} />,
                    },
                    {
                      label: "Archive SHA-256",
                      value: (
                        <CopyValue
                          label="archive SHA-256"
                          value={file.sha256_hex}
                        />
                      ),
                    },
                  ]}
                />
              )
            }
          </LazyDetails>
        </>
      ),
      confirmLabel: `Restore on ${name(serverId)}`,
      detail: customDestination
        ? "The files go to a chosen destination. Files already at the listed paths can be replaced."
        : `${tested ? `${fileCount(tested.files)} go` : "The files go"} into a folder of their own. Files in use are not touched${afterCommand.trim() ? ", unless your command does that" : ""}.`,
      run: async () => {
        const material = await privilege.ensure("to restore this backup");
        if (!material) throw new Error(STILL_LOCKED);
        toSend ??= await restore.prepare(options, material);
        await restore.send(toSend, material, replacement);
      },
      title: `Restore this backup on ${name(serverId)}?`,
      tone: "warning",
    });
  }

  async function saveDraft() {
    if (busy || draftTooLong || scopeError) return;
    setSavingDraft(true);
    setDraftError(null);
    try {
      const material = await privilege.ensure("to save the restore plan");
      if (!material) return;
      await restore.saveDraft(folder, draftNote.trim() || null, material);
      toast({ title: "Restore draft saved" });
      go("Backups", "restore_drafts", { force: true, replace: true });
    } catch (error) {
      // The control plane names a draft, so saving twice makes two of them.
      setDraftError(
        wasUnanswered(error)
          ? "No answer from the control plane, so the draft may have been saved. Look under Prepared restores before you save it again."
          : errorText(error),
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
          Made <Time value={backupTime(backup)} />,{" "}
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
              onClick={() => void restore.runTest(options)}
            >
              {tested ? "Test again" : restore.copy ? "Test" : "Copy and test"}
            </Button>
            <Button
              busy={busy}
              disabledReason={restoreBlock}
              onClick={() => void askToRestore()}
              variant="primary"
            >
              Restore
            </Button>
          </>
        )
      }
      onClose={() => void discard(onClose)}
      closeDisabled={savingDraft}
      open
      size="xl"
      title={`Restore ${name(backup.client_id)}`}
    >
      <div className="autoSheet">
        {backup.artifact_output_job_id &&
          backup.artifact_output_job_id !== backup.source_job_id && (
            <Notice tone="info">
              Recovered from{" "}
              <JobLink id={backup.artifact_output_job_id}>another job</JobLink>.
              The date shown is the time of that backup.
            </Notice>
          )}
        <div className="columns">
          <div className="autoForm">
            {prepared ? (
              <>
                <Facts
                  items={[
                    { label: "Restore to", value: name(serverId) },
                    { label: "Destination", value: <code>{destination}</code> },
                    {
                      label: "Contents",
                      value: <PlanContents plan={backup} />,
                    },
                    !!prepared.note && {
                      label: "Draft note",
                      value: prepared.note,
                    },
                  ]}
                />
                {customDestination && (
                  <Notice tone="warn">
                    This plan can replace files at the destination.
                  </Notice>
                )}
              </>
            ) : (
              <>
                <RestoreTarget
                  other={other}
                  otherServer={otherServer}
                  onOtherChange={setOther}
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
                <RestoreContents
                  original={original}
                  backup={backup}
                  disabled={busy || done}
                  folderText={folderText}
                  defaultFolder={defaultFolder}
                  folderError={folderError}
                  scopeError={awaitingTarget ? null : scopeError}
                  onFolderChange={(value) => {
                    setFolderText(value);
                    restore.clearTest();
                  }}
                  onPathsChange={(value) => {
                    setPaths(value);
                    restore.clearTest();
                  }}
                  onConfigChange={(value) => {
                    setIncludeConfig(value);
                    restore.clearTest();
                  }}
                />
              </>
            )}
            {elsewhere && !done && (
              <div className="bakTarget">
                {replacementError && (
                  <Notice
                    title="Could not check server replacements"
                    tone="warn"
                    action={
                      <Button
                        size="sm"
                        onClick={() =>
                          void Promise.all([
                            dashboard.loadRestorePlans(),
                            dashboard.loadMigrationLinks(),
                          ])
                        }
                      >
                        Try again
                      </Button>
                    }
                  >
                    {replacementError} You can still restore files without
                    recording a replacement.
                  </Notice>
                )}
                <ReplacementField
                  link={known.link}
                  note={note}
                  onChange={(next) => setReplacement({ replaces: next })}
                  onNoteChange={(next) => setReplacement({ note: next })}
                  onRecordOnly={
                    canRecord && !scopeError && !busy
                      ? () => void askToRecord()
                      : null
                  }
                  replaces={replaces}
                  serverId={serverId}
                  sourceId={backup.client_id}
                />
              </div>
            )}
            <Field
              error={wrongCommand}
              hint="Starts on the server once the files are in place, without a shell"
              label="Command afterwards"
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
              error={limitError}
              label="Time limit"
            >
              <DurationInput
                onChange={setTimeLimitSecs}
                value={timeLimitSecs}
              />
            </Field>
          </div>
          <div className="autoForm">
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
                The agent on {name(serverId)} does not run as root, so it may
                not write some of the files.
              </Notice>
            )}
            <RestoreSteps
              onCopyAgain={
                busy || done || blocked ? null : () => void restore.copyAgain()
              }
              onUndo={() => setUndoing(true)}
              restore={restore}
              serverId={serverId}
            />
            {undoing && restore.restored && (
              <UndoReview
                undo={restore.undo}
                sourceId={restore.restored.jobId}
                serverId={serverId}
                seconds={options.timeLimitSecs}
                withoutRoot={withoutRoot}
                onClose={() => setUndoing(false)}
              />
            )}
            {!customDestination && (
              <p className="muted">
                Compare the files in the separate restore folder and move what
                you need.
              </p>
            )}
            {!prepared && permissions.manageBackups && server && !done && (
              <Disclosure
                daily="restore.draft"
                label="Restore later"
                summary={draftNote.trim() || "Save this as a draft"}
              >
                <div className="autoForm">
                  <Field
                    error={
                      draftTooLong ? "Use up to 1024 bytes for the note." : null
                    }
                    hint="Keeps the backup, destination and paths under Prepared restores"
                    label="Draft note"
                    optional
                  >
                    <TextArea
                      rows={2}
                      disabled={savingDraft}
                      value={draftNote}
                      onChange={(event) => setDraftNote(event.target.value)}
                    />
                  </Field>
                  {draftError && <Notice tone="bad">{draftError}</Notice>}
                  <span>
                    <Button
                      busy={savingDraft}
                      disabled={busy || draftTooLong}
                      disabledReason={scopeError}
                      onClick={() => void saveDraft()}
                    >
                      Save restore draft
                    </Button>
                  </span>
                </div>
              </Disclosure>
            )}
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
                      value: (
                        <CopyValue label="SHA-256" value={file.sha256_hex} />
                      ),
                    },
                  ]}
                />
              )}
            </LazyDetails>
          </div>
        </div>
      </div>
    </Sheet>
  );
}
