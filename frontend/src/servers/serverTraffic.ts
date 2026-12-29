import type { TrafficAccountingRecord } from "../types";
import {
  trafficLimitingQuota,
  trafficNonTotalSelectorDirection,
  trafficQuotaState,
  trafficUnlimitedQuota,
} from "../utils";

/**
 * What a server's traffic counter says.
 * - `not_set_up`: nobody asked for counting. Not a problem.
 * - `incomplete`: set up only in part, or a counted interface never reported.
 * - `no_recent_data`: it counted, but a counted interface went quiet.
 */
export type TrafficState =
  | "counting"
  | "incomplete"
  | "no_recent_data"
  | "not_set_up"
  | "period_ended"
  | "unknown"
  | "waiting";

export type ServerTraffic = {
  /** Which direction the quota or the counter is about. */
  direction: "Max" | "RX" | "TX" | "Total" | null;
  /** The control plane reports more than 100% of a quota. */
  over: boolean;
  /** Share of the quota that is closest to its limit, as the API reports it. */
  percent: number | null;
  /** Why counting is incomplete or old, in words. */
  problem: string | null;
  quotaBytes: number | null;
  record: TrafficAccountingRecord | null;
  state: TrafficState;
  unlimited: boolean;
  /** Counted so far. Null until both interfaces and a reset day are set. */
  usedBytes: number | null;
};

export type TrafficPeriod = {
  cycle_end?: string | null;
  reset_day?: number | null;
};

/** A missing reset day can still have fallback bounds from accounting.
 * No-reset plans count across all retained samples. Neither expires here. */
export function trafficPeriodEnd(period?: TrafficPeriod | null): number | null {
  if (!period?.cycle_end || (period.reset_day ?? 0) <= 0) return null;
  const end = Date.parse(period.cycle_end);
  return Number.isFinite(end) ? end : null;
}

export function hasTrafficReading(
  state: string,
  lastSample?: string | null,
): boolean {
  return (
    state === "ok" ||
    state === "stale" ||
    (state === "incomplete" && Boolean(lastSample))
  );
}

export function serverTraffic(
  record: TrafficAccountingRecord | null | undefined,
  now = Date.now(),
): ServerTraffic {
  if (!record) {
    return {
      direction: null,
      over: false,
      percent: null,
      problem: null,
      quotaBytes: null,
      record: null,
      state: "unknown",
      unlimited: false,
      usedBytes: null,
    };
  }
  const configured = record.selectors.length > 0 && record.reset_day !== null;
  const end = trafficPeriodEnd(record);
  const state =
    configured && end !== null && now >= end
      ? "period_ended"
      : trafficState(record);
  // A partial reading can still be useful, including after going over quota.
  // Never count the API's placeholder zeros for streams yet to report.
  const counted =
    configured &&
    state !== "period_ended" &&
    hasTrafficReading(record.state, record.last_sample_at);
  const limiting = counted ? trafficLimitingQuota(record) : null;
  const unlimited =
    counted && trafficQuotaState(record) === "unlimited"
      ? trafficUnlimitedQuota(record)
      : null;
  const percent =
    counted && limiting && isAmount(record.cycle_percent)
      ? record.cycle_percent
      : null;
  const quota = limiting ?? unlimited;
  return {
    direction:
      quota?.direction && quota.direction !== "Total"
        ? quota.direction
        : counted
          ? (trafficNonTotalSelectorDirection(record) ??
            quota?.direction ??
            null)
          : null,
    over: percent !== null && percent > 100,
    percent,
    problem:
      state === "incomplete" || state === "no_recent_data"
        ? trafficProblem(record.incomplete_reasons[0])
        : null,
    quotaBytes: limiting?.quota ?? null,
    record,
    state,
    unlimited: unlimited !== null,
    usedBytes: counted
      ? (limiting?.used ??
        unlimited?.used ??
        (isAmount(record.total_bytes) ? record.total_bytes : null))
      : null,
  };
}

function trafficState(record: TrafficAccountingRecord): TrafficState {
  if (record.state === "incomplete") {
    return record.selectors.length === 0 && record.reset_day === null
      ? "not_set_up"
      : "incomplete";
  }
  if (record.state === "stale") return "no_recent_data";
  return record.state === "ok" ? "counting" : "waiting";
}

/** The API's reason (repository_alert_policies.rs) as a sentence. */
export function trafficProblem(reason: string | undefined): string | null {
  if (!reason) return null;
  if (reason === "traffic.reset_day missing") return "No reset day is set";
  if (reason === "traffic.selectors missing") return "No interface is chosen";
  if (reason === "traffic.selectors have no eligible interfaces") {
    return "None of the chosen interfaces can be counted";
  }
  const missing = /^(\S+) sample missing$/.exec(reason);
  if (missing)
    return `${interfaceName(missing[1])} has not reported traffic yet`;
  const stale = /^(\S+) sample stale$/.exec(reason);
  if (stale) return `${interfaceName(stale[1])} stopped reporting traffic`;
  const invalid = /^(\S+) invalid: (.+)$/.exec(reason);
  if (invalid) return `The rule ${invalid[1]} cannot be used: ${invalid[2]}`;
  return reason;
}

/** "tunnel:gre1+tx" is counted on interface gre1. */
function interfaceName(selector: string): string {
  return selector.replace(/^(?:host|tunnel):/, "").replace(/\+.*$/, "");
}

function isAmount(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
