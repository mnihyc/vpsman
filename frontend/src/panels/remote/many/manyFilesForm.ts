import { FILE_BROWSER_ARCHIVE_LIMIT_BYTES } from "../../../fileBrowser";
import { MAX_CHUNKED_FILE_PUSH_BYTES } from "../../../fileTransfer";
import type { Stages } from "../../../runRequest";
import type {
  FileActionPolicy,
  FileExistingPolicy,
  FileOwnershipPolicy,
  JobOperation,
} from "../../../types";
import {
  createFile,
  NEW_FILE_MODE,
  NEW_FOLDER_MODE,
  ownerProblem,
  uploadFile,
} from "../files/fileActions";
import {
  destinationProblem,
  normalizePath,
  pathOr,
  pathProblem,
} from "../files/paths";
import { readSpeedLimit } from "../transfers/transferChoice";

/** What can be done with the same path on many servers at once. */
export type ManyFilesAction =
  | "chmod"
  | "chown"
  | "copy"
  | "delete"
  | "fetch"
  | "mkdir"
  | "move"
  | "send"
  | "write";

/** What is dangerous, or has another meaning for another action. */
type OwnChoices = Pick<
  ManyFilesForm,
  "existing" | "followLinks" | "overwrite" | "policy" | "recursive"
>;

const CAREFUL: OwnChoices = {
  existing: "skip",
  followLinks: false,
  overwrite: false,
  policy: "fail",
  recursive: false,
};

/** Everything the form holds. Only the fields of the chosen action are sent. */
export type ManyFilesForm = {
  action: ManyFilesAction;
  /** Text of a new file. */
  content: string;
  existing: FileExistingPolicy;
  /** What to send. Kept in memory only, like in every browser. */
  file: File | null;
  fileMode: number;
  followLinks: boolean;
  folderMode: number;
  group: string;
  /** For copy and move. */
  newPath: string;
  overwrite: boolean;
  owner: string;
  ownershipPolicy: FileOwnershipPolicy;
  /** What waits for somebody to come back to an action. */
  parked: Partial<Record<ManyFilesAction, OwnChoices>>;
  path: string;
  policy: FileActionPolicy;
  recursive: boolean;
  /** The person said that "/" is meant, for exactly the path "/". */
  rootAllowed: boolean;
  speedLimit: string;
};

/** Everything the page holds until it is sent. */
export type ManyFilesDraft = {
  form: ManyFilesForm;
  /** Selector expression; empty means nothing has been chosen. */
  servers: string;
  staged: boolean;
  stages: Stages;
  timeLimitSecs: number | null;
};

export function emptyManyFilesForm(
  action: ManyFilesAction = "fetch",
): ManyFilesForm {
  return {
    ...CAREFUL,
    action,
    content: "",
    file: null,
    fileMode: NEW_FILE_MODE,
    folderMode: NEW_FOLDER_MODE,
    group: "",
    newPath: "",
    owner: "",
    ownershipPolicy: "fail",
    parked: {},
    path: "",
    rootAllowed: false,
    speedLimit: "",
  };
}

/**
 * Another action keeps everything it can use: the path, the file, the owner.
 * Nothing risky goes along; each action has its own answers to that, which
 * are there again when somebody comes back to it.
 */
export function withAction(
  form: ManyFilesForm,
  action: ManyFilesAction,
): ManyFilesForm {
  if (form.action === action) return form;
  const { existing, followLinks, overwrite, policy, recursive } = form;
  return {
    ...form,
    ...CAREFUL,
    ...form.parked[action],
    action,
    parked: {
      ...form.parked,
      [form.action]: { existing, followLinks, overwrite, policy, recursive },
    },
    rootAllowed: false,
  };
}

/** A new path is a new decision about the root folder. */
export function withPath(form: ManyFilesForm, path: string): ManyFilesForm {
  return { ...form, path, rootAllowed: false };
}

/** A trailing slash means "into this folder", like everywhere in a shell. */
export function sendDestination({
  file,
  path,
}: Pick<ManyFilesForm, "file" | "path">): string {
  const typed = path.trim();
  return file && typed.endsWith("/") ? `${typed}${file.name}` : typed;
}

/* What is missing or wrong --------------------------------------------------- */

export type ManyFilesProblems = Partial<
  Record<"file" | "newPath" | "owner" | "path" | "speedLimit", string>
>;

export function manyFilesProblems(form: ManyFilesForm): ManyFilesProblems {
  const problems: ManyFilesProblems = {};
  const path = form.action === "send" ? sendDestination(form) : form.path;
  const wrongPath = pathProblem(path);
  if (wrongPath) {
    problems.path = wrongPath;
  } else if (isRoot(form) && !form.rootAllowed) {
    problems.path = "This is the whole file system. Say that you mean it.";
  }
  if (form.action === "send" || form.action === "chown") {
    const invalid = ownerProblem(form.owner, form.group);
    if (invalid) problems.owner = invalid;
  }
  switch (form.action) {
    case "send":
      if (!form.file) problems.file = "Choose a file.";
      if (readSpeedLimit(form.speedLimit).problem) {
        problems.speedLimit = readSpeedLimit(form.speedLimit).problem!;
      }
      break;
    case "copy":
    case "move": {
      const wrong = destinationProblem(pathOr(path), form.newPath);
      if (wrong) problems.newPath = wrong;
      break;
    }
    case "chown":
      if (!form.owner.trim() && !form.group.trim()) {
        problems.owner = "Enter a user, a group, or both.";
      }
      break;
    default:
      break;
  }
  return problems;
}

export function isRoot(form: ManyFilesForm): boolean {
  return form.path.trim() !== "" && pathOr(form.path, "") === "/";
}

/**
 * One job carries up to 8 MiB. Anything larger, or anything with a speed
 * limit, goes in many small parts, to all servers at the same time.
 */
export function goesInParts(form: ManyFilesForm): boolean {
  return (
    form.action === "send" &&
    form.file !== null &&
    (form.file.size > MAX_CHUNKED_FILE_PUSH_BYTES ||
      (form.file.size > 0 && readSpeedLimit(form.speedLimit).kbps > 0))
  );
}

/* The job ---------------------------------------------------------------------- */

export async function manyFilesOperation(
  form: ManyFilesForm,
): Promise<JobOperation> {
  const path = normalizePath(form.path);
  const { followLinks, overwrite, policy, recursive } = form;
  switch (form.action) {
    case "fetch":
      return {
        type: "file_download",
        path,
        max_bytes: FILE_BROWSER_ARCHIVE_LIMIT_BYTES,
        follow_symlinks: followLinks,
      };
    case "send":
      if (!form.file) throw new Error("Choose a file.");
      return uploadFile(form.file, sendDestination(form), {
        existingPolicy: form.existing,
        group: form.group,
        mode: form.fileMode,
        owner: form.owner,
        ownershipPolicy: form.ownershipPolicy,
      });
    case "write":
      return createFile({
        content: form.content,
        mode: form.fileMode,
        path,
        policy,
      });
    case "mkdir":
      return {
        type: "file_mkdir",
        path,
        mode: form.folderMode,
        recursive,
        policy,
      };
    case "copy":
      return {
        type: "file_copy",
        path,
        new_path: normalizePath(form.newPath),
        overwrite,
        recursive,
        follow_symlinks: followLinks,
        policy,
      };
    case "move":
      return {
        type: "file_rename",
        path,
        new_path: normalizePath(form.newPath),
        overwrite,
        policy,
      };
    case "delete":
      return { type: "file_delete", path, recursive, policy };
    case "chmod":
      return {
        type: "file_chmod",
        path,
        mode: form.fileMode,
        recursive,
        follow_symlinks: followLinks,
        policy,
      };
    case "chown":
      return {
        type: "file_chown",
        path,
        owner: form.owner.trim() || null,
        group: form.group.trim() || null,
        recursive,
        ownership_policy: form.ownershipPolicy,
        policy,
      };
  }
}

/**
 * What to do when a server is not as expected, in the words of the action.
 * The agent treats some of the three answers alike; those are offered once.
 */
export function policyChoices(form: ManyFilesForm): {
  label: string;
  options: { label: string; value: FileActionPolicy }[];
} | null {
  const failed = { label: "Count the server as failed", value: "fail" } as const;
  const skipped = { label: "Leave that server out", value: "ignore" } as const;
  switch (form.action) {
    case "write":
      return {
        label: "If the file exists already",
        options: [
          failed,
          { label: "Accept it when it has the same text", value: "ensure" },
          { label: "Leave it as it is", value: "ignore" },
        ],
      };
    case "mkdir":
      return {
        label: "If the folder exists already",
        options: [failed, { label: "Accept it", value: "ensure" }],
      };
    case "delete":
      return {
        label: "If it is not there",
        options: [failed, { label: "Accept it", value: "ensure" }],
      };
    case "chmod":
    case "chown":
      return { label: "If it is not there", options: [failed, skipped] };
    case "copy":
    case "move":
      return {
        label: form.overwrite
          ? "If there is nothing to take"
          : "If there is nothing to take, or the new place is taken",
        options: [
          failed,
          { label: "Accept it when it is done already", value: "ensure" },
          skipped,
        ],
      };
    default:
      return null;
  }
}
