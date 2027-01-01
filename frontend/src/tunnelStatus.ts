import {
  since,
  TUNNEL_SIDES,
  tunnelEnds,
  type EndContext,
  type TunnelEnd,
} from "./tunnelEnds";
import {
  cannotPingText,
  endProblem,
  pingProblem,
  words,
  type EndProblem,
} from "./tunnelReasons";
import type {
  TopologyGraph,
  TopologyGraphEdge,
  TunnelPlanRecord,
} from "./types";
import type { Tone } from "./ui/display";

/**
 * One answer to "how is this tunnel?" for the map, the list, the tunnel page
 * and the server page. The server decides the health of the line; this file
 * only puts it into words and says which end is meant.
 */

export type TunnelGroup =
  | "healthy"
  | "loading"
  | "off"
  | "problem"
  | "unconfirmed"
  | "working";

export type TunnelStatus = {
  /** A change is on its way to a server. */
  busy: boolean;
  /** Everything beyond the label, as one text for a tooltip. */
  detail: string | null;
  group: TunnelGroup;
  label: string;
  /** The same as `detail`, one thought per line. */
  lines: string[];
  /** A server did not get the current settings, so sending them again helps. */
  resend: boolean;
  tone: Tone;
};

export type TunnelStatusContext = EndContext & {
  /** Whether live state has been loaded at all. */
  live: "failed" | "loading" | "ready";
  /** The server is not connected, so an answer can take days. */
  offline?: (clientId: string) => boolean;
  suspended: (clientId: string) => boolean;
};

export function tunnelEdges(
  graph: TopologyGraph,
): ReadonlyMap<string, TopologyGraphEdge> {
  return new Map(graph.edges.map((edge) => [edge.plan_id, edge]));
}

/* The whole tunnel --------------------------------------------------------- */

export function tunnelStatus(
  plan: TunnelPlanRecord,
  edge: TopologyGraphEdge | undefined,
  context: TunnelStatusContext,
): TunnelStatus {
  const { live, name, offline = () => false, suspended } = context;
  const ends = tunnelEnds(plan, edge, context);
  const where = (matching: TunnelEnd[]) =>
    matching.length === ends.length
      ? "both servers"
      : name(matching[0].clientId);
  const failed = ends.filter((end) => end.delivery === "failed");
  const checking = ends.some((end) => end.delivery === "checking");
  const busy = ends.filter((end) => end.busy && end.delivery !== "checking");
  const unsent = ends.filter((end) => end.resend && !end.busy);
  const reasons = failed.map((end) => end.problem);
  const waitingFor = () => {
    const away = busy.filter((end) => offline(end.clientId));
    return away.length === busy.length
      ? [`Waiting for ${where(busy)} to connect.`]
      : [
          `Waiting for ${where(busy)}.`,
          ...away.map((end) => `${name(end.clientId)} is not connected.`),
        ];
  };

  if (!plan.enabled) {
    if (failed.length > 0) {
      return status("problem", "bad", `Removal failed on ${where(failed)}`, {
        lines: reasons,
        resend: true,
      });
    }
    if (checking) return status("loading", "off", "Checking", { busy: true });
    if (busy.length > 0) {
      return status("working", "info", "Turning off", {
        busy: true,
        lines: waitingFor(),
      });
    }
    if (unsent.length > 0) {
      const still = unsent.filter((end) => end.delivery === "removal_required");
      return still.length > 0
        ? status("problem", "warn", `Still on ${where(still)}`, { resend: true })
        : status(
            "problem",
            "warn",
            `Removal not sent to ${where(unsent)} yet`,
            { resend: true },
          );
    }
    const left = ends.filter((end) => end.problem);
    return left.length > 0
      ? commandFailed(left, where)
      : status("off", "off", "Off");
  }

  const paused = ends.filter((end) => suspended(end.clientId));
  if (paused.length > 0) {
    return status(
      "off",
      "off",
      paused.length === 2
        ? "Paused: both servers are suspended"
        : `Paused: ${name(paused[0].clientId)} is suspended`,
    );
  }

  const works = edge?.health === "healthy";
  if (failed.length > 0) {
    return works
      ? status("problem", "warn", `Last change failed on ${where(failed)}`, {
          lines: [
            ...reasons,
            "The tunnel still works with the previous settings.",
          ],
          resend: true,
        })
      : status("problem", "bad", `Apply failed on ${where(failed)}`, {
          lines: reasons,
          resend: true,
        });
  }
  if (checking && !works) {
    return status("loading", "off", "Checking", { busy: true });
  }
  if (busy.length > 0 && !works) {
    return status(
      "working",
      "info",
      plan.revision === 1 ? "Being set up" : "Applying",
      {
        busy: true,
        lines: waitingFor(),
      },
    );
  }
  if (unsent.length > 0) {
    return status("problem", "warn", `Not on ${where(unsent)} yet`, {
      resend: true,
    });
  }

  if (!edge && live === "loading") {
    return status("loading", "off", "Checking", { busy: true });
  }
  if (!edge && live === "failed") {
    return status("unconfirmed", "off", "State unavailable");
  }

  const problem = edge ? lineProblem(edge, name) : null;
  if (problem?.certain) {
    return status("problem", "warn", problem.label, { lines: problem.lines });
  }
  const commands = ends.filter(
    (end) => end.delivery === "applied" && end.raw && end.problem,
  );
  if (commands.length > 0) return commandFailed(commands, where);
  if (plan.connection_assessment === "disconnected") {
    return status("problem", "warn", "Marked disconnected by hand", {
      lines: [problem ? `${problem.label}.` : measured(edge)],
    });
  }
  if (plan.connection_assessment === "connected") {
    return status("healthy", "ok", "Marked connected by hand", {
      lines: [problem ? `${problem.label}.` : measured(edge)],
    });
  }
  if (problem) {
    return status("problem", "warn", problem.label, { lines: problem.lines });
  }
  if (works) {
    return status("healthy", "ok", "Healthy", {
      busy: busy.length > 0,
      lines: busy.length > 0 ? [`Updating ${where(busy)}.`] : [],
    });
  }
  return status("unconfirmed", "off", unconfirmedLabel(edge, name));
}

/** The tunnel did as asked, but a command that belongs to it did not work. */
function commandFailed(
  ends: TunnelEnd[],
  where: (matching: TunnelEnd[]) => string,
): TunnelStatus {
  return status("problem", "warn", `A command failed on ${where(ends)}`, {
    lines: ends.map((end) => end.problem),
    resend: true,
  });
}

function status(
  group: TunnelGroup,
  tone: Tone,
  label: string,
  extra: {
    busy?: boolean;
    lines?: ReadonlyArray<string | null>;
    resend?: boolean;
  } = {},
): TunnelStatus {
  const lines = [
    ...new Set(extra.lines?.filter((line): line is string => Boolean(line))),
  ];
  return {
    busy: extra.busy ?? false,
    detail: lines.join(" ") || null,
    group,
    label,
    lines,
    resend: extra.resend ?? false,
    tone,
  };
}

function measured(edge: TopologyGraphEdge | undefined): string {
  if (edge?.health === "healthy") return "Tests agree: it works both ways.";
  return "No test has checked it yet.";
}

type LineProblem = {
  /** False when only a ping or a missing report suggests it. */
  certain: boolean;
  label: string;
  lines: Array<string | null>;
};

/** The most telling reason why the server calls the line degraded. */
function lineProblem(
  edge: TopologyGraphEdge,
  name: (clientId: string) => string,
): LineProblem | null {
  if (edge.health !== "degraded") return null;
  const ends = TUNNEL_SIDES.map((side) => ({
    clientId: edge[`${side}_client_id`],
    ping:
      edge[`${side}_reachability_state`] === "probe_failed"
        ? pingProblem(edge[`${side}_reachability_reason`])
        : null,
    problem:
      edge[`${side}_runtime_state`] === "degraded"
        ? endProblem(edge[`${side}_runtime_reason`])
        : null,
    stale: edge[`${side}_runtime_state`] === "stale",
  }));
  for (const kind of ["offline", "interface", "script"] as const) {
    const matching = ends.filter((end) => end.problem?.kind === kind);
    if (matching.length === 0) continue;
    const first = matching[0].problem as EndProblem;
    const both = matching.length === 2;
    if (kind === "offline") {
      return {
        certain: true,
        label: both
          ? "Both servers are offline"
          : first.about(name(matching[0].clientId)),
        lines: [],
      };
    }
    return {
      certain: true,
      label: `${first.short} on ${both ? "both servers" : name(matching[0].clientId)}`,
      lines: [
        ...matching.map(({ problem }) => problem?.sentence ?? null),
        first.todo ?? null,
      ],
    };
  }
  if (edge.desired_missing_count > 0) {
    return {
      certain: true,
      label: "Interfaces or routes are missing",
      lines: ["The last status check did not find everything it should."],
    };
  }
  if (edge.stale_present_count > 0) {
    return {
      certain: true,
      label: "Old interfaces or routes are left",
      lines: [
        "The last status check found interfaces or routes that should be gone.",
      ],
    };
  }
  // A server without a ping program says nothing about the tunnel itself.
  const mute = ends.filter((end) => end.ping?.cannotPing);
  const failing = ends.filter((end) => end.ping && !end.ping.cannotPing);
  const cannotPing = mute.map((end) => cannotPingText(name(end.clientId)));
  if (failing.length > 0) {
    return {
      certain: false,
      label:
        failing.length === 2
          ? "Ping fails both ways"
          : `Ping fails from ${name(failing[0].clientId)}`,
      lines: cannotPing,
    };
  }
  if (mute.length > 0) {
    return {
      certain: false,
      label:
        mute.length === 2
          ? "Neither server can ping"
          : `${name(mute[0].clientId)} cannot ping`,
      lines: cannotPing,
    };
  }
  const silent = ends.filter((end) => end.stale);
  if (silent.length > 0) {
    return {
      certain: false,
      label: `No recent report from ${silent.length === 2 ? "both servers" : name(silent[0].clientId)}`,
      lines: [],
    };
  }
  return {
    certain: false,
    label: "The last status check found a problem",
    lines: edge.runtime_reasons.map((reason) => `${words(reason)}.`),
  };
}

function unconfirmedLabel(
  edge: TopologyGraphEdge | undefined,
  name: (clientId: string) => string,
): string {
  if (!edge) return "No live state yet";
  const silent = TUNNEL_SIDES.filter(
    (side) => edge[`${side}_runtime_state`] === "unknown",
  );
  if (silent.length > 0) {
    const never = silent.find(
      (side) => edge[`${side}_runtime_reason`] === "endpoint_never_seen",
    );
    if (never) return `${name(edge[`${never}_client_id`])} has never connected`;
    return `Waiting for a report from ${
      silent.length === 2 ? "both servers" : name(edge[`${silent[0]}_client_id`])
    }`;
  }
  const reach = TUNNEL_SIDES.map((side) => edge[`${side}_reachability_state`]);
  const reaching = TUNNEL_SIDES.find(
    (side) => edge[`${side}_reachability_state`] === "reachable",
  );
  if (reaching) return `Only tested from ${name(edge[`${reaching}_client_id`])}`;
  if (reach.includes("stale")) return "No recent ping";
  if (reach.every((state) => state === "not_configured")) return "Ping not set up";
  return "Not tested yet";
}

/* Live refresh ------------------------------------------------------------- */

/** How long a change is followed closely. An offline server may take days. */
export const SETTLING_MILLIS = 3 * 60_000;

/** True shortly after a change, until the tunnel is seen working or gone. */
export function tunnelsAreSettling(
  plans: readonly TunnelPlanRecord[],
  graph: TopologyGraph,
  now = Date.now(),
): boolean {
  const edges = tunnelEdges(graph);
  return plans.some((plan) => {
    const edge = edges.get(plan.id);
    return tunnelEnds(plan, edge, { name: (id) => id, now }).some(
      (end) =>
        Math.min(since(end.changedAt, now), since(plan.updated_at, now)) <
          SETTLING_MILLIS &&
        (end.busy || (plan.enabled && edge?.health !== "healthy")),
    );
  });
}
