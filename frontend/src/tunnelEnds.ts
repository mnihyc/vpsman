import {
  deliveryReason,
  type SettingsAnswer,
  type TunnelAnswer,
} from "./settingsAnswer";
import { endProblem, pingProblem, words } from "./tunnelReasons";
import type {
  TopologyGraphEdge,
  TunnelEndpointSide,
  TunnelPlanRecord,
} from "./types";
import type { Tone } from "./ui/display";
import { timestampMillis } from "./utils";

/**
 * How a tunnel is on each of its two servers: did the settings arrive, does
 * the interface run, and does it reach the other end?
 */

export const TUNNEL_SIDES = ["left", "right"] as const;

export function otherSide(side: TunnelEndpointSide): TunnelEndpointSide {
  return side === "left" ? "right" : "left";
}

/** One server's side of a tunnel. */
export type TunnelEnd = {
  busy: boolean;
  /**
   * When the settings of this tunnel were applied, removed or refused there.
   * Null while the server's last answer is about something older.
   */
  changedAt: string | null;
  clientId: string;
  /** State of the settings, for logic only. */
  delivery: string;
  jobId: string | null;
  label: string;
  peerId: string;
  /** What is wrong at this end and what to do about it, in words. */
  problem: string | null;
  /** The same word for word as the server reported it. */
  raw: string | null;
  reach: {
    at: string | null;
    observationId: string | null;
    latencyMs: number | null;
    /** The server has no ping program. */
    cannotPing: boolean;
    label: string;
    reason: string | null;
    tone: Tone;
  };
  resend: boolean;
  /** Last report about the interface. */
  seenAt: string | null;
  side: TunnelEndpointSide;
  tone: Tone;
};

/** What a server answered to its settings, where that has been read. */
export type AnswerOf = (
  clientId: string,
  jobId: string | null,
) => SettingsAnswer | "loading" | null;

export type EndContext = {
  answer?: AnswerOf;
  name: (clientId: string) => string;
  now?: number;
};

/**
 * The control plane hands a change to its servers within seconds, and takes up
 * work that was left lying after half a minute. Until then "not sent yet" is
 * normal; after that somebody has to look.
 */
const HANDOVER_MILLIS = 60_000;

/** States in which the server's last job is about something else. */
const NOT_SENT: ReadonlySet<string> = new Set([
  "not_applied",
  "not_dispatched",
  "removal_required",
  "stale_pending",
]);

function tunnelEnd(
  plan: TunnelPlanRecord,
  side: TunnelEndpointSide,
  edge: TopologyGraphEdge | undefined,
  { answer, name, now = Date.now() }: EndContext,
): TunnelEnd {
  const config = plan[`${side}_runtime_config`];
  const clientId = plan[`${side}_client_id`];
  const refused = config.status === "failed";
  const given = refused ? (answer?.(clientId, config.job_id) ?? null) : null;
  // The job fails as a whole when another tunnel of the server does.
  const own =
    given && given !== "loading" ? given.tunnel(plan.id, plan.enabled) : null;
  const delivery =
    given === "loading"
      ? "checking"
      : own?.done
        ? plan.enabled
          ? "applied"
          : "removed"
        : deliveryNow(plan, config.status, config.updated_at, now);
  const about = !NOT_SENT.has(config.status) && delivery !== "absent";
  const changedAt = about ? config.updated_at : null;
  const state = plan.enabled ? deliveryWhenOn(delivery) : deliveryWhenOff(delivery);
  const running =
    plan.enabled && delivery === "applied"
      ? interfaceState(
          edge?.[`${side}_runtime_state`],
          edge?.[`${side}_runtime_reason`],
        )
      : null;
  const shown = own?.done && own.problem ? COMMAND_FAILED : (running ?? state);
  return {
    busy: state.busy ?? false,
    changedAt,
    clientId,
    delivery,
    jobId: about ? config.job_id : null,
    label: shown.label,
    peerId: plan[`${otherSide(side)}_client_id`],
    problem:
      refused && !(own?.done && !own.problem) && given !== "loading"
        ? refusalText(own, config.error, name(clientId), plan.enabled)
        : (running?.problem ?? null),
    raw: own?.problem?.raw || null,
    reach: reachability(plan.enabled, side, edge),
    resend: state.resend ?? false,
    seenAt: edge?.[`${side}_observed_at`] ?? null,
    side,
    tone: shown.tone,
  };
}

export function tunnelEnds(
  plan: TunnelPlanRecord,
  edge: TopologyGraphEdge | undefined,
  context: EndContext,
): [TunnelEnd, TunnelEnd] {
  return [
    tunnelEnd(plan, "left", edge, context),
    tunnelEnd(plan, "right", edge, context),
  ];
}

function deliveryNow(
  plan: TunnelPlanRecord,
  status: string,
  at: string | null,
  now: number,
): string {
  const fresh = since(plan.updated_at, now) < HANDOVER_MILLIS;
  // A tunnel that is off and unknown to the server needs nothing sent.
  if (
    fresh &&
    NOT_SENT.has(status) &&
    (plan.enabled || status !== "not_dispatched")
  ) {
    return "sending";
  }
  // "Removed" also covers a server that was never told about the tunnel.
  if (status === "removed" && since(at, now) > since(plan.updated_at, now)) {
    return "absent";
  }
  return status;
}

/** Why a server refused, or at least that it did. */
function refusalText(
  own: TunnelAnswer | null,
  error: string | null,
  server: string,
  enabled: boolean,
): string {
  if (own?.problem) {
    const { cause, todo } = own.problem;
    return [cause(server), todo].filter(Boolean).join(" ");
  }
  const reason = deliveryReason(error);
  if (reason) return `${server}: ${reason}.`;
  return enabled
    ? `${server} refused the settings.`
    : `${server} did not remove the tunnel.`;
}

type EndState = {
  busy?: boolean;
  label: string;
  problem?: string;
  resend?: boolean;
  tone: Tone;
};

const COMMAND_FAILED: EndState = { label: "A command failed", tone: "warn" };

function deliveryWhenOn(status: string): EndState {
  switch (status) {
    case "queued":
    case "pending":
    case "sending":
      return { busy: true, label: "Applying", tone: "info" };
    case "checking":
      return { busy: true, label: "Checking", tone: "off" };
    case "failed":
      return { label: "Apply failed", resend: true, tone: "bad" };
    case "stale_pending":
      return { label: "Needs to be sent again", resend: true, tone: "warn" };
    case "not_applied":
      return { label: "Not applied yet", resend: true, tone: "warn" };
    case "not_dispatched":
      return { label: "Not sent yet", resend: true, tone: "warn" };
    case "applied":
      return { label: "Applied", tone: "ok" };
    default:
      return { label: words(status), tone: "off" };
  }
}

function deliveryWhenOff(status: string): EndState {
  switch (status) {
    // The control plane ignores a repeat while a job is still waiting.
    case "queued":
    case "pending":
    case "sending":
      return { busy: true, label: "Removing", tone: "info" };
    case "checking":
      return { busy: true, label: "Checking", tone: "off" };
    case "failed":
      return { label: "Removal failed", resend: true, tone: "bad" };
    case "stale_pending":
      return { label: "Removal not sent yet", resend: true, tone: "warn" };
    case "removal_required":
      return { label: "Still on the server", resend: true, tone: "warn" };
    case "removed":
      return { label: "Removed", tone: "off" };
    case "absent":
    case "not_dispatched":
      return { label: "Not on the server", tone: "off" };
    default:
      return { label: words(status), resend: true, tone: "off" };
  }
}

function interfaceState(
  state: string | undefined,
  reason: string | null | undefined,
): EndState {
  switch (state) {
    case "healthy":
      return { label: "Up", tone: "ok" };
    case "degraded": {
      const problem = endProblem(reason);
      return { label: problem.short, problem: problem.sentence, tone: "warn" };
    }
    case "stale":
      return {
        label: "No recent report",
        problem: "The server has not reported for a while.",
        tone: "warn",
      };
    default:
      return {
        label: "No report yet",
        problem: endProblem(reason).sentence,
        tone: "off",
      };
  }
}

function reachability(
  enabled: boolean,
  side: TunnelEndpointSide,
  edge?: TopologyGraphEdge,
): TunnelEnd["reach"] {
  const state = enabled ? edge?.[`${side}_reachability_state`] : undefined;
  const at = edge?.[`${side}_reachability_observed_at`] ?? null;
  const observationId = edge?.[`${side}_reachability_observation_id`] ?? null;
  const latencyMs =
    state === "reachable"
      ? (edge?.[`${side}_reachability_latency_avg_ms`] ?? null)
      : null;
  const reach = (
    label: string,
    tone: Tone,
    extra: { cannotPing?: boolean; reason?: string | null } = {},
  ) => ({
    at,
    observationId,
    latencyMs,
    cannotPing: false,
    label,
    reason: null,
    tone,
    ...extra,
  });
  switch (state) {
    case "reachable":
      return reach("Reaches the other end", "ok");
    case "probe_failed": {
      const { cannotPing, text } = pingProblem(
        edge?.[`${side}_reachability_reason`],
      );
      return reach(cannotPing ? "Cannot ping" : "Ping fails", "warn", {
        cannotPing,
        reason: text,
      });
    }
    case "stale":
      return reach("No recent ping", "off");
    case "not_configured":
      return reach("Ping not set up", "off");
    default:
      return reach(enabled ? "Not pinged yet" : "Off", "off");
  }
}

/** Milliseconds since then. Infinite when the time is not known. */
export function since(at: string | null | undefined, now: number): number {
  const time = at ? timestampMillis(at) : Number.NaN;
  return Number.isNaN(time) ? Number.POSITIVE_INFINITY : now - time;
}
