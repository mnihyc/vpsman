import { Upload, X } from "lucide-react";
import { useRef, type DragEvent, type ReactNode } from "react";
import { MAX_CHUNKED_FILE_PUSH_BYTES } from "../../../fileTransfer";
import { useByteCountFormatter } from "../../../panelDisplay";
import type { FileActionPolicy, FileOwnershipPolicy } from "../../../types";
import {
  Button,
  Checkbox,
  Field,
  IconButton,
  Select,
  TextArea,
  TextInput,
} from "../../../ui/controls";
import { Disclosure } from "../../../ui/page";
import { formatMode, ownerSummary } from "../files/fileActions";
import { ExistingFilesChoice, PermissionFields } from "../files/FileDialogs";
import { SavedFilesMenu } from "../transfers/SavedFiles";
import { speedLimitText, readSpeedLimit } from "../transfers/transferChoice";
import {
  isRoot,
  policyChoices,
  sendDestination,
  withPath,
  type ManyFilesForm,
  type ManyFilesProblems,
} from "./manyFilesForm";

type FieldsProps = {
  form: ManyFilesForm;
  onChange: (form: ManyFilesForm) => void;
  /** Only passed once the person tried to run it. */
  problems: ManyFilesProblems;
};

/** The fields of the chosen action, in the order one thinks of them. */
export function ManyFilesFields(props: FieldsProps) {
  const { form, onChange, problems } = props;
  const change = (part: Partial<ManyFilesForm>) => onChange({ ...form, ...part });
  switch (form.action) {
    case "fetch":
      return (
        <>
          <PathField
            {...props}
            hint="Up to 16 MB from each server, and about 150 files of a folder."
            label="File or folder"
            placeholder="/etc/nginx/nginx.conf"
          />
          <LinksField {...props} />
        </>
      );
    case "send":
      return (
        <>
          <FileField {...props} />
          <PathField
            {...props}
            hint={
              form.file && form.path.trim().endsWith("/")
                ? `It becomes ${sendDestination(form)}.`
                : "End it with a slash to keep the name of the file."
            }
            label="Save it as"
            placeholder="/etc/nginx/conf.d/"
          />
          <ExistingFilesChoice
            onChange={(existing) => change({ existing })}
            one
            value={form.existing}
          />
          <SendOptions {...props} />
        </>
      );
    case "write":
      return (
        <>
          <PathField {...props} label="New file" placeholder="/etc/motd" />
          <Field label="Text">
            <TextArea
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              code
              onChange={(event) => change({ content: event.target.value })}
              rows={8}
              value={form.content}
            />
          </Field>
          <ModeField
            mode={form.fileMode}
            onChange={(fileMode) => change({ fileMode })}
          />
          <PolicyField {...props} />
        </>
      );
    case "mkdir":
      return (
        <>
          <PathField {...props} label="Folder" placeholder="/srv/app/data" />
          <Checkbox
            checked={form.recursive}
            label="Create the folders on the way there as well"
            onChange={(recursive) => change({ recursive })}
          />
          <ModeField
            mode={form.folderMode}
            onChange={(folderMode) => change({ folderMode })}
          />
          <PolicyField {...props} />
        </>
      );
    case "copy":
    case "move":
      return (
        <>
          <PathField {...props} label="File or folder" placeholder="/srv/app" />
          <Field
            error={problems.newPath}
            hint={
              form.action === "copy"
                ? "An existing folder gets the copy inside it."
                : "The full new path, with its name."
            }
            label={form.action === "copy" ? "Copy to" : "Move to"}
          >
            <TextInput
              autoComplete="off"
              code
              onChange={(event) => change({ newPath: event.target.value })}
              placeholder="/srv/app.old"
              value={form.newPath}
            />
          </Field>
          <Checks>
            {form.action === "copy" && (
              <Checkbox
                checked={form.recursive}
                hint="Without it, copying a folder fails"
                label="Folders with everything inside"
                onChange={(recursive) => change({ recursive })}
              />
            )}
            <Checkbox
              checked={form.overwrite}
              label="Replace what is there already"
              onChange={(overwrite) => change({ overwrite })}
            />
            {form.action === "copy" && <LinksField {...props} />}
          </Checks>
          <PolicyField {...props} />
        </>
      );
    case "delete":
      return (
        <>
          <PathField
            {...props}
            label="File or folder"
            placeholder="/var/tmp/old"
          />
          <Checkbox
            checked={form.recursive}
            hint="Without it, only an empty folder can be deleted"
            label="Folders with everything inside"
            onChange={(recursive) => change({ recursive })}
          />
          <PolicyField {...props} />
        </>
      );
    case "chmod":
      return (
        <>
          <PathField {...props} label="File or folder" placeholder="/srv/app" />
          <div className="field">
            <span className="fieldLabel">Permissions</span>
            <PermissionFields
              mode={form.fileMode}
              onChange={(fileMode) => change({ fileMode })}
            />
          </div>
          <Checks>
            <InsideField {...props} />
            <LinksField {...props} />
          </Checks>
          <PolicyField {...props} />
        </>
      );
    case "chown":
      return (
        <>
          <PathField {...props} label="File or folder" placeholder="/srv/app" />
          <div className="remSideBySide">
            <OwnerFields
              {...props}
              help="A name or a number. Empty stays as it is."
            />
          </div>
          <InsideField {...props} />
          <PolicyField {...props} />
        </>
      );
  }
}

function Checks({ children }: { children: ReactNode }) {
  return <div className="remChecks">{children}</div>;
}

function PathField({
  form,
  hint,
  label,
  onChange,
  placeholder,
  problems,
}: FieldsProps & { hint?: string; label: string; placeholder: string }) {
  return (
    <>
      <Field error={problems.path} hint={hint} label={label}>
        <TextInput
          autoComplete="off"
          code
          onChange={(event) => onChange(withPath(form, event.target.value))}
          placeholder={placeholder}
          value={form.path}
        />
      </Field>
      {isRoot(form) && (
        <Checkbox
          checked={form.rootAllowed}
          label="Yes, I mean the whole file system"
          onChange={(rootAllowed) => onChange({ ...form, rootAllowed })}
        />
      )}
    </>
  );
}

function FileField({ form, onChange, problems }: FieldsProps) {
  const formatBytes = useByteCountFormatter();
  const picker = useRef<HTMLInputElement>(null);
  const choose = (file: File | undefined) =>
    file && onChange({ ...form, file });
  return (
    <div
      className="field"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event: DragEvent) => {
        event.preventDefault();
        choose(event.dataTransfer.files[0]);
      }}
    >
      <span className="fieldLabel">File</span>
      <input
        aria-label="File to send"
        hidden
        onChange={(event) => {
          choose(event.target.files?.[0]);
          event.target.value = "";
        }}
        ref={picker}
        type="file"
      />
      <div className="btnRow">
        {form.file && (
          <span className="remChosenFile">
            <strong>{form.file.name}</strong>
            <span className="muted num">{formatBytes(form.file.size)}</span>
            <IconButton
              icon={X}
              label={`Do not send ${form.file.name}`}
              onClick={() => onChange({ ...form, file: null })}
              size="sm"
            />
          </span>
        )}
        <Button
          aria-invalid={problems.file ? true : undefined}
          icon={Upload}
          onClick={() => picker.current?.click()}
        >
          {form.file ? "Choose another" : "Choose a file"}
        </Button>
        <SavedFilesMenu onChoose={choose} />
      </div>
      {problems.file && <span className="fieldError">{problems.file}</span>}
      {form.file && form.file.size > MAX_CHUNKED_FILE_PUSH_BYTES && (
        <span className="fieldHint">
          It goes in many small parts, to all servers at the same time. The
          browser tab has to stay open until it is done.
        </span>
      )}
    </div>
  );
}

function SendOptions({ form, onChange, problems }: FieldsProps) {
  const change = (part: Partial<ManyFilesForm>) => onChange({ ...form, ...part });
  return (
    <Disclosure
      daily="upload.options"
      label="Permissions, owner and speed"
      needed={problems.speedLimit || problems.owner}
      summary={[
        formatMode(form.fileMode),
        ownerSummary(form.owner, form.group),
        speedLimitText(readSpeedLimit(form.speedLimit).kbps),
      ]
        .filter(Boolean)
        .join(", ")}
    >
      <div className="remSideBySide">
        <PermissionFields
          mode={form.fileMode}
          onChange={(fileMode) => change({ fileMode })}
        />
        <div className="remForm">
          <OwnerFields
            form={form}
            help="A name or a number. Empty: the agent's user."
            onChange={onChange}
            problems={problems}
          />
          <Field error={problems.speedLimit} label="Speed limit" optional>
            <TextInput
              inputMode="decimal"
              onChange={(event) => change({ speedLimit: event.target.value })}
              unit="Mbps"
              value={form.speedLimit}
            />
          </Field>
        </div>
      </div>
    </Disclosure>
  );
}

function OwnerFields({
  form,
  help,
  onChange,
  problems,
}: FieldsProps & { help: string }) {
  const change = (part: Partial<ManyFilesForm>) => onChange({ ...form, ...part });
  return (
    <>
      <Field error={problems.owner} help={help} label="User">
        <TextInput
          autoComplete="off"
          code
          onChange={(event) => change({ owner: event.target.value })}
          placeholder="www-data"
          value={form.owner}
        />
      </Field>
      <Field label="Group">
        <TextInput
          autoComplete="off"
          code
          onChange={(event) => change({ group: event.target.value })}
          placeholder="www-data"
          value={form.group}
        />
      </Field>
      {(form.owner.trim() || form.group.trim()) && (
        <Field label="Where they do not exist">
          <Select
            onChange={(event) =>
              change({
                ownershipPolicy: event.target.value as FileOwnershipPolicy,
              })
            }
            options={[
              { label: "Count the server as failed", value: "fail" },
              {
                label:
                  form.action === "send"
                    ? "Send the file without them"
                    : "Leave that server out",
                value: "ignore",
              },
            ]}
            value={form.ownershipPolicy}
          />
        </Field>
      )}
    </>
  );
}

function ModeField({
  mode,
  onChange,
}: {
  mode: number;
  onChange: (mode: number) => void;
}) {
  return (
    <Disclosure
      daily="files.permissions"
      label="Permissions"
      summary={formatMode(mode)}
    >
      <PermissionFields mode={mode} onChange={onChange} />
    </Disclosure>
  );
}

function InsideField({ form, onChange }: FieldsProps) {
  return (
    <Checkbox
      checked={form.recursive}
      label="Also everything inside"
      onChange={(recursive) => onChange({ ...form, recursive })}
    />
  );
}

function LinksField({ form, onChange }: FieldsProps) {
  return (
    <Checkbox
      checked={form.followLinks}
      hint="Otherwise a server where the path is a link counts as failed"
      label="Follow symbolic links"
      onChange={(followLinks) => onChange({ ...form, followLinks })}
    />
  );
}

function PolicyField({ form, onChange }: FieldsProps) {
  const choices = policyChoices(form);
  if (!choices) return null;
  return (
    <Field label={choices.label}>
      <Select
        onChange={(event) =>
          onChange({ ...form, policy: event.target.value as FileActionPolicy })
        }
        options={choices.options}
        value={form.policy}
      />
    </Field>
  );
}
