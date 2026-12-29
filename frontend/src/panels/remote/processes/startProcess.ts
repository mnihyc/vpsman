import { parseCommandArgv } from "../../../privilege";
import type { JobOperation } from "../../../types";
import { pathProblem } from "../files/paths";

/** What the "Start process" form holds. Empty limits mean "no limit". */
export type StartProcessForm = {
  command: string;
  cpuShares: number | null;
  directory: string;
  environment: string;
  memoryMaxMib: number | null;
  name: string;
  noNewPrivileges: boolean;
  openFilesMax: number | null;
  processesMax: number | null;
  restart: "always" | "never" | "on_failure";
  restartDelaySecs: number | null;
  restartRetries: number | null;
  stopTimeoutSecs: number | null;
};

export type StartProcessField = keyof StartProcessForm;

export const EMPTY_START_FORM: StartProcessForm = {
  command: "",
  cpuShares: null,
  directory: "",
  environment: "",
  memoryMaxMib: null,
  name: "",
  noNewPrivileges: false,
  openFilesMax: null,
  processesMax: null,
  restart: "never",
  restartDelaySecs: 5,
  restartRetries: 10,
  stopTimeoutSecs: 5,
};

type StartOperation = Extract<JobOperation, { type: "process_start" }>;

const MIB = 1024 * 1024;

/** The agent's own rules, so that a mistake shows while typing. */
export function startFormProblems(
  form: StartProcessForm,
  runningNames: readonly string[] = [],
): Partial<Record<StartProcessField, string>> {
  const problems: Partial<Record<StartProcessField, string>> = {};
  const name = form.name.trim();
  if (!name) problems.name = "Enter a name.";
  else if (name.length > 64 || !/^[A-Za-z0-9_.-]+$/.test(name)) {
    problems.name =
      "Use up to 64 letters, digits, dots, dashes and underscores.";
  } else if (runningNames.includes(name)) {
    problems.name = "A process with this name is already running here.";
  }
  const argv = commandProblem(form.command);
  if (argv) problems.command = argv;
  if (form.directory.trim()) {
    const directory = pathProblem(form.directory);
    if (directory) problems.directory = directory;
  }
  const environment = environmentProblem(form.environment);
  if (environment) problems.environment = environment;
  if (form.restart !== "never") {
    requireRange(problems, form, "restartRetries", 1, 100);
    requireRange(problems, form, "restartDelaySecs", 0, 3_600);
  }
  requireRange(problems, form, "stopTimeoutSecs", 1, 300);
  optionalRange(problems, form, "memoryMaxMib", 1, 1_048_576);
  optionalRange(problems, form, "processesMax", 1, 65_535);
  optionalRange(problems, form, "openFilesMax", 16, 1_048_576);
  optionalRange(problems, form, "cpuShares", 2, 262_144);
  return problems;
}

function commandProblem(command: string): string | null {
  let argv: string[];
  try {
    argv = parseCommandArgv(command);
  } catch {
    return "A quotation mark or backslash is not closed.";
  }
  if (argv.length === 0) return "Enter the command to run.";
  if (!argv[0].startsWith("/")) {
    return "Start with the full path of the program, for example /usr/bin/python3.";
  }
  if (argv.length > 64) return "Use at most 64 arguments.";
  if (argv.some((part) => !part || part.length > 4_096)) {
    return "Arguments must not be empty or longer than 4,096 characters.";
  }
  return null;
}

function environmentProblem(environment: string): string | null {
  const lines = environment
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const wrong = lines.find((line) => !/^[A-Za-z0-9_]{1,128}=/.test(line));
  if (wrong) {
    return `Write one NAME=value per line. This line is not: ${wrong.split("=")[0]}`;
  }
  if (lines.some((line) => line.length - line.indexOf("=") - 1 > 4_096)) {
    return "A value can be at most 4,096 characters long.";
  }
  const names = lines.map((line) => line.slice(0, line.indexOf("=")));
  const twice = names.find((name, index) => names.indexOf(name) !== index);
  if (twice) return `${twice} is set twice.`;
  return names.length > 32 ? "Set at most 32 variables." : null;
}

type NumberField = {
  [Field in StartProcessField]: StartProcessForm[Field] extends number | null
    ? Field
    : never;
}[StartProcessField];

function requireRange(
  problems: Partial<Record<StartProcessField, string>>,
  form: StartProcessForm,
  field: NumberField,
  min: number,
  max: number,
) {
  if (form[field] === null) problems[field] = rangeText(min, max);
  else optionalRange(problems, form, field, min, max);
}

function optionalRange(
  problems: Partial<Record<StartProcessField, string>>,
  form: StartProcessForm,
  field: NumberField,
  min: number,
  max: number,
) {
  const value = form[field];
  if (value === null) return;
  if (!Number.isInteger(value) || value < min || value > max) {
    problems[field] = rangeText(min, max);
  }
}

function rangeText(min: number, max: number): string {
  return `Enter a whole number from ${min.toLocaleString("en-US")} to ${max.toLocaleString("en-US")}.`;
}

export function hasLimits(form: StartProcessForm): boolean {
  return (
    form.memoryMaxMib !== null ||
    form.processesMax !== null ||
    form.openFilesMax !== null ||
    form.cpuShares !== null ||
    form.noNewPrivileges
  );
}

/** Call only with a form that has no problems. */
export function startOperation(form: StartProcessForm): StartOperation {
  const env: Record<string, string> = {};
  for (const line of form.environment.split("\n")) {
    const entry = line.trim();
    if (!entry) continue;
    const separator = entry.indexOf("=");
    env[entry.slice(0, separator)] = entry.slice(separator + 1);
  }
  const customPolicy = form.restart !== "never" || form.stopTimeoutSecs !== 5;
  return {
    type: "process_start",
    name: form.name.trim(),
    argv: parseCommandArgv(form.command),
    cwd: form.directory.trim() || null,
    env,
    ...(customPolicy
      ? {
          policy: {
            restart: form.restart,
            ...(form.restart === "never"
              ? {}
              : {
                  restart_backoff_secs: form.restartDelaySecs ?? 5,
                  restart_max_retries: form.restartRetries ?? 10,
                }),
            graceful_stop_secs: form.stopTimeoutSecs ?? 5,
          },
        }
      : {}),
    ...(hasLimits(form)
      ? {
          limits: {
            ...(form.cpuShares === null ? {} : { cpu_shares: form.cpuShares }),
            ...(form.memoryMaxMib === null
              ? {}
              : { memory_max_bytes: form.memoryMaxMib * MIB }),
            ...(form.noNewPrivileges ? { no_new_privileges: true } : {}),
            ...(form.openFilesMax === null
              ? {}
              : { open_files_max: form.openFilesMax }),
            ...(form.processesMax === null
              ? {}
              : { pids_max: form.processesMax }),
          },
        }
      : {}),
  };
}

/* What is folded away, in one line ------------------------------------------ */

export function restartSummary(form: StartProcessForm): string {
  if (form.restart === "never") return "Not restarted when it ends";
  const when = form.restart === "always" ? "whenever it ends" : "after a crash";
  return `Restarted ${when}, up to ${form.restartRetries ?? 0} times`;
}

export function limitsSummary(form: StartProcessForm): string {
  const parts = [
    form.memoryMaxMib !== null &&
      `${form.memoryMaxMib.toLocaleString("en-US")} MiB memory`,
    form.processesMax !== null &&
      `${form.processesMax.toLocaleString("en-US")} processes`,
    form.openFilesMax !== null &&
      `${form.openFilesMax.toLocaleString("en-US")} open files`,
    form.cpuShares !== null &&
      `${form.cpuShares.toLocaleString("en-US")} CPU shares`,
    form.noNewPrivileges && "no new privileges",
  ].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(", ") : "None";
}
