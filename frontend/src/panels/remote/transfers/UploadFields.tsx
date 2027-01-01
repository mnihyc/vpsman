import { Plus, X } from "lucide-react";
import { useRef, useState, type DragEvent, type FormEvent } from "react";
import { useConfirm } from "../../../console/confirm";
import { useConsole } from "../../../console/ConsoleContext";
import { useByteCountFormatter } from "../../../panelDisplay";
import type { FileOwnershipPolicy } from "../../../types";
import { Button, Field, IconButton, TextInput } from "../../../ui/controls";
import { Disclosure } from "../../../ui/page";
import { useServerAccess } from "../access";
import { useRemoteBackground } from "../background";
import {
  formatMode,
  NEW_FILE_MODE,
  ownerProblem,
  ownerSummary,
  readMode,
} from "../files/fileActions";
import { ExistingFilesChoice, type ExistingChoice } from "../files/FileDialogs";
import { readFilesMemory } from "../files/filesMemory";
import { joinPath, nameProblem, pathOr, pathProblem } from "../files/paths";
import { counted } from "../text";
import { SavedFilesMenu } from "./SavedFiles";
import { readSpeedLimit, speedLimitText, uploadPlan } from "./transferChoice";
import { UploadOwnershipFields } from "./UploadOwnershipFields";

/** What is asked beside the files themselves, so it outlasts them. */
export type UploadDraft = {
  existing: ExistingChoice;
  /** Null: the folder that was open last on the chosen server. */
  folder: string | null;
  group: string;
  mode: string;
  owner: string;
  ownershipPolicy: FileOwnershipPolicy;
  /** Another name for a single file. */
  rename: string | null;
  speed: string;
};

export const NEW_UPLOAD: UploadDraft = {
  existing: "skip",
  folder: null,
  group: "",
  mode: formatMode(NEW_FILE_MODE),
  owner: "",
  ownershipPolicy: "fail",
  rename: null,
  speed: "",
};

/** Names in a folder, where they are known. */
export type KnownFolder = { names: ReadonlySet<string>; path: string };

/** The folder an upload goes to: the one that was typed, or the last open one. */
export function uploadFolder(
  draft: Pick<UploadDraft, "folder">,
  clientId: string | null,
): string {
  return (
    draft.folder ??
    (clientId ? readFilesMemory().folders[clientId] : null) ??
    ""
  );
}

export type Upload = ReturnType<typeof useUpload>;

/**
 * Checks and sends an upload. It goes on in the background and is listed
 * under Transfers.
 */
export function useUpload({
  clientId,
  draft,
  files,
  known,
  onSent,
}: {
  clientId: string | null;
  draft: UploadDraft;
  files: readonly File[];
  known?: KnownFolder;
  onSent: () => void;
}) {
  const { privilege } = useConsole();
  const { transfers } = useRemoteBackground();
  const confirm = useConfirm();
  const formatBytes = useByteCountFormatter();
  const access = useServerAccess(clientId ?? "");
  const [tried, setTried] = useState(false);

  const folder = uploadFolder(draft, clientId);
  const only = files.length === 1 ? files[0] : null;
  const onlyName = draft.rename ?? only?.name ?? "";
  const nameOf = (file: File) => (file === only ? onlyName.trim() : file.name);
  const { kbps: rateLimitKbps, problem: speedProblem } = readSpeedLimit(
    draft.speed,
  );
  const readable = readMode(draft.mode);
  const problems = {
    folder: pathProblem(folder),
    mode: readable.problem,
    name: only ? nameProblem(onlyName) : null,
    owner: ownerProblem(draft.owner, draft.group),
    speed: speedProblem,
  };
  const plans = files.map((file) => ({
    file,
    plan: uploadPlan(file.size, { rateLimitKbps }, formatBytes),
  }));
  const sendable = plans.flatMap(({ file, plan }) =>
    plan.kind === "refused" ? [] : [{ file, plan }],
  );
  // Only the open folder is known; elsewhere the server decides.
  const isTaken = (file: File) =>
    known !== undefined &&
    pathOr(folder) === pathOr(known.path) &&
    known.names.has(nameOf(file));
  const taken = sendable.filter(({ file }) => isTaken(file));

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    if (
      Object.values(problems).some(Boolean) ||
      readable.mode === null ||
      !clientId ||
      sendable.length === 0
    ) {
      return;
    }
    const material = await privilege.ensure(
      `to upload ${only ? only.name : counted(files.length, "file")} to ${access.name}`,
    );
    if (!material) return;
    const options = {
      existingPolicy: draft.existing,
      group: draft.group,
      mode: readable.mode,
      owner: draft.owner,
      ownershipPolicy: draft.ownershipPolicy,
      rateLimitKbps,
    };
    const send = () => {
      for (const { file, plan } of sendable) {
        transfers.upload({
          clientId,
          file,
          material,
          options,
          path: joinPath(folder, nameOf(file)),
          plan,
        });
      }
      setTried(false);
      onSent();
    };
    if (draft.existing === "skip") {
      send();
      return;
    }
    await confirm({
      confirmLabel: "Upload and replace",
      detail:
        taken.length > 0
          ? `What is in ${taken.length === 1 ? "it" : "them"} now is lost.`
          : `Files in ${folder} with the same names are lost.`,
      items: taken.slice(0, 8).map(({ file }) => ({
        label: "Replaced",
        value: nameOf(file),
      })),
      run: send,
      title:
        taken.length > 0
          ? `Replace ${counted(taken.length, "file")} on ${access.name}?`
          : `Replace files on ${access.name}?`,
      tone: "danger",
    });
  }

  return {
    /** Why it cannot be sent yet, or null. */
    blocked:
      files.length === 0
        ? "Choose files first"
        : sendable.length === 0
          ? "None of these files can be sent"
          : !clientId
            ? "Choose a server first"
            : access.blocked,
    folder,
    isTaken,
    label: files.length > 1 ? `Upload ${sendable.length} files` : "Upload",
    only,
    onlyName,
    plans,
    problems,
    rateLimitKbps,
    submit,
    tried,
  };
}

/** The files and where they go. The server is asked for beside this. */
export function UploadFields({
  draft,
  files,
  onChange,
  onFiles,
  upload,
}: {
  draft: UploadDraft;
  files: readonly File[];
  onChange: (change: Partial<UploadDraft>) => void;
  onFiles: (files: readonly File[]) => void;
  upload: Upload;
}) {
  const formatBytes = useByteCountFormatter();
  const picker = useRef<HTMLInputElement>(null);
  const { only, onlyName, plans, problems, tried } = upload;
  const { group, mode, owner, ownershipPolicy, speed } = draft;
  const choose = (next: readonly File[]) => {
    onFiles(next);
    // The other name was typed for the file that came first.
    if (next[0] !== files[0]) onChange({ rename: null });
  };
  const add = (added: Iterable<File>) => choose([...files, ...added]);
  return (
    <>
      <input
        aria-label="Files"
        hidden
        multiple
        onChange={(event) => {
          add([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
        ref={picker}
        type="file"
      />
      {files.length > 0 && (
        <ul aria-label="Files to upload" className="remUploads">
          {plans.map(({ file, plan }, index) => (
            <li key={`${file.name}:${index}`}>
              <span>{file.name}</span>
              <span className="muted num">{formatBytes(file.size)}</span>
              {plan.kind === "refused" ? (
                <span className="fieldError">{plan.reason}</span>
              ) : (
                upload.isTaken(file) && (
                  <span className="muted">exists there</span>
                )
              )}
              <IconButton
                icon={X}
                label={`Leave out ${file.name}`}
                onClick={() => choose(files.filter((_, at) => at !== index))}
                size="sm"
              />
            </li>
          ))}
        </ul>
      )}
      <div className="btnRow">
        <Button
          data-choose-files
          icon={Plus}
          onClick={() => picker.current?.click()}
        >
          {files.length > 0 ? "Add files" : "Choose files"}
        </Button>
        <SavedFilesMenu onChoose={(file) => add([file])} />
      </div>
      <Field error={tried ? problems.folder : null} label="To the folder">
        <TextInput
          autoComplete="off"
          code
          onChange={(event) => onChange({ folder: event.target.value })}
          placeholder="/srv"
          value={upload.folder}
        />
      </Field>
      {only && (
        <Field error={tried ? problems.name : null} label="Name there">
          <TextInput
            autoComplete="off"
            code
            onChange={(event) => onChange({ rename: event.target.value })}
            value={onlyName}
          />
        </Field>
      )}
      <ExistingFilesChoice
        onChange={(existing) => onChange({ existing })}
        value={draft.existing}
      />
      <Disclosure
        daily="upload.options"
        label="Permissions, owner and speed"
        needed={tried && (problems.mode || problems.speed || problems.owner)}
        summary={[
          mode,
          ownerSummary(owner, group),
          speedLimitText(upload.rateLimitKbps),
        ]
          .filter(Boolean)
          .join(", ")}
      >
        <div className="remPaneFields">
          <Field error={tried ? problems.mode : null} label="Permissions">
            <TextInput
              code
              inputMode="numeric"
              onChange={(event) => onChange({ mode: event.target.value })}
              value={mode}
            />
          </Field>
          <SpeedField
            onChange={(next) => onChange({ speed: next })}
            problem={tried ? problems.speed : null}
            value={speed}
          />
          <UploadOwnershipFields
            error={tried ? problems.owner : null}
            group={group}
            owner={owner}
            ownershipPolicy={ownershipPolicy}
            setGroup={(next) => onChange({ group: next })}
            setOwner={(next) => onChange({ owner: next })}
            setOwnershipPolicy={(next) => onChange({ ownershipPolicy: next })}
          />
        </div>
      </Disclosure>
    </>
  );
}

export function SpeedField({
  onChange,
  problem,
  value,
}: {
  onChange: (speed: string) => void;
  problem: string | null;
  value: string;
}) {
  return (
    <Field error={problem} label="Speed limit" optional>
      <TextInput
        inputMode="decimal"
        onChange={(event) => onChange(event.target.value)}
        unit="Mbps"
        value={value}
      />
    </Field>
  );
}

/** Lets files be dropped anywhere on a form. */
export function dropFiles(onDrop: (files: readonly File[]) => void) {
  return {
    onDragOver: (event: DragEvent) => event.preventDefault(),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      onDrop([...event.dataTransfer.files]);
    },
  };
}
