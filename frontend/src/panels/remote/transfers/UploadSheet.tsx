import { Plus, X } from "lucide-react";
import { useRef, useState, type DragEvent, type FormEvent } from "react";
import { useConfirm } from "../../../console/confirm";
import { useConsole } from "../../../console/ConsoleContext";
import { useServers } from "../../../console/navigation";
import { useByteCountFormatter } from "../../../panelDisplay";
import type { FileOwnershipPolicy } from "../../../types";
import {
  Button,
  Field,
  IconButton,
  Select,
  TextInput,
} from "../../../ui/controls";
import { Notice } from "../../../ui/display";
import { Sheet } from "../../../ui/overlays";
import { Disclosure } from "../../../ui/page";
import { useServerAccess } from "../access";
import { useRemoteBackground } from "../background";
import {
  formatMode,
  NEW_FILE_MODE,
  ownerSummary,
  readMode,
} from "../files/fileActions";
import {
  ExistingFilesChoice,
  type ExistingChoice,
} from "../files/FileDialogs";
import { readFilesMemory } from "../files/filesMemory";
import { joinPath, nameProblem, pathOr, pathProblem } from "../files/paths";
import { ServerSwitcher } from "../ServerChooser";
import { counted } from "../text";
import { SavedFilesMenu } from "./SavedFiles";
import { readSpeedLimit, speedLimitText, uploadPlan } from "./transferChoice";

const FORM_ID = "upload-files";

export type UploadStart = {
  /** Null: the server is chosen in the form. */
  clientId: string | null;
  files: readonly File[];
  /** Null: the folder that was open last on the chosen server. */
  folder: string | null;
  /** Says what the upload is for, when another page asks for it. */
  note?: string;
  /** Names in that folder, where they are known. */
  taken?: ReadonlySet<string>;
};

/**
 * Sends files to a server. The form closes when they are on their way; they go
 * on in the background and are listed under Transfers.
 */
export function UploadSheet({
  onClose,
  start,
}: {
  onClose: () => void;
  start: UploadStart | null;
}) {
  return start && <UploadForm onClose={onClose} start={start} />;
}

function UploadForm({
  onClose,
  start,
}: {
  onClose: () => void;
  start: UploadStart;
}) {
  const { privilege } = useConsole();
  const { name: serverName } = useServers();
  const { transfers } = useRemoteBackground();
  const confirm = useConfirm();
  const formatBytes = useByteCountFormatter();
  const [clientId, setClientId] = useState(start.clientId);
  const access = useServerAccess(clientId ?? "");
  const [files, setFiles] = useState<readonly File[]>(start.files);
  const [typedFolder, setFolder] = useState(start.folder);
  const folder =
    typedFolder ?? (clientId && readFilesMemory().folders[clientId]) ?? "";
  const [rename, setRename] = useState<string | null>(null);
  const [existing, setExisting] = useState<ExistingChoice>("skip");
  const [mode, setMode] = useState(formatMode(NEW_FILE_MODE));
  const [owner, setOwner] = useState("");
  const [group, setGroup] = useState("");
  const [ownershipPolicy, setOwnershipPolicy] =
    useState<FileOwnershipPolicy>("fail");
  const [speed, setSpeed] = useState("");
  const [tried, setTried] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const only = files.length === 1 ? files[0] : null;
  const onlyName = rename ?? only?.name ?? "";
  const nameOf = (file: File) => (file === only ? onlyName.trim() : file.name);
  const { kbps: rateLimitKbps, problem: speedProblem } = readSpeedLimit(speed);
  const readable = readMode(mode);
  const problems = {
    folder: pathProblem(folder),
    mode: readable.problem,
    name: only ? nameProblem(onlyName) : null,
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
    start.folder !== null &&
    pathOr(folder) === pathOr(start.folder) &&
    Boolean(start.taken?.has(nameOf(file)));
  const taken = sendable.filter(({ file }) => isTaken(file));

  function add(added: Iterable<File>) {
    setFiles((known) => [...known, ...added]);
  }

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
      existingPolicy: existing,
      group,
      mode: readable.mode,
      owner,
      ownershipPolicy,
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
      onClose();
    };
    if (existing === "skip") {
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

  return (
    <Sheet
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            disabledReason={
              files.length === 0
                ? "Choose files first"
                : sendable.length === 0
                  ? "None of these files can be sent"
                  : !clientId
                    ? "Choose a server first"
                    : access.blocked
            }
            form={FORM_ID}
            type="submit"
            variant="primary"
          >
            {files.length > 1 ? `Upload ${sendable.length} files` : "Upload"}
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={onClose}
      open
      title={
        start.clientId ? `Upload to ${serverName(start.clientId)}` : "Upload files"
      }
    >
      <form
        className="remForm"
        id={FORM_ID}
        noValidate
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event: DragEvent) => {
          event.preventDefault();
          add([...event.dataTransfer.files]);
        }}
        onSubmit={submit}
      >
        {start.note && <Notice>{start.note}</Notice>}
        {!start.clientId && (
          <div className="field">
            <span className="fieldLabel">Server</span>
            <ServerSwitcher
              allowAll={false}
              clientId={clientId}
              onChoose={setClientId}
            />
          </div>
        )}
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
                  isTaken(file) && <span className="muted">exists there</span>
                )}
                <IconButton
                  icon={X}
                  label={`Leave out ${file.name}`}
                  onClick={() =>
                    setFiles((known) => known.filter((_, at) => at !== index))
                  }
                  size="sm"
                />
              </li>
            ))}
          </ul>
        )}
        <div className="btnRow">
          <Button icon={Plus} onClick={() => picker.current?.click()}>
            {files.length > 0 ? "Add files" : "Choose files"}
          </Button>
          <SavedFilesMenu onChoose={(file) => add([file])} />
        </div>
        <Field error={tried ? problems.folder : null} label="To the folder">
          <TextInput
            autoComplete="off"
            code
            onChange={(event) => setFolder(event.target.value)}
            placeholder="/srv"
            value={folder}
          />
        </Field>
        {only && (
          <Field error={tried ? problems.name : null} label="Name there">
            <TextInput
              autoComplete="off"
              code
              onChange={(event) => setRename(event.target.value)}
              value={onlyName}
            />
          </Field>
        )}
        <ExistingFilesChoice onChange={setExisting} value={existing} />
        <Disclosure
          label="Permissions, owner and speed"
          needed={tried && (problems.mode || problems.speed)}
          summary={[
            mode,
            ownerSummary(owner, group),
            speedLimitText(rateLimitKbps),
          ]
            .filter(Boolean)
            .join(", ")}
        >
          <div className="remForm">
            <Field error={tried ? problems.mode : null} label="Permissions">
              <TextInput
                code
                inputMode="numeric"
                onChange={(event) => setMode(event.target.value)}
                value={mode}
              />
            </Field>
            <Field
              hint="A name or a number. Empty: the user the agent runs as."
              label="User"
              optional
            >
              <TextInput
                autoComplete="off"
                code
                onChange={(event) => setOwner(event.target.value)}
                value={owner}
              />
            </Field>
            <Field label="Group" optional>
              <TextInput
                autoComplete="off"
                code
                onChange={(event) => setGroup(event.target.value)}
                value={group}
              />
            </Field>
            {(owner.trim() || group.trim()) && (
              <Field label="If the server does not know them">
                <Select
                  onChange={(event) =>
                    setOwnershipPolicy(event.target.value as FileOwnershipPolicy)
                  }
                  options={[
                    { label: "Do not upload", value: "fail" },
                    { label: "Upload without them", value: "ignore" },
                  ]}
                  value={ownershipPolicy}
                />
              </Field>
            )}
            <Field
              error={tried ? problems.speed : null}
              label="Speed limit"
              optional
            >
              <TextInput
                inputMode="decimal"
                onChange={(event) => setSpeed(event.target.value)}
                unit="Mbps"
                value={speed}
              />
            </Field>
          </div>
        </Disclosure>
      </form>
    </Sheet>
  );
}
