import { serverCount } from "../../runTargets";
import type {
  SystemDashboardRecord,
  SystemMetricPointRecord,
  SystemMetricSeriesRecord,
} from "../../types";
import type { Tone } from "../../ui/display";
import { formatDuration } from "../config/units";

/**
 * Whether the control plane itself keeps up. Home and Settings / Health use
 * the same rules, and the Health page lists them, so no warning is a mystery.
 */
export type HealthAreaId = "database" | "gateway" | "jobs" | "worker";

export type HealthProblem = {
  /** What it means and what helps. */
  note: string;
  title: string;
};

export type ControlPlaneProblem = HealthProblem & {
  /** The area, which is also the tab that opens it on the Health page. */
  id: HealthAreaId;
  tone: "bad" | "warn";
};

export type HealthArea = {
  id: HealthAreaId;
  label: string;
  /**
   * What is the case, in one line, for example "4 of 32 connections in use".
   * With a problem it is about the problem, never a calm sentence beside it.
   */
  state: string;
  tone: Tone;
  /** Null while everything is fine. */
  problem: HealthProblem | null;
  /** Share of the limit that is used, 0 to 100, when there is a limit. */
  usedPercent: number | null;
};

const DATABASE_WARN = 0.7;
const DATABASE_BAD = 0.85;
const GATEWAY_WAIT_WARN_SECS = 60;
const GATEWAY_WAIT_BAD_SECS = 300;
/** A dropped metric report is replaced by the next one; many leave gaps. */
const METRICS_DROPPED_SHARE = 0.01;
const METRICS_DROPPED_LEAST = 10;

/** Causes come before what they lead to: a gateway that is down fills the queue. */
export function controlPlaneHealth(
  dashboard: SystemDashboardRecord,
): HealthArea[] {
  return [
    gatewayHealth(dashboard),
    workerHealth(dashboard),
    databaseHealth(dashboard),
    jobsHealth(dashboard),
  ];
}

/**
 * What somebody has to look at now, worst first. Lost gateway events are not
 * among it: the gateway counts them from its start, so only the history on the
 * Health page tells whether one is news, and Home is loaded without history.
 */
export function controlPlaneProblems(
  record: SystemDashboardRecord | null,
): ControlPlaneProblem[] {
  if (!record) return [];
  const problems = controlPlaneHealth({ ...record, series: [] }).flatMap(
    ({ id, problem, tone }): ControlPlaneProblem[] =>
      problem ? [{ ...problem, id, tone: tone === "bad" ? "bad" : "warn" }] : [],
  );
  return [
    ...problems.filter((problem) => problem.tone === "bad"),
    ...problems.filter((problem) => problem.tone === "warn"),
  ];
}

function databaseHealth({ current }: SystemDashboardRecord): HealthArea {
  const { in_use_connections: used, max_connections: max } = current.db_pool;
  const share = max > 0 ? used / max : null;
  const full = share !== null && share >= DATABASE_WARN;
  return {
    id: "database",
    label: "Database",
    problem: full
      ? {
          note: `The API uses ${used} of ${max}. Pages and jobs slow down when none is left.`,
          title: "Database connections are running out",
        }
      : null,
    state: share === null ? "Not reported yet" : `${used} of ${max} connections in use`,
    tone:
      share === null
        ? "off"
        : share >= DATABASE_BAD
          ? "bad"
          : full
            ? "warn"
            : "ok",
    usedPercent: share === null ? null : share * 100,
  };
}

/** Connections in use that count as many, and as too many. */
export function databaseLimits(
  max: number,
): { bad: number; warn: number } | null {
  return max > 0
    ? { bad: max * DATABASE_BAD, warn: max * DATABASE_WARN }
    : null;
}

/** Waiting work that counts as a backlog, and as a serious one. */
export function queueLimits(
  capacity: SystemDashboardRecord["capacity"],
): { bad: number; warn: number } | null {
  const { dispatcher_batch: batch, dispatcher_in_flight: atOnce } = capacity;
  const bad = batch ?? atOnce;
  if (bad === null) return null;
  return { bad, warn: Math.min(bad, Math.ceil((atOnce ?? bad) * 0.5)) };
}

function jobsHealth({ capacity, current }: SystemDashboardRecord): HealthArea {
  const waiting = current.dispatch.queue_depth;
  const running = current.targets.running + current.targets.dispatching;
  const limits = queueLimits(capacity);
  const tone: Tone =
    limits !== null && waiting >= limits.bad
      ? "bad"
      : limits !== null && waiting >= limits.warn
        ? "warn"
        : waiting > 0 || running > 0
          ? "info"
          : "ok";
  const backlog = tone === "bad" || tone === "warn";
  return {
    id: "jobs",
    label: "Jobs",
    problem: backlog
      ? {
          note: `${serverCount(waiting)} ${waiting === 1 ? "waits" : "wait"}${
            capacity.dispatcher_in_flight === null
              ? ""
              : `, and at most ${capacity.dispatcher_in_flight} are worked on at once`
          }.`,
          title: "Jobs are waiting to start",
        }
      : null,
    state: backlog
      ? `${waiting} waiting, ${running} running`
      : waiting === 0 && running === 0
        ? "Nothing is waiting"
        : `${running} running, ${waiting} waiting`,
    tone,
    usedPercent: null,
  };
}

function gatewayHealth(dashboard: SystemDashboardRecord): HealthArea {
  const events = dashboard.current.gateway_events;
  const base = { id: "gateway", label: "Gateway", usedPercent: null } as const;
  if (events.status === "unavailable") {
    return {
      ...base,
      problem: {
        note: "The API could not read gateway metrics. Check the gateway and its control connection.",
        title: "The gateway does not answer",
      },
      state: "Does not answer",
      tone: "bad",
    };
  }
  const oldest = events.oldest_event_age_secs;
  const waiting = Math.max(
    events.current_queue_depth ?? 0,
    oldest === null ? 0 : 1,
  );
  const state =
    waiting === 0
      ? "Delivers without delay"
      : `${eventCount(waiting)} waiting${oldest === null ? "" : `, the oldest for ${formatDuration(oldest)}`}`;
  const lost = gatewayLosses(dashboard);
  if (lost.serious > 0) {
    const late = lost.serious - lost.refused;
    return {
      ...base,
      problem: {
        note: [
          lost.refused > 0 &&
            `The API refused ${eventCount(lost.refused)} from jobs or terminals in the selected period. Later results can still arrive. Check output delivery for recent causes.`,
          late > 0 &&
            `The API did not take ${eventCount(late)} in time in the selected period. Some job results or states may be missing.`,
        ]
          .filter(Boolean)
          .join(" "),
        title:
          lost.refused === lost.serious
            ? "The API refused output"
            : "The gateway lost events",
      },
      state:
        lost.refused === lost.serious
          ? `Refused ${eventCount(lost.refused)}`
          : `Lost ${eventCount(lost.serious)}`,
      tone: "bad",
    };
  }
  if (oldest !== null && oldest >= GATEWAY_WAIT_WARN_SECS) {
    return {
      ...base,
      problem: {
        note: `The oldest has waited ${formatDuration(oldest)}. Check API connectivity, database capacity and output delivery.`,
        title: "Results and metrics arrive late",
      },
      state,
      tone: oldest >= GATEWAY_WAIT_BAD_SECS ? "bad" : "warn",
    };
  }
  const share = lost.metrics / Math.max(1, lost.metrics + lost.delivered);
  if (
    lost.metrics >= METRICS_DROPPED_LEAST &&
    share >= METRICS_DROPPED_SHARE
  ) {
    return {
      ...base,
      problem: {
        note: `The gateway dropped ${lost.metrics} metric reports in the selected period, ${Math.round(share * 100)}% of its events. Charts have gaps. The API or its database is too slow.`,
        title: "Metrics are being dropped",
      },
      state: "Drops metrics",
      tone: "warn",
    };
  }
  return { ...base, problem: null, state, tone: waiting > 0 ? "info" : "ok" };
}

function workerHealth({ current }: SystemDashboardRecord): HealthArea {
  const overdue = current.targets.deadline_expired_active;
  return {
    id: "worker",
    label: "Worker",
    problem:
      overdue > 0
        ? {
            note: `${serverCount(overdue)} ${overdue === 1 ? "is" : "are"} past the time limit of a job that is still open. Check that the worker is running.`,
            title: "Jobs are not being closed",
          }
        : null,
    // Jobs for offline servers run out of time every day. That is no problem of
    // the worker, so the page lists it as a number only.
    state:
      overdue > 0
        ? `${serverCount(overdue)} past the time limit`
        : "Closes jobs on time",
    tone: overdue > 0 ? "bad" : "ok",
    usedPercent: null,
  };
}

/* Gateway counters ------------------------------------------------------------------ */

export type GatewayLosses = {
  /** Events that arrived, to judge the others by. */
  delivered: number;
  /** Metric reports that were dropped; the next report replaces them. */
  metrics: number;
  /** Permanent refusals, distinct from capacity or age losses. */
  refused: number;
  /** Job results and states that never reached the control plane. */
  serious: number;
};

/**
 * The gateway counts from its last start, so its totals never go down. Only
 * what was added within the selected period is news.
 */
export function gatewayLosses(dashboard: SystemDashboardRecord): GatewayLosses {
  const { gateway_events: events } = dashboard.current;
  const added = (metric: string, current: number | null) =>
    counterIncrease(pointsOf(dashboard.series, metric), current);
  const full =
    added(
      "gateway_events.dropped_by_reason.global_queue_full",
      events.dropped_by_reason.global_queue_full,
    ) +
    added(
      "gateway_events.dropped_by_reason.target_queue_full",
      events.dropped_by_reason.target_queue_full,
    ) +
    added("gateway_events.expired_events", events.expired_events);
  const metrics = added(
    "gateway_events.telemetry_dropped_events",
    events.telemetry_dropped_events,
  );
  const critical = added(
    "gateway_events.critical_failures",
    events.critical_failures,
  );
  const refused = added(
    "gateway_events.refused_outputs",
    events.refused_outputs ?? null,
  );
  const outputs = (["command_output", "terminal_output"] as const).reduce(
    (total, kind) =>
      total +
      added(
        "gateway_events.dropped_by_kind." + kind,
        events.dropped_by_kind[kind] ?? null,
      ),
    0,
  );
  return {
    refused,
    delivered: added(
      "gateway_events.delivered_events",
      events.delivered_events,
    ),
    metrics,
    // By-kind counts already include the refused outputs. Older histories
    // may only have reason counters. Avoid adding the same drop twice.
    // Other kinds are only refused after a new connection of the same agent
    // has replaced theirs. That loses nothing.
    serious: Math.max(
      outputs,
      Math.max(critical, full - metrics, 0) + refused,
    ),
  };
}

function pointsOf(
  series: readonly SystemMetricSeriesRecord[],
  metric: string,
): SystemMetricPointRecord[] {
  return series.find((entry) => entry.metric === metric)?.points ?? [];
}

/** How much a counter grew. A smaller value means it started again at zero. */
export function counterIncrease(
  points: readonly Pick<SystemMetricPointRecord, "latest_value">[],
  current: number | null,
): number {
  const values = points.map((point) => point.latest_value);
  if (current !== null) values.push(current);
  let increase = 0;
  for (let index = 1; index < values.length; index += 1) {
    const step = values[index] - values[index - 1];
    increase += step >= 0 ? step : values[index];
  }
  return Math.round(increase);
}

/** The rules in words, for people who ask why something is marked. */
export function healthRuleTexts(
  capacity: SystemDashboardRecord["capacity"],
): string[] {
  const limits = queueLimits(capacity);
  return [
    `Database: a warning from ${DATABASE_WARN * 100}% of the connections, serious from ${DATABASE_BAD * 100}%.`,
    limits
      ? `Jobs: a warning when ${limits.warn} servers wait, serious when ${limits.bad} wait.`
      : "Jobs: no limits are reported.",
    `Gateway: a warning when an event waits ${formatDuration(GATEWAY_WAIT_WARN_SECS)} or when ${METRICS_DROPPED_SHARE * 100}% of the events are dropped metric reports. Serious when an event waits ${formatDuration(GATEWAY_WAIT_BAD_SECS)}, or when a job result or state is lost.`,
    "Worker: serious when a job is past its time limit and still open.",
  ];
}

function eventCount(count: number): string {
  return `${count} event${count === 1 ? "" : "s"}`;
}
