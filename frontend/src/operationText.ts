import { jobTypeLabel, sentence } from "./jobLabels";
import type { JobOperation, JsonValue } from "./types";

/**
 * How one operation reads: a one-line title for pages and lists, and the exact
 * text that was submitted. The title is a label; only `exactRequest` may be
 * presented as what the agent received.
 */

/* Command lines -------------------------------------------------------------- */

/** Arguments as one line that parses back into the same arguments. */
export function commandLine(argv: readonly string[]): string {
  return argv.map(quoteArgument).join(" ");
}

function quoteArgument(value: string): string {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/* Titles ------------------------------------------------------------------------ */

/** A few words that identify a job, such as "systemctl reload nginx". */
export function operationTitle(operation: JobOperation): string {
  switch (operation.type) {
    case "shell":
      return firstLine(commandLine(operation.argv)) || jobTypeLabel("shell_argv");
    case "shell_script":
      return scriptTitle(operation.script) || jobTypeLabel("shell_script");
    case "backup":
      return named("Backup", listed([
        ...operation.paths,
        ...(operation.include_config ? ["agent settings"] : []),
      ]));
    case "agent_update_check":
      if (operation.activate === false) return "Download agent update";
      return operation.restart_agent === false ? "Update agent without restarting" : "Update and restart agent";
    case "agent_update_activate":
      return operation.restart_agent ? "Switch and restart agent" : "Switch agent without restarting";
    case "service_action":
      return `${sentence(operation.action.replace(/_/g, " "))} ${operation.service}`;
    case "process_status":
      return named("Read process state", operation.name);
    default:
      return named(jobTypeLabel(operation.type), subjectOf(operation));
  }
}

/** The thing an operation is about, when it has one people would recognize. */
function subjectOf(operation: JobOperation): string | null {
  if ("path" in operation) return operation.path;
  if ("name" in operation) return operation.name;
  if ("service" in operation) return operation.service;
  if ("plan" in operation) return operation.plan.name;
  return null;
}

function named(label: string, subject: string | null): string {
  return subject ? `${label} ${subject}` : label;
}

function listed(values: string[]): string | null {
  if (values.length === 0) return null;
  const rest = values.length - 2;
  return rest > 0
    ? `${values.slice(0, 2).join(", ")} and ${rest} more`
    : values.join(", ");
}

/** The first line that does something, not "#!/bin/sh" or "set -eu". */
function scriptTitle(script: string): string {
  const lines = script
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const telling = lines.find(
    (line) => !line.startsWith("#") && !/^set\s+[-+]/.test(line),
  );
  return telling ?? lines[0] ?? "";
}

function firstLine(text: string): string {
  return text.split(/\r\n|\r|\n/, 1)[0].trim();
}

/* The exact request ---------------------------------------------------------------- */

export type ExactRequest = {
  copyLabel: string;
  label: string;
  text: string;
};

/**
 * What was submitted, unchanged: the argument list as JSON, the script itself,
 * or the operation as JSON. Arguments are never joined into a command line
 * here, because that would hide where one ends and the next begins.
 */
export function exactRequest(
  operation: JobOperation | JsonValue,
): ExactRequest {
  if (isRecord(operation)) {
    if (operation.type === "shell" && Array.isArray(operation.argv)) {
      return {
        copyLabel: "Copy arguments",
        label: operation.pty ? "Arguments, run in a terminal" : "Arguments",
        text: JSON.stringify(operation.argv),
      };
    }
    if (
      operation.type === "shell_script" &&
      typeof operation.script === "string"
    ) {
      return {
        copyLabel: "Copy script",
        label: "Script",
        text: operation.script,
      };
    }
  }
  let shortened = false;
  const text = JSON.stringify(
    operation,
    (key, value: unknown) => {
      if (!FILE_CONTENT_KEYS.has(key) || typeof value !== "string") return value;
      if (value.length <= 200) return value;
      shortened = true;
      return `(${value.length.toLocaleString("en")} characters of file content)`;
    },
    2,
  );
  return {
    copyLabel: "Copy request",
    label: shortened ? "Request, without the file itself" : "Request",
    text,
  };
}

/** Whole files travel inside these; size and SHA-256 stand beside them. */
const FILE_CONTENT_KEYS = new Set(["content_base64", "data_base64"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads a stored request back. Null when the API kept none, or when it is of
 * a kind this console does not know.
 */
export function storedOperation(
  operation: JsonValue | null | undefined,
): JobOperation | null {
  return isRecord(operation) && typeof operation.type === "string"
    ? (operation as unknown as JobOperation)
    : null;
}

/* Reading many requests ---------------------------------------------------------------- */

const TITLE_FROM_REQUEST = new Set([
  "agent_update",
  "agent_update_activate",
  "agent_update_check",
  "agent_update_rollback",
  "backup",
  "file_archive_tar",
  "file_chmod",
  "file_chown",
  "file_copy",
  "file_delete",
  "file_download",
  "file_list_dir",
  "file_mkdir",
  "file_pull",
  "file_read_text",
  "file_rename",
  "file_stat",
  "process_logs",
  "process_restart",
  "process_start",
  "process_status",
  "process_stop",
  "service_action",
  "service_logs",
  "shell_argv",
  "shell_pty",
  "shell_script",
]);

/**
 * Whether the stored request adds something to the title and is small. Sent
 * files are part of their request, so those are never read just for a title.
 */
export function titleNeedsRequest(baseJobType: string): boolean {
  return TITLE_FROM_REQUEST.has(baseJobType);
}
