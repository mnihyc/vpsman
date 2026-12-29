import { durationText, type StateLook } from "../../../jobLabels";
import type { TerminalSessionRecord } from "../../../typesTerminal";
import { asSentence } from "../text";

/** Names one shell: session ids are only unique on their server. */
export function terminalKey(session: {
  client_id: string;
  session_id: string;
}): string {
  return `${session.client_id}:${session.session_id}`;
}

export function isOpenTerminal(session: { state: string }): boolean {
  return session.state === "opening" || session.state === "open";
}

export function terminalStateLook(session: TerminalSessionRecord): StateLook {
  switch (session.state) {
    case "opening":
      return { active: true, label: "Starting", tone: "info" };
    case "open":
      return { label: "Open", tone: "ok" };
    case "closed":
      return { label: "Closed", tone: "off" };
    case "exited":
      return { label: "Ended", tone: "off" };
    case "missing":
      return { label: "Lost", tone: "warn" };
    case "rejected":
      return { label: "Refused", tone: "bad" };
    case "failed":
      return { label: "Failed", tone: "bad" };
  }
}

/** Why a terminal is no longer open, in one sentence. */
export function terminalEndText(session: TerminalSessionRecord): string | null {
  if (isOpenTerminal(session)) return null;
  switch (session.last_status) {
    case "idle_timeout":
      return session.idle_timeout_secs
        ? `Closed after ${durationText(session.idle_timeout_secs)} without typing.`
        : "Closed because nobody typed for too long.";
    case "disconnected_timeout":
      return "Closed because the server was offline for too long.";
    case "lifecycle_disconnected":
      return "Ended when the agent on the server restarted.";
    default:
      break;
  }
  const reason = session.close_reason?.trim() ?? "";
  if (reason === "gateway_disconnected_timeout") {
    return "Closed because the server was offline for too long.";
  }
  if (reason === "operator" || reason === "operator_closed") {
    return "Closed by an operator.";
  }
  if (/^job_target_/.test(reason)) {
    return "Ended because the server stopped answering.";
  }
  if (reason === "terminal_child_wait_failed") {
    return "The shell could not be watched any longer.";
  }
  const known = terminalErrorText(reason);
  if (known) return known;
  if (session.state === "exited" || reason === "exited") {
    return "The shell has ended.";
  }
  if (session.state === "missing") {
    return "The agent no longer knows this terminal.";
  }
  if (session.state === "closed") return "Closed.";
  return reason ? asSentence(reason.replace(/_/g, " ")) : null;
}

/**
 * Codes of the control plane and the agent, matched anywhere in a message
 * because they arrive alone, as a prefix, or in the middle of a sentence.
 */
const ERRORS: ReadonlyArray<readonly [code: string, text: string]> = [
  [
    "terminal_session_limit_reached",
    "This server already has 8 open terminals. Close one first.",
  ],
  [
    "execution_pty_policy_disabled",
    "Terminals are switched off for this server in its configuration.",
  ],
  [
    "agent_not_root_for_terminal_user_switch",
    "The agent does not run as root here, so it cannot switch to another user.",
  ],
  [
    "terminal_session_not_owned",
    "Another operator opened this terminal. You can read it, but not type.",
  ],
  [
    "terminal_agent_reconnected",
    "The agent on the server restarted, so this shell is gone.",
  ],
  ["terminal_agent_not_online", "The server is offline. Typing is paused."],
  ["terminal_session_closing", "This terminal is closing."],
  ["terminal_session_job_inactive", "This terminal has ended."],
  ["terminal_session_not_open", "This terminal has ended."],
  [
    "terminal_control_timeout",
    "The server is slow to answer. Your last keys may not have arrived.",
  ],
  [
    "terminal_input_queue_full",
    "The server is slow to answer. Your last keys were not sent.",
  ],
  [
    "terminal_control_busy",
    "The server is slow to answer. Your last keys were not sent.",
  ],
  [
    "terminal_cwd_invalid",
    "The folder to start in does not exist on the server.",
  ],
  ["terminal_user_invalid", "This user does not exist on the server."],
  [
    "terminal_executable_must_be_absolute",
    "Start the command with the full path of the program.",
  ],
];

export function terminalErrorText(message: string | null): string | null {
  if (!message) return null;
  return ERRORS.find(([code]) => message.includes(code))?.[1] ?? null;
}

/** The control plane accepts keys only from whoever opened the terminal. */
export function isForeignTerminal(message: string | null): boolean {
  return Boolean(message?.includes("terminal_session_not_owned"));
}

/** Open terminals by age, so that tabs keep their place. */
export function openTerminals(
  sessions: readonly TerminalSessionRecord[],
): TerminalSessionRecord[] {
  return sessions
    .filter(isOpenTerminal)
    .sort((left, right) =>
      terminalStart(left).localeCompare(terminalStart(right)),
    );
}

/** Ended terminals, the latest first. */
export function pastTerminals(
  sessions: readonly TerminalSessionRecord[],
): TerminalSessionRecord[] {
  return sessions
    .filter((session) => !isOpenTerminal(session))
    .sort((left, right) => right.observed_at.localeCompare(left.observed_at));
}

export function terminalStart(session: TerminalSessionRecord): string {
  return session.opened_at ?? session.observed_at;
}

/** "bash -l": the program without its folder. */
export function terminalCommandText(session: TerminalSessionRecord): string {
  const [program = "", ...rest] = session.argv;
  return [program.replace(/^.*\//, ""), ...rest].filter(Boolean).join(" ");
}

/** Where live output starts: the first part the control plane still has. */
export function streamStart(session: TerminalSessionRecord): number {
  return session.output_retained_first_seq ?? session.output_first_seq ?? 1;
}

/** Name of a saved terminal output, e.g. "terminal-1a2b3c4d-replay.txt". */
export function transcriptFileName(session: TerminalSessionRecord): string {
  return `terminal-${session.session_id.slice(0, 8)}-replay.txt`;
}
