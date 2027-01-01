import type { StateLook } from "../../../jobLabels";
import type { ProcessSupervisorInventoryRecord } from "../../../types";
import { timestampMillis } from "../../../utils";

/**
 * Processes that vpsman starts and watches. Times come from the clock of the
 * server and are compared with the moment the control plane read them, so a
 * wrong clock is said out loud instead of showing a nonsense uptime.
 */

const STATE_LOOKS: Record<string, StateLook> = {
  exited: { label: "Finished", tone: "off" },
  exited_no_retries_remaining: { label: "Finished", tone: "off" },
  failed: { label: "Crashed", tone: "bad" },
  failed_no_retries_remaining: { label: "Crashed, gave up", tone: "bad" },
  restart_pending: { active: true, label: "Restarting soon", tone: "info" },
  running: { label: "Running", tone: "ok" },
  stale: { label: "Lost track of it", tone: "warn" },
  stop_requested: { active: true, label: "Stopping", tone: "info" },
  stopped: { label: "Stopped", tone: "off" },
};

export function managedStateLook(
  row: ProcessSupervisorInventoryRecord,
): StateLook {
  const known = STATE_LOOKS[row.status];
  if (known) return known;
  const text = row.status.replace(/_/g, " ").trim();
  return {
    label: text ? text[0].toUpperCase() + text.slice(1) : "Unknown",
    tone: "off",
  };
}

/** The second fact beside the state, or null when there is nothing to add. */
export function managedStateNote(
  row: ProcessSupervisorInventoryRecord,
): string | null {
  if (processTiming(row).clockWrong) return "The server's clock looks wrong";
  if (row.status.startsWith("failed") && row.last_exit_code !== null) {
    return `Exit code ${row.last_exit_code}`;
  }
  if (row.limit_effectiveness_status === "degraded_desired_only") {
    return "Limits not enforced";
  }
  return null;
}

export function canStop(row: ProcessSupervisorInventoryRecord): boolean {
  return row.status === "running";
}

/** Which managed processes the list is about. */
export type ManagedFilter = "all" | "attention" | "ended" | "running";

export function matchesManagedFilter(
  row: ProcessSupervisorInventoryRecord,
  filter: ManagedFilter,
): boolean {
  const { tone } = managedStateLook(row);
  switch (filter) {
    case "attention":
      return tone === "bad" || tone === "warn";
    case "ended":
      return tone === "off";
    case "running":
      return tone === "ok" || tone === "info";
    case "all":
      return true;
  }
}

export type ProcessTiming = {
  /** Started after it was seen running: one of the clocks is wrong. */
  clockWrong: boolean;
  startedAt: string | null;
  uptimeMs: number | null;
};

export function processTiming(
  row: ProcessSupervisorInventoryRecord,
): ProcessTiming {
  const observedMs = isoMs(row.observed_at);
  const startedMs = unixMs(row.started_unix);
  if (observedMs === null) {
    return { clockWrong: true, startedAt: null, uptimeMs: null };
  }
  if (startedMs === null) {
    return { clockWrong: false, startedAt: null, uptimeMs: null };
  }
  if (startedMs > observedMs) {
    return { clockWrong: true, startedAt: null, uptimeMs: null };
  }
  return {
    clockWrong: false,
    startedAt: new Date(startedMs).toISOString(),
    uptimeMs: observedMs - startedMs,
  };
}

/** A time the server reported, unless it lies after the moment it was read. */
export function plausibleTime(
  unixSeconds: number | null,
  observedAt: string,
): string | null {
  const ms = unixMs(unixSeconds);
  const observedMs = isoMs(observedAt);
  if (ms === null || (observedMs !== null && ms > observedMs)) return null;
  return new Date(ms).toISOString();
}

export function limitsText(status: string | null): string {
  switch (status) {
    case "enforced":
      return "Enforced";
    case "enforced_or_not_requested":
      return "Enforced, or none were set";
    case "degraded_desired_only":
      return "Not enforced, the agent may not do that on this server";
    default:
      return "Not reported";
  }
}

const STATE_ORDER: Record<string, number> = {
  failed_no_retries_remaining: 0,
  failed: 1,
  stale: 2,
  restart_pending: 3,
  stop_requested: 3,
  running: 4,
};

/** What needs attention first, then what runs, then what is over. */
export function managedStateOrder(
  row: ProcessSupervisorInventoryRecord,
): number {
  return STATE_ORDER[row.status] ?? 5;
}

function unixMs(value: number | null): number | null {
  if (value === null || !Number.isFinite(value) || value <= 0) return null;
  const ms = value * 1_000;
  return Number.isFinite(new Date(ms).getTime()) ? ms : null;
}

function isoMs(value: string): number | null {
  const ms = timestampMillis(value);
  return Number.isFinite(ms) ? ms : null;
}
