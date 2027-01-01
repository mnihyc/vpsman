import { useId, useState, type FormEvent, type ReactNode } from "react";
import type { FileBrowserEntry } from "../../../fileBrowser";
import {
  Button,
  Checkbox,
  Field,
  Segmented,
  TextInput,
} from "../../../ui/controls";
import { Notice } from "../../../ui/display";
import { Dialog } from "../../../ui/overlays";
import { Disclosure } from "../../../ui/page";
import { counted } from "../text";
import {
  formatMode,
  hasPermission,
  NEW_FILE_MODE,
  NEW_FOLDER_MODE,
  readMode,
  withPermission,
  type PermissionClass,
  type PermissionRight,
} from "./fileActions";
import {
  destinationProblem,
  joinPath,
  nameProblem,
  parentPath,
  pathProblem,
} from "./paths";

/**
 * The small forms of the Files tool. Each is one step: what it does is in the
 * form, and its button does it.
 */

function FormDialog({
  action,
  children,
  disabled,
  onClose,
  onSubmit,
  title,
}: {
  action: string;
  children: ReactNode;
  disabled?: boolean;
  onClose: () => void;
  onSubmit: () => void;
  title: string;
}) {
  const form = useId();
  return (
    <Dialog
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button disabled={disabled} form={form} type="submit" variant="primary">
            {action}
          </Button>
        </>
      }
      keepOnOutsideClick
      onClose={onClose}
      open
      title={title}
    >
      <form
        className="remForm"
        id={form}
        noValidate
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        {children}
      </form>
    </Dialog>
  );
}

/** "Something like this is there already", before the server has to say so. */
function takenProblem(name: string, taken: ReadonlySet<string>): string | null {
  return taken.has(name.trim())
    ? "Something with this name already exists here."
    : null;
}

export function NewItemDialog({
  folder,
  kind,
  onClose,
  onCreate,
  taken,
}: {
  folder: string;
  kind: "file" | "folder";
  onClose: () => void;
  onCreate: (item: { mode: number; path: string; withParents: boolean }) => void;
  taken: ReadonlySet<string>;
}) {
  const isFile = kind === "file";
  const [name, setName] = useState("");
  const [mode, setMode] = useState(isFile ? NEW_FILE_MODE : NEW_FOLDER_MODE);
  const [tried, setTried] = useState(false);
  // Several folders can be made at once: "2026/december".
  const nested = !isFile && name.trim().replace(/^\/+|\/+$/g, "").includes("/");
  const problem = nested
    ? pathProblem(`${folder}/${name.trim()}`)
    : (nameProblem(name) ?? takenProblem(name, taken));
  return (
    <FormDialog
      action={isFile ? "Create file" : "Create folder"}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (problem) return;
        onCreate({ mode, path: joinPath(folder, name), withParents: nested });
      }}
      title={isFile ? `New file in ${folder}` : `New folder in ${folder}`}
    >
      <Field error={tried ? problem : null} label="Name">
        <TextInput
          autoComplete="off"
          code
          onChange={(event) => setName(event.target.value)}
          value={name}
        />
      </Field>
      <Disclosure
        daily="files.permissions"
        label="Permissions"
        summary={formatMode(mode)}
      >
        <PermissionFields mode={mode} onChange={setMode} />
      </Disclosure>
    </FormDialog>
  );
}

export function RenameItemDialog({
  entry,
  onClose,
  onRename,
  taken,
}: {
  entry: FileBrowserEntry;
  onClose: () => void;
  onRename: (path: string) => void;
  taken: ReadonlySet<string>;
}) {
  const [name, setName] = useState(entry.name);
  const [tried, setTried] = useState(false);
  const unchanged = name.trim() === entry.name;
  const problem = nameProblem(name) ?? takenProblem(name, taken);
  return (
    <FormDialog
      action="Rename"
      disabled={unchanged}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!problem) onRename(joinPath(parentPath(entry.path), name));
      }}
      title={`Rename ${entry.name}`}
    >
      <Field error={tried && !unchanged ? problem : null} label="New name">
        <TextInput
          autoComplete="off"
          code
          onChange={(event) => setName(event.target.value)}
          onFocus={(event) => {
            // The ending usually stays.
            const dot = entry.is_dir ? -1 : entry.name.lastIndexOf(".");
            event.target.setSelectionRange(
              0,
              dot > 0 ? dot : entry.name.length,
            );
          }}
          value={name}
        />
      </Field>
    </FormDialog>
  );
}

/** Moves or copies to a folder; a single item can get a new name on the way. */
export function PlaceItemsDialog({
  entries,
  folders,
  intent,
  onClose,
  onPlace,
}: {
  entries: readonly FileBrowserEntry[];
  /** Folders that are known, as suggestions. */
  folders: readonly string[];
  intent: "copy" | "move";
  onClose: () => void;
  onPlace: (places: Array<{ entry: FileBrowserEntry; path: string }>) => void;
}) {
  const single = entries.length === 1 ? entries[0] : null;
  const [folder, setFolder] = useState(() => parentPath(entries[0].path));
  const [name, setName] = useState(single?.name ?? "");
  const [tried, setTried] = useState(false);
  const suggestions = useId();
  const verb = intent === "copy" ? "Copy" : "Move";
  const what = single ? single.name : counted(entries.length, "item");
  const folderProblem = pathProblem(folder);
  const badName = single ? nameProblem(name) : null;
  const places =
    folderProblem || badName
      ? []
      : entries.map((entry) => ({
          entry,
          path: joinPath(folder, single ? name : entry.name),
        }));
  const refused = places
    .map(({ entry, path }) => destinationProblem(entry.path, path))
    .find(Boolean);
  return (
    <FormDialog
      action={`${verb} ${single ? "" : `${entries.length} items`}`.trim()}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!folderProblem && !badName && !refused) onPlace(places);
      }}
      title={`${verb} ${what}`}
    >
      <Field
        error={tried ? (folderProblem ?? refused) : null}
        label="To the folder"
      >
        <TextInput
          autoComplete="off"
          code
          list={suggestions}
          onChange={(event) => setFolder(event.target.value)}
          onFocus={(event) => event.target.select()}
          value={folder}
        />
      </Field>
      <datalist id={suggestions}>
        {folders.map((path) => (
          <option key={path} value={path} />
        ))}
      </datalist>
      {single && (
        <Field error={tried ? badName : null} label="Name there">
          <TextInput
            autoComplete="off"
            code
            onChange={(event) => setName(event.target.value)}
            value={name}
          />
        </Field>
      )}
    </FormDialog>
  );
}

const PEOPLE: ReadonlyArray<readonly [PermissionClass, string]> = [
  ["owner", "Owner"],
  ["group", "Group"],
  ["others", "Everybody else"],
];
const RIGHTS: ReadonlyArray<readonly [PermissionRight, string]> = [
  ["read", "Read"],
  ["write", "Write"],
  ["execute", "Run or enter"],
];

/** Boxes for people who think in words, the number for those who know it. */
export function PermissionFields({
  mode,
  onChange,
}: {
  mode: number;
  onChange: (mode: number) => void;
}) {
  const [text, setText] = useState(formatMode(mode));
  const read = readMode(text);
  return (
    <div className="remForm">
      <table className="remModes">
        <thead>
          <tr>
            <td />
            {RIGHTS.map(([right, label]) => (
              <th key={right} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {PEOPLE.map(([who, person]) => (
            <tr key={who}>
              <th scope="row">{person}</th>
              {RIGHTS.map(([right, label]) => (
                <td key={right}>
                  <label>
                    <input
                      aria-label={`${person}: ${label}`}
                      checked={hasPermission(mode, who, right)}
                      onChange={(event) => {
                        const next = withPermission(
                          mode,
                          who,
                          right,
                          event.target.checked,
                        );
                        setText(formatMode(next));
                        onChange(next);
                      }}
                      type="checkbox"
                    />
                  </label>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <Field error={read.problem} label="As a number">
        <TextInput
          code
          inputMode="numeric"
          onChange={(event) => {
            setText(event.target.value);
            const next = readMode(event.target.value);
            if (next.mode !== null) onChange(next.mode);
          }}
          value={text}
        />
      </Field>
    </div>
  );
}

const WITH_CONTENTS_LABEL = "Also everything inside";

export function PermissionsDialog({
  entries,
  onChange,
  onClose,
}: {
  entries: readonly FileBrowserEntry[];
  onChange: (mode: number, recursive: boolean) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState(entries[0].mode);
  const [recursive, setRecursive] = useState(false);
  const differ = entries.some((entry) => entry.mode !== entries[0].mode);
  const links = entries.some((entry) => entry.is_symlink);
  return (
    <FormDialog
      action="Change permissions"
      onClose={onClose}
      onSubmit={() => onChange(mode, recursive)}
      title={`Permissions of ${entries.length === 1 ? entries[0].name : counted(entries.length, "item")}`}
    >
      {differ && (
        <Notice>They differ now. All of them get what is chosen here.</Notice>
      )}
      <PermissionFields mode={mode} onChange={setMode} />
      {entries.some((entry) => entry.is_dir) && (
        <Checkbox
          checked={recursive}
          hint="Files inside get the same permissions as folders."
          label={WITH_CONTENTS_LABEL}
          onChange={setRecursive}
        />
      )}
      {links && (
        <p className="muted">
          For a link, the file it points to is changed.
        </p>
      )}
    </FormDialog>
  );
}

export function OwnerDialog({
  entries,
  onChange,
  onClose,
}: {
  entries: readonly FileBrowserEntry[];
  onChange: (owner: string, group: string, recursive: boolean) => void;
  onClose: () => void;
}) {
  const [owner, setOwner] = useState("");
  const [group, setGroup] = useState("");
  const [recursive, setRecursive] = useState(false);
  const [tried, setTried] = useState(false);
  const missing = !owner.trim() && !group.trim();
  const only = entries.length === 1 ? entries[0] : null;
  return (
    <FormDialog
      action="Change owner"
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!missing) onChange(owner, group, recursive);
      }}
      title={`Owner of ${only ? only.name : counted(entries.length, "item")}`}
    >
      <Field
        error={tried && missing ? "Enter a user, a group, or both." : null}
        hint="A name or a number. Empty stays as it is."
        label="User"
      >
        <TextInput
          autoComplete="off"
          code
          onChange={(event) => setOwner(event.target.value)}
          placeholder={only ? String(only.uid) : "www-data"}
          value={owner}
        />
      </Field>
      <Field label="Group">
        <TextInput
          autoComplete="off"
          code
          onChange={(event) => setGroup(event.target.value)}
          placeholder={only ? String(only.gid) : "www-data"}
          value={group}
        />
      </Field>
      {entries.some((entry) => entry.is_dir) && (
        <Checkbox
          checked={recursive}
          label={WITH_CONTENTS_LABEL}
          onChange={setRecursive}
        />
      )}
    </FormDialog>
  );
}

export type ExistingChoice = "replace" | "skip";

/** What to do with files that are there already. Used wherever files arrive. */
export function ExistingFilesChoice({
  onChange,
  one = false,
  value,
}: {
  onChange: (choice: ExistingChoice) => void;
  /** A single file, so "it" instead of "them". */
  one?: boolean;
  value: ExistingChoice;
}) {
  const which = one ? "it" : "them";
  const label = one ? "If the file exists already" : "Files that exist already";
  return (
    <div className="field">
      <span className="fieldLabel">{label}</span>
      <Segmented
        label={label}
        onChange={onChange}
        options={[
          { label: `Keep ${which}`, value: "skip" },
          { label: `Replace ${which}`, value: "replace" },
        ]}
        value={value}
      />
    </div>
  );
}
