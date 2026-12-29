import { DEFAULT_UPDATE_VERSION_URL } from "../../jobDispatchPreset";
import { DEFAULT_MAX_JOB_TIMEOUT_SECS } from "../../jobMaxTimeout";
import { commandLine } from "../../operationText";
import { parseCommandArgv } from "../../privilege";
import type { JobOperation } from "../../types";

/**
 * The "what" of the Run page: one group of fields per kind of job, what is
 * wrong with them, and the operation they stand for in both directions.
 */

export type RunKind =
  | "agent-check"
  | "agent-install"
  | "agent-roll-back"
  | "agent-switch"
  | "backup"
  | "command"
  | "managed-process"
  | "processes"
  | "read-file"
  | "script"
  | "users"
  | "vnstat";

export type ProcessAction = "logs" | "restart" | "start" | "status" | "stop";

type ProcessStart = Extract<JobOperation, { type: "process_start" }>;

export type RunForm = {
  agentCheck: { activate: boolean; manifestUrl: string; restart: boolean };
  agentInstall: { sha256: string; url: string };
  agentRollBack: { sha256: string };
  agentSwitch: { restart: boolean; sha256: string };
  backup: {
    agentSettings: boolean;
    followLinks: boolean;
    paths: string;
    skipMissing: boolean;
  };
  command: { terminal: boolean; text: string };
  file: { followLinks: boolean; path: string };
  kind: RunKind;
  process: {
    action: ProcessAction;
    command: string;
    directory: string;
    environment: string;
    logBytes: number | null;
    name: string;
    /** Set where processes are managed; Run keeps them as they are. */
    policy: Pick<ProcessStart, "limits" | "policy">;
  };
  processLimit: number | null;
  script: string;
  vnstat: { interfaces: string; since: string };
};

export function emptyRunForm(now = new Date()): RunForm {
  return {
    agentCheck: {
      activate: true,
      manifestUrl: DEFAULT_UPDATE_VERSION_URL,
      restart: true,
    },
    agentInstall: { sha256: "", url: "" },
    agentRollBack: { sha256: "" },
    agentSwitch: { restart: false, sha256: "" },
    backup: {
      agentSettings: true,
      followLinks: false,
      paths: "/etc/hostname",
      skipMissing: false,
    },
    command: { terminal: false, text: "" },
    file: { followLinks: false, path: "" },
    kind: "command",
    process: {
      action: "status",
      command: "",
      directory: "",
      environment: "",
      logBytes: 65_536,
      name: "",
      policy: {},
    },
    processLimit: 50,
    script: "",
    vnstat: {
      interfaces: "e*",
      since: `${now.toISOString().slice(0, 7)}-01`,
    },
  };
}

/** The time limit a kind starts with, in seconds. */
export function usualTimeLimit(kind: RunKind): number {
  return kind === "agent-check" || kind === "vnstat"
    ? 300
    : DEFAULT_MAX_JOB_TIMEOUT_SECS;
}

/* What is wrong --------------------------------------------------------------- */

export type RunField =
  | "backupPaths"
  | "command"
  | "environment"
  | "interfaces"
  | "manifestUrl"
  | "path"
  | "processCommand"
  | "processName"
  | "script"
  | "sha256"
  | "since"
  | "url";

export type RunProblems = Partial<Record<RunField, string>>;

const MAX_SCRIPT_BYTES = 16 * 1024;
const SHA256 = /^[0-9a-f]{64}$/i;

export function runFormProblems(
  form: RunForm,
  now = Date.now(),
): RunProblems {
  switch (form.kind) {
    case "command":
      return problem("command", commandProblem(form.command.text));
    case "script":
      return problem("script", scriptProblem(form.script));
    case "read-file":
      return problem(
        "path",
        form.file.path.startsWith("/")
          ? null
          : "Enter the full path, starting with /",
      );
    case "backup":
      return problem("backupPaths", backupProblem(form.backup));
    case "managed-process":
      return processProblems(form.process);
    case "agent-check":
      return problem(
        "manifestUrl",
        updateAddressProblem(form.agentCheck.manifestUrl.trim(), "manifest"),
      );
    case "agent-install":
      return {
        ...problem(
          "url",
          updateAddressProblem(form.agentInstall.url.trim(), "file"),
        ),
        ...problem("sha256", sha256Problem(form.agentInstall.sha256)),
      };
    case "agent-switch":
      return problem("sha256", sha256Problem(form.agentSwitch.sha256));
    case "agent-roll-back":
      return form.agentRollBack.sha256.trim()
        ? problem("sha256", sha256Problem(form.agentRollBack.sha256))
        : {};
    case "vnstat":
      return vnstatProblems(form.vnstat, now);
    case "processes":
    case "users":
      return {};
  }
}

function problem(field: RunField, text: string | null): RunProblems {
  return text ? { [field]: text } : {};
}

function commandProblem(text: string): string | null {
  if (!text.trim()) return "Enter a command";
  try {
    return parseCommandArgv(text).length > 0 ? null : "Enter a command";
  } catch (error) {
    return error instanceof Error && error.message.startsWith("Trailing")
      ? "A backslash at the end has nothing to escape"
      : "A quote is not closed";
  }
}

function scriptProblem(text: string): string | null {
  const script = text.trim();
  if (!script) return "Enter a script";
  if (new TextEncoder().encode(script).length > MAX_SCRIPT_BYTES) {
    return "The script is larger than 16 KiB. Send it as a file and run that";
  }
  // eslint-disable-next-line no-control-regex -- these are what is not allowed
  return /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(script)
    ? "The script has control characters that cannot be sent"
    : null;
}

function backupProblem(backup: RunForm["backup"]): string | null {
  const paths = listItems(backup.paths);
  const relative = paths.find((path) => !path.startsWith("/"));
  if (relative) return `"${relative}" is not a full path. Start it with /`;
  return paths.length > 0 || backup.agentSettings
    ? null
    : "Enter at least one path, or include the agent settings";
}

function processProblems(process: RunForm["process"]): RunProblems {
  if (process.action === "status") return {};
  const problems = problem(
    "processName",
    process.name.trim() ? null : "Enter the name of the process",
  );
  if (process.action !== "start") return problems;
  return {
    ...problems,
    ...problem("processCommand", processCommandProblem(process.command)),
    ...problem("environment", environmentProblem(process.environment)),
  };
}

function processCommandProblem(text: string): string | null {
  const wrong = commandProblem(text);
  if (wrong) return wrong;
  return parseCommandArgv(text)[0].startsWith("/")
    ? null
    : "Start with the full path of the program, such as /usr/bin/python3";
}

function environmentProblem(text: string): string | null {
  const wrong = text
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line && line.indexOf("=") <= 0);
  return wrong ? `"${wrong}" is not NAME=value` : null;
}

function updateAddressProblem(
  url: string,
  kind: "manifest" | "file",
): string | null {
  if (kind === "manifest" && !url) return null;
  if (new TextEncoder().encode(url).length > 2048)
    return "The address can be at most 2,048 bytes";
  if (url.includes("#")) return "Remove the fragment after #";
  if (kind === "manifest" && url.startsWith("file://")) {
    return url.startsWith("file:///")
      ? null
      : "Enter an absolute file path after file://";
  }
  if (
    url.startsWith("https://") ||
    (kind === "manifest" && url.startsWith("http://"))
  ) {
    try {
      const address = new URL(url);
      const authority = url.split("://")[1].split(/[/?]/)[0];
      if (!authority || authority.includes("@"))
        return "Enter a host without credentials";
      if (
        address.protocol === "http:" &&
        !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(authority)
      )
        return "Use HTTPS outside localhost";
      return null;
    } catch {
      return "Enter a valid address";
    }
  }
  return kind === "file"
    ? "Enter an address that starts with https://"
    : "Use HTTPS, an absolute file URL or local HTTP";
}

function sha256Problem(value: string): string | null {
  return SHA256.test(value.trim())
    ? null
    : "Enter the SHA-256, 64 characters from 0 to 9 and a to f";
}

function vnstatProblems(vnstat: RunForm["vnstat"], now: number): RunProblems {
  return {
    ...problem("interfaces", interfacesProblem(listItems(vnstat.interfaces))),
    ...problem("since", sinceProblem(vnstat.since, minuteOf(now))),
  };
}

function interfacesProblem(interfaces: readonly string[]): string | null {
  if (interfaces.length > 16) return "Enter at most 16 interfaces";
  return interfaces.every(
    (name) => name.length <= 64 && /^(?:[A-Za-z0-9_.:-]+\*?|\*)$/.test(name),
  )
    ? null
    : "Use interface names, or the start of a name and *, as in e*";
}

function sinceProblem(date: string, currentMinuteUnix: number): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "Choose a start date";
  const start = startOfDay(date);
  if (
    !Number.isSafeInteger(start) ||
    start < 60 ||
    new Date(start * 1000).toISOString().slice(0, 10) !== date
  ) {
    return "This date does not exist";
  }
  return start < currentMinuteUnix ? null : "The start must be in the past";
}

function startOfDay(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / 1000;
}

function minuteOf(now: number): number {
  return Math.floor(now / 60_000) * 60;
}

/* To an operation ---------------------------------------------------------------- */

/** The operation the form stands for. Throws the first problem it finds. */
export function buildOperation(form: RunForm): JobOperation {
  const [wrong] = Object.values(runFormProblems(form));
  if (wrong) throw new Error(wrong);
  switch (form.kind) {
    case "command":
      return {
        argv: parseCommandArgv(form.command.text),
        pty: form.command.terminal,
        type: "shell",
      };
    case "script":
      return { script: form.script.trim(), type: "shell_script" };
    case "read-file":
      return {
        follow_symlinks: form.file.followLinks,
        path: form.file.path,
        type: "file_pull",
      };
    case "backup":
      return {
        follow_symlinks: form.backup.followLinks,
        include_config: form.backup.agentSettings,
        missing_path_policy: form.backup.skipMissing ? "skip" : "fail",
        paths: listItems(form.backup.paths),
        type: "backup",
      };
    case "processes":
      return { limit: whole(form.processLimit, 1, 512), type: "process_list" };
    case "users":
      return { type: "user_sessions" };
    case "managed-process":
      return processOperation(form.process);
    case "agent-check":
      return agentCheckOperation(form.agentCheck);
    case "agent-install":
      return {
        artifact_url: form.agentInstall.url.trim(),
        sha256_hex: form.agentInstall.sha256.trim().toLowerCase(),
        type: "agent_update",
      };
    case "agent-switch":
      return {
        staged_sha256_hex: form.agentSwitch.sha256.trim().toLowerCase(),
        type: "agent_update_activate",
        ...(form.agentSwitch.restart ? { restart_agent: true } : {}),
      };
    case "agent-roll-back": {
      const sha256 = form.agentRollBack.sha256.trim().toLowerCase();
      return {
        type: "agent_update_rollback",
        ...(sha256 ? { rollback_sha256_hex: sha256 } : {}),
      };
    }
    case "vnstat":
      return buildNetworkTrafficImportOperation(
        form.vnstat.interfaces,
        form.vnstat.since,
      );
  }
}

function agentCheckOperation(check: RunForm["agentCheck"]): JobOperation {
  const url = check.manifestUrl.trim();
  return {
    type: "agent_update_check",
    ...(url ? { version_url: url } : {}),
    activate: check.activate,
    restart_agent: check.activate && check.restart,
  };
}

function processOperation(process: RunForm["process"]): JobOperation {
  const name = process.name.trim();
  switch (process.action) {
    case "start":
      return {
        argv: parseCommandArgv(process.command),
        cwd: process.directory.trim() || null,
        env: environmentOf(process.environment),
        name,
        type: "process_start",
        ...process.policy,
      };
    case "stop":
      return { name, type: "process_stop" };
    case "restart":
      return { name, type: "process_restart" };
    case "logs":
      return {
        max_bytes: whole(process.logBytes, 1, 524_288),
        name,
        type: "process_logs",
      };
    case "status":
      return { name: name || null, type: "process_status" };
  }
}

function environmentOf(text: string): Record<string, string> {
  return Object.fromEntries(
    text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const split = line.indexOf("=");
        return [line.slice(0, split), line.slice(split + 1)];
      }),
  );
}

export function buildNetworkTrafficImportOperation(
  interfacesText: string,
  since: string,
  currentMinuteUnix = minuteOf(Date.now()),
): Extract<JobOperation, { type: "network_traffic_import_vnstat" }> {
  const interfaces = listItems(interfacesText);
  const wrong =
    interfacesProblem(interfaces) ?? sinceProblem(since, currentMinuteUnix);
  if (wrong) throw new Error(wrong);
  return {
    type: "network_traffic_import_vnstat",
    interfaces,
    start_unix: startOfDay(since),
  };
}

/** Entries separated by commas or line breaks, each once. */
function listItems(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\n,]+/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

function whole(value: number | null, min: number, max: number): number {
  if (value === null || !Number.isFinite(value)) return min;
  return Math.trunc(Math.min(Math.max(value, min), max));
}

/* From an operation ----------------------------------------------------------------- */

/** Job types that open in the form, for a job whose request was not read yet. */
export const RUN_JOB_TYPES: ReadonlySet<string> = new Set([
  "agent_update",
  "agent_update_activate",
  "agent_update_check",
  "agent_update_rollback",
  "backup",
  "file_pull",
  "network_traffic_import_vnstat",
  "process_list",
  "process_logs",
  "process_restart",
  "process_start",
  "process_status",
  "process_stop",
  "shell_argv",
  "shell_pty",
  "shell_script",
  "user_sessions",
]);

/**
 * Shows a stored operation in the form. Null for the kinds that have their own
 * page, such as terminals, transfers, tunnels and restores.
 */
export function formWithOperation(
  form: RunForm,
  operation: JobOperation,
): RunForm | null {
  switch (operation.type) {
    case "shell":
      return {
        ...form,
        command: {
          terminal: Boolean(operation.pty),
          text: commandLine(operation.argv),
        },
        kind: "command",
      };
    case "shell_script":
      return { ...form, kind: "script", script: operation.script };
    case "file_pull":
      return {
        ...form,
        file: {
          followLinks: operation.follow_symlinks,
          path: operation.path,
        },
        kind: "read-file",
      };
    case "backup":
      return {
        ...form,
        backup: {
          agentSettings: operation.include_config,
          followLinks: operation.follow_symlinks,
          paths: operation.paths.join("\n"),
          skipMissing: operation.missing_path_policy === "skip",
        },
        kind: "backup",
      };
    case "process_list":
      return { ...form, kind: "processes", processLimit: operation.limit };
    case "user_sessions":
      return { ...form, kind: "users" };
    case "process_start":
      return withProcess(form, {
        action: "start",
        command: commandLine(operation.argv),
        directory: operation.cwd ?? "",
        environment: Object.entries(operation.env)
          .map(([name, value]) => `${name}=${value}`)
          .join("\n"),
        name: operation.name,
        policy: {
          ...(operation.policy ? { policy: operation.policy } : {}),
          ...(operation.limits ? { limits: operation.limits } : {}),
        },
      });
    case "process_stop":
      return withProcess(form, { action: "stop", name: operation.name });
    case "process_restart":
      return withProcess(form, { action: "restart", name: operation.name });
    case "process_status":
      return withProcess(form, {
        action: "status",
        name: operation.name ?? "",
      });
    case "process_logs":
      return withProcess(form, {
        action: "logs",
        logBytes: operation.max_bytes,
        name: operation.name,
      });
    case "agent_update":
      return {
        ...form,
        agentInstall: {
          sha256: operation.sha256_hex,
          url: operation.artifact_url,
        },
        kind: "agent-install",
      };
    case "agent_update_check": {
      const activate = operation.activate ?? true;
      return {
        ...form,
        agentCheck: {
          activate,
          // Only a fresh form proposes the public release. Omission on an
          // existing operation means each server uses its configured source.
          manifestUrl: operation.version_url ?? "",
          restart: activate && (operation.restart_agent ?? true),
        },
        kind: "agent-check",
      };
    }
    case "agent_update_activate":
      return {
        ...form,
        agentSwitch: {
          restart: Boolean(operation.restart_agent),
          sha256: operation.staged_sha256_hex,
        },
        kind: "agent-switch",
      };
    case "agent_update_rollback":
      return {
        ...form,
        agentRollBack: { sha256: operation.rollback_sha256_hex ?? "" },
        kind: "agent-roll-back",
      };
    case "network_traffic_import_vnstat":
      return {
        ...form,
        kind: "vnstat",
        vnstat: {
          interfaces: operation.interfaces.join(", "),
          since: new Date(operation.start_unix * 1000)
            .toISOString()
            .slice(0, 10),
        },
      };
    default:
      return null;
  }
}

function withProcess(
  form: RunForm,
  process: Partial<RunForm["process"]>,
): RunForm {
  return {
    ...form,
    kind: "managed-process",
    process: { ...emptyRunForm().process, ...process },
  };
}

/* Commands that need a shell ------------------------------------------------------------ */

/**
 * A command runs directly, without a shell. Returns the first thing in it that
 * only a shell gives a meaning to, so "df -h | grep /data" does not surprise.
 */
export function shellSyntaxIn(command: string): string | null {
  let quote: "'" | '"' | null = null;
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (quote === "'") {
      if (char === "'") quote = null;
      continue;
    }
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (quote === '"') {
      if (char === '"') quote = null;
      else if (char === "`" || variableAt(command, index)) {
        return char === "`" ? "`" : "$";
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    const pair = command.slice(index, index + 2);
    if (pair === "&&" || pair === "||" || pair === ">>") return pair;
    if ("|;<>*`".includes(char)) return char;
    if (char === "&" && !/\S/.test(command[index + 1] ?? "")) return "&";
    if (variableAt(command, index)) return "$";
    if (char === "~" && startsWord(command, index)) return "~";
  }
  return null;
}

function variableAt(command: string, index: number): boolean {
  return command[index] === "$" && /[A-Za-z_{(?!#@*0-9]/.test(command[index + 1] ?? "");
}

function startsWord(command: string, index: number): boolean {
  return index === 0 || /\s/.test(command[index - 1]);
}
