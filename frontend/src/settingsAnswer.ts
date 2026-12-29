import { lastStatus } from "./jobOutput";
import { targetReason } from "./jobLabels";
import type { JobOutputRecord } from "./types";

/**
 * What a server said when it got its settings. One job carries everything a
 * server should run and fails as a whole when a single tunnel does, so its
 * result is the only place that says which tunnel it was, and why.
 */
export type SettingsAnswer = {
  /** Null when the job does not mention the tunnel. */
  tunnel: (planId: string, wanted: boolean) => TunnelAnswer | null;
};

export type TunnelAnswer = {
  /** The server did as asked: it runs, or it is gone. */
  done: boolean;
  problem: SettingsProblem | null;
};

export type SettingsProblem = {
  /** Why it went wrong, as a full sentence. */
  cause: (server: string) => string;
  /** What ran and what came back, word for word. */
  raw: string;
  /** What to do about it, as a full sentence. */
  todo: string | null;
};

export function readSettingsAnswer(
  outputs: readonly JobOutputRecord[],
): SettingsAnswer | null {
  const result = lastStatus(outputs);
  if (result?.type !== "runtime_config_sync") return null;
  const reconcile = record(result.reconcile);
  const set = byPlan(reconcile.tunnels);
  const removed = byPlan(result.removals);
  return {
    tunnel(planId, wanted) {
      const report = (wanted ? set : removed).get(planId);
      if (report) return readTunnel(report);
      if (wanted) {
        // Without a list of tunnels nothing had to change for any of them.
        return reconcile.status === "unchanged"
          ? { done: true, problem: null }
          : null;
      }
      // Only what the server still had needs removing.
      return Array.isArray(result.removals)
        ? { done: true, problem: null }
        : null;
    },
  };
}

function byPlan(reports: unknown): Map<string, Report> {
  return new Map(
    list(reports).flatMap((value) => {
      const report = record(value);
      const planId = text(report.plan_id);
      return planId ? [[planId, report] as const] : [];
    }),
  );
}

const DONE: ReadonlySet<unknown> = new Set([
  "converged",
  "observed_only",
  "removed",
  "unchanged",
]);

function readTunnel(report: Report): TunnelAnswer {
  const done = DONE.has(report.status);
  const failed = list(report.failed_commands).map(readCommand);
  if (done) {
    const hooks = failed.filter(({ label }) => label.startsWith(HOOK));
    return { done, problem: hooks.length > 0 ? commandProblem(hooks[0]) : null };
  }
  // Looking at an interface that does not exist yet also counts as a failed
  // command, so the step that had to work goes first.
  const step =
    failed.find(({ required }) => required) ??
    failed.find(({ error }) => error !== null);
  const error = text(report.error);
  return {
    done,
    problem: step
      ? commandProblem(step)
      : error
        ? errorProblem(error)
        : reasonProblem(text(report.reason) ?? text(report.status) ?? ""),
  };
}

/* One command that failed --------------------------------------------------- */

type Command = {
  argv: string[];
  error: string | null;
  exitCode: number | null;
  label: string;
  /** Everything it printed, errors first. */
  output: string;
  required: boolean;
  /** The line that most likely says why. */
  said: string | null;
  timedOut: boolean;
  tooMuch: boolean;
};

const HOOK = "runtime_hook_";
const SCRIPT = "runtime_adapter_";

function readCommand(value: unknown): Command {
  const command = record(value);
  const errors = text(record(command.stderr).text)?.trim();
  const printed = text(record(command.stdout).text)?.trim();
  return {
    argv: list(command.argv).filter(
      (part): part is string => typeof part === "string",
    ),
    error: text(command.error) ?? text(command.reason),
    exitCode: typeof command.exit_code === "number" ? command.exit_code : null,
    label: text(command.label) ?? "",
    output: [errors, printed].filter(Boolean).join("\n"),
    required: command.required === true,
    // Tools print the reason last, after what they were doing.
    said: (errors ?? printed)?.split("\n").pop()?.trim() ?? null,
    timedOut: command.timed_out === true,
    tooMuch: command.killed_for_output_limit === true,
  };
}

const PACKAGES: Readonly<Record<string, string>> = {
  ip: "iproute2",
  nft: "nftables",
  openvpn: "openvpn",
  ping: "iputils-ping",
  tc: "iproute2",
  wg: "wireguard-tools",
};

/** "Install the package iproute2" */
export function installText(program: string): string | null {
  return PACKAGES[program] ? `Install the package ${PACKAGES[program]}` : null;
}

function commandProblem(command: Command): SettingsProblem {
  const { argv, error, exitCode, label, output } = command;
  const path = argv[0] ?? "";
  const raw = [
    argv.length > 0 && `$ ${argv.join(" ")}`,
    output || error,
    exitCode !== null && `Exit code ${exitCode}`,
  ]
    .filter(Boolean)
    .join("\n");
  if (error && MISSING.test(error)) return missingProgram(path, raw);
  const what = commandName(command);
  if (error && /permission denied/i.test(error)) {
    return {
      cause: (server) => `${server} is not allowed to run ${path}.`,
      raw,
      todo: null,
    };
  }
  if (command.timedOut) {
    return {
      cause: (server) => `${what} took too long on ${server}.`,
      raw,
      todo: null,
    };
  }
  if (command.tooMuch) {
    return {
      cause: (server) => `${what} printed too much on ${server}.`,
      raw,
      todo: null,
    };
  }
  const own = label.startsWith(HOOK) || label.startsWith(SCRIPT);
  const known = own
    ? undefined
    : KNOWN_OUTPUT.find(
        ({ at, says }) => (!at || at.test(label)) && says.test(output),
      );
  if (known) return { cause: known.cause, raw, todo: known.todo };
  const said = command.said ?? (error ? errorWords(error) : null);
  return {
    cause: (server) =>
      said
        ? `${what} failed on ${server}: ${said.replace(/\.$/, "")}.`
        : `${what} failed on ${server}${exitCode === null ? "" : ` with exit code ${exitCode}`}.`,
    raw,
    todo: null,
  };
}

const MISSING = /no such file or directory/i;

function missingProgram(path: string, raw: string): SettingsProblem {
  const program = path.split("/").pop() ?? path;
  const install = installText(program);
  return install
    ? {
        cause: (server) => `${server} does not have the program "${program}".`,
        raw,
        todo: `${install}, then send again.`,
      }
    : {
        cause: (server) =>
          `${server} cannot start ${path}: the file, or the program named in its first line, does not exist.`,
        raw,
        todo: null,
      };
}

/** What ran, in the words of the tunnel editor or as one would type it. */
function commandName({ argv, label }: Command): string {
  if (label.startsWith(HOOK)) {
    const when = HOOK_WORDS[label.slice(HOOK.length)];
    return when ? `Your command ${when}` : "Your command";
  }
  if (label.startsWith(SCRIPT)) return "Your script";
  const [path = "", ...rest] = argv;
  const program = path.split("/").pop() ?? "";
  const words = rest
    .filter((part) => /^[a-z]/.test(part))
    .slice(0, program === "wg" ? 1 : 2);
  return program ? `"${[program, ...words].join(" ")}"` : "A step";
}

const HOOK_WORDS: Readonly<Record<string, string>> = {
  post_shutdown: "after the stop",
  post_start: "after the start",
  pre_shutdown: "before the stop",
  pre_start: "before the start",
};

/** What the usual programs print, and what it means for a tunnel. */
const KNOWN_OUTPUT: ReadonlyArray<{
  /** Only for steps with this label. */
  at?: RegExp;
  cause: (server: string) => string;
  says: RegExp;
  todo: string | null;
}> = [
  {
    cause: (server) => `${server} may not change its own network.`,
    says: /operation not permitted|permission denied/i,
    todo: "Containers such as LXC and OpenVZ often forbid it. The provider or the host has to allow it.",
  },
  {
    at: /_(?:tunnel|link)_add$/,
    cause: (server) =>
      `The kernel of ${server} does not know this type of tunnel.`,
    says: /unknown device type|not supported|no such device|cannot find device/i,
    todo: "Load the kernel module there, or choose another type.",
  },
  {
    at: /_(?:tunnel|link)_add$/,
    cause: (server) =>
      `${server} already has an interface with this name or a tunnel between the same addresses.`,
    says: /file exists/i,
    todo: "Remove it there, or change the settings of this tunnel.",
  },
  {
    cause: (server) => `A port this tunnel needs is taken on ${server}.`,
    says: /address already in use/i,
    todo: "Choose another port.",
  },
  {
    at: /_route_/,
    cause: (server) => `${server} cannot reach the gateway of a route.`,
    says: /invalid gateway|network is unreachable/i,
    todo: "Check the routes of this tunnel.",
  },
];

/* Errors without a command ------------------------------------------------- */

/** Which program a step uses, when only the name of the step is known. */
const STEP_PROGRAMS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^runtime_openvpn/, "openvpn"],
  [/^runtime_wireguard_link/, "ip"],
  [/^runtime_wireguard/, "wg"],
  [/^runtime_traffic/, "tc"],
  [/^runtime_(?:addr|fou|link|route|tunnel)/, "ip"],
];

function errorProblem(error: string): SettingsProblem {
  const [, step] =
    error.match(/failed to run runtime tunnel command (\w+): no such file/i) ??
    [];
  const program =
    step && STEP_PROGRAMS.find(([label]) => label.test(step))?.[1];
  if (program) return missingProgram(program, error);
  const known = KNOWN_ERRORS.find(({ says }) => says.test(error));
  return {
    cause: known
      ? known.cause
      : (server) => `${server} answered: ${errorWords(error)}.`,
    raw: error,
    todo: known?.todo ?? null,
  };
}

const TAKEN = "Remove it there, or choose another interface name.";

const KNOWN_ERRORS: ReadonlyArray<{
  cause: (server: string) => string;
  says: RegExp;
  todo: string | null;
}> = [
  {
    cause: (server) =>
      `${server} already has this interface, but with other settings.`,
    says: /does not match saved plan/,
    todo: TAKEN,
  },
  {
    cause: (server) =>
      `The interface on ${server} belongs to something that vpsman did not create.`,
    says: /is foreign|not owned by the saved plan|without an owned plan process|not an inspectable WireGuard/,
    todo: TAKEN,
  },
  {
    cause: (server) => `The OpenVPN version on ${server} is too old.`,
    says: /OpenVPN 2\.4 or newer is required/,
    todo: "Update OpenVPN there, then send again.",
  },
  {
    cause: (server) => `${server} did not finish in time.`,
    says: /timed out|deadline has elapsed/,
    todo: null,
  },
];

function errorWords(error: string): string {
  return error
    .replace(/^failed to run runtime tunnel command \w+: /, "")
    .replace(/_/g, " ")
    .trim()
    .replace(/\.$/, "");
}

function reasonProblem(reason: string): SettingsProblem {
  const known = REASONS[reason];
  return {
    cause:
      known?.cause ??
      ((server) =>
        reason && reason !== "failed"
          ? `${server} answered: ${reason.replace(/_/g, " ")}.`
          : `${server} gave no reason.`),
    raw: reason,
    todo: known?.todo ?? null,
  };
}

const REASONS: Readonly<
  Record<
    string,
    { cause: (server: string) => string; todo: string | null } | undefined
  >
> = {
  agent_unprivileged: {
    cause: (server) =>
      `The agent on ${server} does not run as root, so it cannot change the network.`,
    todo: null,
  },
  degraded_unprivileged: {
    cause: (server) =>
      `The agent on ${server} does not run as root, so it cannot change the network.`,
    todo: null,
  },
  remove_unavailable: {
    cause: (server) =>
      `The script on ${server} has no command to stop this tunnel or clean up.`,
    todo: "Remove the interface there by hand.",
  },
  runtime_reconcile_disabled: {
    cause: (server) => `Changing tunnels is turned off on ${server}.`,
    todo: null,
  },
  runtime_tunnel_mutation_disabled: {
    cause: (server) => `Changing the network is turned off on ${server}.`,
    todo: null,
  },
};

/* The short text the control plane keeps ----------------------------------- */

/**
 * The control plane remembers one line about a job that failed. Often it only
 * repeats why the settings were sent; then there is nothing to say.
 */
export function deliveryReason(error: string | null): string | null {
  const message = error?.trim();
  if (!message) return null;
  return (
    targetReason({ message: null, status: message }) ??
    targetReason({ message, status: "failed" })
  );
}

/* Reading untrusted JSON ---------------------------------------------------- */

type Report = Record<string, unknown>;

function record(value: unknown): Report {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Report)
    : {};
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}
