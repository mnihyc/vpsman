import type { FileOperationStatus } from "../../../fileBrowser";
import { serverCount } from "../../../runTargets";
import type { JobOperation } from "../../../types";
import type { Tone } from "../../../ui/display";
import { formatMode, modeText } from "../files/fileActions";
import { fileErrorText, isMissing } from "../files/fileErrors";
import { pathName } from "../files/paths";
import type { ManyFilesAction } from "./manyFilesForm";

export const ACTION_LABELS: Record<ManyFilesAction, string> = {
  chmod: "Change permissions",
  chown: "Change owner",
  copy: "Copy",
  delete: "Delete",
  fetch: "Collect and compare",
  mkdir: "Create a folder",
  move: "Move or rename",
  send: "Send a file",
  write: "Write a text file",
};

export type ManyFilesWords = {
  confirmLabel: string;
  /** What happens on each server, one sentence per line. */
  effects: string[];
  title: string;
};

/** The question before a change, its button, and what it does there. */
export function manyFilesWords(
  operation: JobOperation,
  servers: number,
  formatBytes: (bytes: number) => string,
): ManyFilesWords {
  const on = `on ${serverCount(servers)}`;
  switch (operation.type) {
    case "file_push":
    case "file_push_chunked":
      return ask(`Send ${pathName(operation.path)} to ${serverCount(servers)}`, [
        `It is saved as ${operation.path}, ${formatBytes(operation.size_bytes)}, ${rights(operation.mode)}.`,
        operation.existing_policy === "replace"
          ? "Where such a file exists it is replaced, and what is in it now is lost."
          : "Where such a file exists it is left as it is.",
        ownerText(operation.owner, operation.group),
        ownerText(operation.owner, operation.group) &&
          (operation.ownership_policy === "ignore"
            ? "Servers that do not know this user or group get the file without it."
            : "Servers that do not know this user or group do not get the file."),
      ]);
    case "file_write_text":
      return ask(`Create ${pathName(operation.path)} ${on}`, [
        `A new file ${operation.path}, ${formatBytes(operation.size_bytes)}, ${rights(operation.mode)}.`,
        operation.policy === "ignore"
          ? "Where it exists already it is left as it is."
          : operation.policy === "ensure"
            ? "Where it exists with another text, the server counts as failed. Nothing is replaced."
            : "Where it exists already, the server counts as failed. Nothing is replaced.",
      ]);
    case "file_mkdir":
      return ask(`Create the folder ${pathName(operation.path)} ${on}`, [
        `${operation.path}, ${rights(operation.mode)}.`,
        operation.recursive
          ? "Folders on the way there are created as well."
          : "The folder around it has to exist.",
      ]);
    case "file_copy":
      return ask(`Copy ${pathName(operation.path)} ${on}`, [
        `${operation.path} is copied to ${operation.new_path}${operation.recursive ? ", with everything inside if it is a folder" : ""}.`,
        operation.overwrite
          ? "Files that are there already are replaced, folders are merged."
          : "Nothing that is there already is replaced.",
      ]);
    case "file_rename":
      return ask(`Move ${pathName(operation.path)} ${on}`, [
        `${operation.path} becomes ${operation.new_path}.`,
        operation.overwrite
          ? "What is there already is replaced and lost."
          : "Nothing that is there already is replaced.",
      ]);
    case "file_delete":
      return ask(`Delete ${pathName(operation.path)} ${on}`, [
        operation.recursive
          ? `${operation.path} is deleted, with everything inside if it is a folder.`
          : `${operation.path} is deleted. A folder has to be empty.`,
        "This cannot be undone.",
      ]);
    case "file_chmod":
      return ask(`Change permissions of ${pathName(operation.path)} ${on}`, [
        `${operation.path} gets ${rights(operation.mode)}.`,
        operation.recursive && "Everything inside gets the same permissions.",
      ]);
    case "file_chown":
      return ask(`Change the owner of ${pathName(operation.path)} ${on}`, [
        ownerText(operation.owner, operation.group),
        operation.recursive && "Everything inside gets the same owner.",
        operation.ownership_policy === "ignore"
          ? "Servers that do not know this user or group are left as they are."
          : "Servers that do not know this user or group count as failed.",
      ]);
    default:
      return ask(`Run ${on}`, []);
  }
}

function ask(
  action: string,
  effects: Array<false | string | null | undefined>,
): ManyFilesWords {
  return {
    confirmLabel: action,
    effects: effects.filter((line): line is string => Boolean(line)),
    title: `${action}?`,
  };
}

function rights(mode: number): string {
  return `permissions ${formatMode(mode)} (${modeText(mode)})`;
}

function ownerText(
  owner: string | null | undefined,
  group: string | null | undefined,
): string | null {
  if (owner && group) return `It belongs to user ${owner} and group ${group}.`;
  if (owner) return `It belongs to user ${owner}.`;
  return group ? `It belongs to group ${group}.` : null;
}

/* What became of it ------------------------------------------------------------ */

export type FileOutcome = {
  label: string;
  reason: string | null;
  tone: Tone;
};

/** One server's own answer. The agent also reports success for a skipped file. */
export function fileOutcome(status: FileOperationStatus): FileOutcome {
  if (status.status === "skipped") {
    return { label: "Left out", reason: skipReason(status), tone: "warn" };
  }
  const ok = (label: string): FileOutcome => ({
    label,
    reason:
      status.ownership_status === "skipped"
        ? "Without the owner, which does not exist there"
        : null,
    tone: "ok",
  });
  if (status.status === "unchanged") return ok("Was so already");
  switch (status.type) {
    case "file_download":
    case "file_archive_tar":
      return ok("Collected");
    case "file_push":
    case "file_push_chunked":
      return ok("Sent");
    case "file_write_text":
    case "file_mkdir":
      return ok("Created");
    case "file_copy":
      return ok("Copied");
    case "file_rename":
      return ok("Moved");
    case "file_delete":
      return ok("Deleted");
    default:
      return ok("Changed");
  }
}

function skipReason({ reason, type }: FileOperationStatus): string {
  switch (reason) {
    case "destination_exists":
      return type === "file_copy" || type === "file_rename"
        ? "The new place was taken"
        : "The file existed and was left as it was";
    case "missing":
      return "It was not there";
    case "missing_owner_or_group":
      return "This user or group does not exist there";
    default:
      return "It was left as it was";
  }
}

/** Why a server failed, from the agent's message where there is one. */
export function failureText(message: string | null, status: string): string {
  if (
    ["agent_timeout", "control_timeout"].includes(status) ||
    /timed out/i.test(message ?? "")
  ) {
    return "It did not finish in time. A folder with very many files does not arrive either.";
  }
  if (!message) return "";
  return isMissing(message) ? "It is not there." : fileErrorText(message);
}
