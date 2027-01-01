import {
  MIN_TERMINAL_COLS,
  MIN_TERMINAL_ROWS,
} from "../../../generated/protocolContracts";
import { durationText } from "../../../jobLabels";
import { DEFAULT_MAX_JOB_TIMEOUT_SECS } from "../../../jobMaxTimeout";
import { parseCommandArgv } from "../../../privilege";
import type { JobOperation } from "../../../types";
import { pathProblem } from "../files/paths";

/**
 * How new terminals are opened. Remembered in this browser, so opening one is
 * a single click. Holds no secrets and no output.
 */
export type TerminalOptions = {
  /** Program and arguments when `shell` is "custom". */
  command: string;
  copyOnSelect: boolean;
  /** Empty: the directory the agent is configured to start in. */
  directory: string;
  fontSize: number;
  historyBytes: number;
  idleSecs: number;
  runAs: "agent" | "other" | "root" | "root-if-possible";
  shell: "bash" | "custom" | "login" | "plain";
  /** User name when `runAs` is "other". */
  user: string;
};

export const DEFAULT_TERMINAL_OPTIONS: TerminalOptions = {
  command: "",
  copyOnSelect: false,
  directory: "",
  fontSize: 13,
  historyBytes: 64 * 1024,
  idleSecs: 3_600,
  runAs: "agent",
  shell: "login",
  user: "",
};

export const SHELLS: Record<
  Exclude<TerminalOptions["shell"], "custom">,
  { argv: string[]; label: string }
> = {
  login: { argv: ["/bin/sh", "-l"], label: "Login shell (sh)" },
  bash: { argv: ["/bin/bash", "-l"], label: "Login shell (bash)" },
  plain: { argv: ["/bin/sh"], label: "Plain sh" },
};

export const HISTORY_CHOICES = [64 * 1024, 256 * 1024, 1024 * 1024] as const;
export const FONT_SIZES = { max: 20, min: 10 } as const;

const IDLE_LIMITS = { max: 86_400, min: 10 } as const;
const HISTORY_LIMITS = { max: 1024 * 1024, min: 4 * 1024 } as const;

/** The largest window the API accepts; a bigger one is refused outright. */
const MAX_TERMINAL_COLS = 240;
const MAX_TERMINAL_ROWS = 120;

export type TerminalSize = { cols: number; rows: number };

export function clampTerminalSize(size: TerminalSize): TerminalSize {
  return {
    cols: clamp(size.cols, MIN_TERMINAL_COLS, MAX_TERMINAL_COLS),
    rows: clamp(size.rows, MIN_TERMINAL_ROWS, MAX_TERMINAL_ROWS),
  };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

export type TerminalOptionField = "command" | "directory" | "idleSecs" | "user";

export function terminalOptionProblems(
  options: TerminalOptions,
): Partial<Record<TerminalOptionField, string>> {
  const problems: Partial<Record<TerminalOptionField, string>> = {};
  if (options.shell === "custom") {
    const problem = customCommandProblem(options.command);
    if (problem) problems.command = problem;
  }
  if (options.directory.trim()) {
    const problem = pathProblem(options.directory);
    if (problem) problems.directory = problem;
  }
  if (options.runAs === "other") {
    const user = options.user.trim();
    if (!user) problems.user = "Enter a user name.";
    else if (user.length > 64 || !/^[A-Za-z0-9_.-]+$/.test(user)) {
      problems.user = "This is not a valid user name.";
    }
  }
  if (
    options.idleSecs < IDLE_LIMITS.min ||
    options.idleSecs > IDLE_LIMITS.max
  ) {
    problems.idleSecs = "Choose between 10 seconds and 24 hours.";
  }
  return problems;
}

function customCommandProblem(command: string): string | null {
  let argv: string[];
  try {
    argv = parseCommandArgv(command);
  } catch {
    return "A quotation mark or backslash is not closed.";
  }
  if (argv.length === 0) return "Enter the program to run.";
  if (!argv[0].startsWith("/")) {
    return "Start with the full path, for example /usr/bin/zsh.";
  }
  return argv.length > 64 ? "Use at most 64 arguments." : null;
}

type OpenOperation = Extract<JobOperation, { type: "terminal_open" }>;

/** Call only with options that have no problems. */
export function openTerminalOperation(
  options: TerminalOptions,
  sessionId: string,
  size: TerminalSize,
): OpenOperation {
  const user =
    options.runAs === "agent"
      ? ""
      : options.runAs === "other"
        ? options.user.trim()
        : "root";
  return {
    type: "terminal_open",
    session_id: sessionId,
    argv:
      options.shell === "custom"
        ? parseCommandArgv(options.command)
        : SHELLS[options.shell].argv,
    cwd: options.directory.trim() || null,
    ...(user ? { user } : {}),
    user_policy: options.runAs === "root-if-possible" ? "fallback" : "fail",
    ...clampTerminalSize(size),
    idle_timeout_secs: clamp(
      options.idleSecs,
      IDLE_LIMITS.min,
      IDLE_LIMITS.max,
    ),
    flow_window_bytes: clamp(
      options.historyBytes,
      HISTORY_LIMITS.min,
      HISTORY_LIMITS.max,
    ),
  };
}

/**
 * The time limit of the job that opens the terminal. The agent only applies
 * it while opening, and the control plane refuses more than its own maximum,
 * so it must not grow with the idle limit.
 */
export function openTimeoutSecs(options: TerminalOptions): number {
  return Math.min(
    clamp(options.idleSecs, IDLE_LIMITS.min, IDLE_LIMITS.max),
    DEFAULT_MAX_JOB_TIMEOUT_SECS,
  );
}

/** The program these options start, without its folder and arguments. */
export function optionsCommandText(options: TerminalOptions): string {
  const program =
    options.shell === "custom"
      ? (options.command.trim().split(/\s+/)[0] ?? "")
      : SHELLS[options.shell].argv[0];
  return program.replace(/^.*\//, "") || "custom command";
}

/** "bash as root in /srv" */
export function optionsText(options: TerminalOptions): string {
  const user =
    options.runAs === "agent"
      ? ""
      : options.runAs === "other"
        ? ` as ${options.user.trim()}`
        : options.runAs === "root"
          ? " as root"
          : " as root if possible";
  const directory = options.directory.trim()
    ? ` in ${options.directory.trim()}`
    : "";
  return `${optionsCommandText(options)}${user}${directory}`;
}

/** "Starts bash as root in /srv. Closes after 4 h without typing." */
export function optionsSummary(options: TerminalOptions): string {
  return `Starts ${optionsText(options)}. Closes after ${durationText(options.idleSecs)} without typing.`;
}

/* Remembered in this browser ------------------------------------------------- */

const STORAGE_KEY = "vpsman.terminal.options";

export function readTerminalOptions(): TerminalOptions {
  try {
    return sanitizeTerminalOptions(
      JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}"),
    );
  } catch {
    return DEFAULT_TERMINAL_OPTIONS;
  }
}

export function rememberTerminalOptions(options: TerminalOptions): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(options));
  } catch {
    // The options still apply until the page is reloaded.
  }
}

export function sanitizeTerminalOptions(stored: unknown): TerminalOptions {
  const value = (
    stored && typeof stored === "object" ? stored : {}
  ) as Partial<Record<keyof TerminalOptions, unknown>>;
  const base = DEFAULT_TERMINAL_OPTIONS;
  const text = (key: "command" | "directory" | "user") =>
    typeof value[key] === "string" ? (value[key] as string) : base[key];
  const number = (
    key: "fontSize" | "historyBytes" | "idleSecs",
    limits: { max: number; min: number },
  ) =>
    typeof value[key] === "number" && Number.isFinite(value[key])
      ? clamp(value[key] as number, limits.min, limits.max)
      : base[key];
  const options: TerminalOptions = {
    command: text("command"),
    copyOnSelect: value.copyOnSelect === true,
    directory: text("directory"),
    fontSize: number("fontSize", FONT_SIZES),
    historyBytes: number("historyBytes", HISTORY_LIMITS),
    idleSecs: number("idleSecs", IDLE_LIMITS),
    runAs: oneOf(
      value.runAs,
      ["agent", "other", "root", "root-if-possible"],
      base.runAs,
    ),
    shell: oneOf(
      value.shell,
      ["bash", "custom", "login", "plain"],
      base.shell,
    ),
    user: text("user"),
  };
  // Opening must stay one click: fall back when a stored value is unusable.
  const problems = terminalOptionProblems(options);
  return {
    ...options,
    directory: problems.directory ? base.directory : options.directory,
    runAs: problems.user ? base.runAs : options.runAs,
    shell: problems.command ? base.shell : options.shell,
  };
}

function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}
