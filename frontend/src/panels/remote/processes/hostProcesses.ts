import type { StateLook } from "../../../jobLabels";
import type { HostProcessRecord } from "../../../types";

/** The agent reports at most this many processes, the largest first. */
export const PROCESS_LIMIT = 512;

/** The state letter Linux reports. Only stuck and dead ones need attention. */
export function processStateLook(state: string): StateLook {
  switch (state.charAt(0).toUpperCase()) {
    case "R":
      return { label: "Running", tone: "off" };
    case "S":
      return { label: "Sleeping", tone: "off" };
    case "D":
      return { label: "Waiting for disk", tone: "warn" };
    case "T":
      return { label: "Paused", tone: "off" };
    case "Z":
      return { label: "Ended, not cleaned up", tone: "warn" };
    case "I":
      return { label: "Idle", tone: "off" };
    default:
      return { label: state || "Unknown", tone: "off" };
  }
}

/** The agent knows numbers only; 0 is always root. */
export function processUser(uid: number): string {
  return uid === 0 ? "root" : `User ${uid}`;
}

/**
 * The command without the part that only repeats the name, so one line tells
 * two processes of the same program apart.
 */
export function processCommand(process: HostProcessRecord): string {
  const command = process.command.trim();
  return command === process.name ? "" : command;
}

/** Which processes the list is about. */
export type ProcessFilter = "all" | "attention" | "others" | "root";

export function matchesProcessFilter(
  process: HostProcessRecord,
  filter: ProcessFilter,
): boolean {
  switch (filter) {
    case "attention":
      return processStateLook(process.state).tone === "warn";
    case "others":
      return process.uid !== 0;
    case "root":
      return process.uid === 0;
    case "all":
      return true;
  }
}

export function parentOf(
  process: HostProcessRecord,
  all: readonly HostProcessRecord[],
): HostProcessRecord | null {
  return all.find((candidate) => candidate.pid === process.ppid) ?? null;
}
