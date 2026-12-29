import { useConfirm } from "../../../console/confirm";
import type { FileBrowserEntry } from "../../../fileBrowser";
import { toast } from "../../../ui/display";
import { counted } from "../text";
import {
  changeOwner,
  changePermissions,
  copyTo,
  createFile,
  createFolder,
  deleteItem,
  moveTo,
  pastePlan,
  type FileClipboard,
} from "./fileActions";
import { withEntry, withoutEntry } from "./listing";
import { parentPath, pathName } from "./paths";
import { useFileChanges } from "./useFileChanges";
import type { useFolders } from "./useFolders";

/**
 * Everything that changes files, and what each change does to the lists that
 * are on screen. What cannot be taken back asks first.
 */
export function useFolderChanges({
  clientId,
  folders: { folders, load, update },
  path,
  serverName,
}: {
  clientId: string;
  folders: ReturnType<typeof useFolders>;
  /** The open folder. */
  path: string;
  serverName: string;
}) {
  const confirm = useConfirm();
  const changes = useFileChanges(clientId);

  const refresh = (...paths: string[]) => {
    for (const known of new Set(paths)) {
      if (known === path || folders.has(known)) void load(known);
    }
  };

  async function create(
    kind: "file" | "folder",
    item: { mode: number; path: string; withParents: boolean },
  ): Promise<boolean> {
    const name = pathName(item.path);
    const done = await changes.run({
      changes: [
        {
          name,
          operation:
            kind === "file"
              ? await createFile({ ...item, content: "", policy: "fail" })
              : createFolder(item),
        },
      ],
      doing: "Creating",
      done: () => `Created ${name}`,
      onChanged: (_change, status) => {
        const { metadata } = status ?? {};
        if (metadata) {
          update(parentPath(item.path), (known) =>
            withEntry(known, { ...metadata, name, path: item.path }),
          );
        }
      },
      reason: `to create ${name} on ${serverName}`,
    });
    // Only the first of several new folders is known from the answer.
    if (done && item.withParents) refresh(path);
    return done;
  }

  function rename(entry: FileBrowserEntry, to: string) {
    return changes.run({
      changes: [{ name: entry.name, operation: moveTo(entry.path, to) }],
      doing: "Renaming",
      done: () => `Renamed ${entry.name}`,
      onChanged: () =>
        update(parentPath(entry.path), (known) =>
          withEntry(withoutEntry(known, entry.path), {
            ...entry,
            name: pathName(to),
            path: to,
          }),
        ),
      reason: `to rename ${entry.name} on ${serverName}`,
    });
  }

  async function place(
    intent: "copy" | "move",
    places: ReadonlyArray<{ entry: FileBrowserEntry; path: string }>,
  ) {
    const copying = intent === "copy";
    await changes.run({
      changes: places.map(({ entry, path: to }) => ({
        name: entry.name,
        operation: copying
          ? copyTo(entry.path, to, entry.is_symlink)
          : moveTo(entry.path, to),
      })),
      doing: copying ? "Copying" : "Moving",
      done: (count) =>
        `${copying ? "Copied" : "Moved"} ${counted(count, "item")}`,
      onChanged: ({ operation }) => {
        if (!copying && "path" in operation) {
          const from = operation.path;
          update(parentPath(from), (known) => withoutEntry(known, from));
        }
      },
      reason: `to ${intent} files on ${serverName}`,
    });
    refresh(...places.map(({ path: to }) => parentPath(to)));
  }

  /** Copies or moves what was held into the open folder. */
  async function paste(clipboard: FileClipboard) {
    const plan = pastePlan(clipboard, path);
    if (plan.refused.length > 0) {
      const [first] = plan.refused;
      toast({
        detail: `${first.name}: ${first.reason}.`,
        title: `${counted(plan.refused.length, "item")} left out`,
        tone: "warn",
      });
    }
    if (plan.operations.length === 0) return;
    const byPath = new Map(clipboard.items.map((item) => [item.path, item]));
    await place(
      clipboard.intent,
      plan.operations.flatMap((operation) => {
        const entry = byPath.get(operation.path);
        return entry && "new_path" in operation
          ? [{ entry, path: operation.new_path }]
          : [];
      }),
    );
  }

  /** False when the person changed their mind. */
  async function remove(items: readonly FileBrowserEntry[]): Promise<boolean> {
    const only = items.length === 1 ? items[0] : null;
    const withContents = items.some((entry) => entry.is_dir);
    const what = only ? only.name : counted(items.length, "item");
    const agreed = await confirm({
      confirmLabel: `Delete ${only ? only.name : what}`,
      detail: `${withContents ? "Folders go with everything inside. " : ""}This cannot be undone.`,
      items: only
        ? []
        : items.slice(0, 8).map((entry) => ({
            label: entry.is_dir ? "Folder" : "File",
            value: entry.name,
          })),
      run: () => undefined,
      title: `Delete ${what} on ${serverName}?`,
      tone: "danger",
    });
    if (!agreed) return false;
    void changes.run({
      changes: items.map((entry) => ({
        name: entry.name,
        operation: deleteItem(entry.path, entry.is_dir),
      })),
      doing: "Deleting",
      done: (count) => `Deleted ${counted(count, "item")}`,
      onChanged: ({ operation }) => {
        if (!("path" in operation)) return;
        const gone = operation.path;
        update(parentPath(gone), (known) => withoutEntry(known, gone));
      },
      reason: `to delete files on ${serverName}`,
    });
    return true;
  }

  /** Changing a whole tree cannot be undone by hand, so it asks once more. */
  async function agreeForAll(
    what: string,
    items: readonly FileBrowserEntry[],
  ): Promise<boolean> {
    return confirm({
      confirmLabel: `Change everything`,
      detail: "Every file and folder inside is changed, at any depth.",
      run: () => undefined,
      title: `Change the ${what} of everything in ${items.length === 1 ? items[0].name : counted(items.length, "item")}?`,
      tone: "danger",
    });
  }

  async function setPermissions(
    items: readonly FileBrowserEntry[],
    mode: number,
    recursive: boolean,
  ) {
    if (recursive && !(await agreeForAll("permissions", items))) return;
    await changes.run({
      changes: items.map((entry) => ({
        name: entry.name,
        operation: changePermissions({
          isLink: entry.is_symlink,
          mode,
          path: entry.path,
          recursive: recursive && entry.is_dir,
        }),
      })),
      doing: "Changing permissions",
      done: (count) => `Changed permissions of ${counted(count, "item")}`,
      onChanged: ({ operation }) => {
        const entry = items.find(
          (item) => "path" in operation && item.path === operation.path,
        );
        if (entry && !entry.is_symlink) {
          update(parentPath(entry.path), (known) =>
            withEntry(known, { ...entry, mode }),
          );
        }
      },
      reason: `to change permissions on ${serverName}`,
    });
  }

  async function setOwner(
    items: readonly FileBrowserEntry[],
    owner: string,
    group: string,
    recursive: boolean,
  ) {
    if (recursive && !(await agreeForAll("owner", items))) return;
    await changes.run({
      changes: items.map((entry) => ({
        name: entry.name,
        operation: changeOwner({
          group,
          owner,
          path: entry.path,
          recursive: recursive && entry.is_dir,
        }),
      })),
      doing: "Changing the owner",
      done: (count) => `Changed the owner of ${counted(count, "item")}`,
      onChanged: () => undefined,
      reason: `to change owners on ${serverName}`,
    });
    // Names were sent, the list shows numbers: only the server knows them.
    refresh(...items.map((entry) => parentPath(entry.path)));
  }

  return {
    clearProblem: changes.clearProblem,
    /** A folder with links can only be copied together with their targets. */
    copyLinkedFiles: () =>
      changes.problem
        ? changes.run({
            ...changes.problem.request,
            changes: changes.problem.failed.map(({ name, operation }) => ({
              name,
              operation:
                operation.type === "file_copy"
                  ? { ...operation, follow_symlinks: true }
                  : operation,
            })),
          })
        : Promise.resolve(false),
    create,
    paste,
    place,
    problem: changes.problem,
    remove,
    rename,
    retry: changes.retry,
    running: changes.running,
    setOwner,
    setPermissions,
  };
}

export type FolderChanges = ReturnType<typeof useFolderChanges>;
