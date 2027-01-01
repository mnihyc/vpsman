import { ApiResponseError } from "../api";
import { errorText } from "../errorText";
import { comparePingTargetDisplayOrder } from "../pingTargetDisplay";
import { parseSearchExpression } from "../searchExpression";
import type {
  AgentView,
  MonitoringCardView,
  PingTargetMutationRequest,
  PingTargetView,
  RuntimeConfigDispatchRecord,
} from "../types";
import type { Tone } from "../ui/display";

/* The form ------------------------------------------------------------------- */

export type PingDraft = {
  enabled: boolean;
  host: string;
  kind: "icmp" | "tcp";
  name: string;
  /** As typed. It only counts for TCP. */
  port: string;
  /** Selector expression. */
  servers: string;
};

export const NEW_PING_DRAFT: PingDraft = {
  enabled: true,
  host: "",
  kind: "icmp",
  name: "",
  port: "",
  servers: "*",
};

export function pingDraftOf(target: PingTargetView): PingDraft {
  return {
    enabled: target.enabled,
    host: target.host,
    kind: target.probe_kind === "tcp" ? "tcp" : "icmp",
    name: target.name,
    port: target.port === null ? "" : String(target.port),
    servers: target.selector_expression,
  };
}

export function samePingDraft(left: PingDraft, right: PingDraft): boolean {
  return (
    left.enabled === right.enabled &&
    left.host.trim() === right.host.trim() &&
    left.kind === right.kind &&
    left.name.trim() === right.name.trim() &&
    (left.kind === "icmp" || left.port.trim() === right.port.trim()) &&
    left.servers.trim() === right.servers.trim()
  );
}

export type PingProblems = Partial<
  Record<"host" | "name" | "port" | "servers", string>
>;

/** Limits of the control plane, in bytes. */
const NAME_LIMIT = 128;
const HOST_LIMIT = 253;
const SELECTOR_LIMIT = 4_096;

export function pingProblems(draft: PingDraft): PingProblems {
  const problems: PingProblems = {};
  const name = draft.name.trim();
  if (!name) problems.name = "Enter a name.";
  else if (bytes(name) > NAME_LIMIT) {
    problems.name = `Use at most ${NAME_LIMIT} characters.`;
  }
  const host = hostProblem(draft.host.trim());
  if (host) problems.host = host;
  if (draft.kind === "tcp" && !validPort(draft.port)) {
    problems.port = "Enter a port from 1 to 65,535.";
  }
  const servers = serversProblem(draft.servers, SELECTOR_LIMIT);
  if (servers) problems.servers = servers;
  return problems;
}

export function serversProblem(
  expression: string,
  limit: number,
): string | null {
  const trimmed = expression.trim();
  if (!trimmed) return "Choose at least one server or tag.";
  const mistake = parseSearchExpression(trimmed).error;
  if (mistake) return `The expression has a mistake: ${mistake}`;
  return bytes(trimmed) > limit ? "The expression is too long." : null;
}

/** What people paste most often instead of a bare name or address. */
function hostProblem(host: string): string | null {
  if (!host) return "Enter a host name or an IP address.";
  if (bytes(host) > HOST_LIMIT) return "This name is too long.";
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(host) || host.includes("/")) {
    return "Enter only the host name or IP address, without https:// or a path.";
  }
  const bare = host.replace(/^\[|\]$/g, "");
  if (/^[0-9a-f:.]*:[0-9a-f:.]*:[0-9a-f:.]*$/i.test(bare)) return null;
  if (/:\d*$/.test(host)) {
    return "Leave out the port here. Choose TCP to check a port.";
  }
  const label = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/i;
  return bare.split(".").every((part) => label.test(part))
    ? null
    : "This is not a host name or an IP address.";
}

function validPort(value: string): boolean {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65_535;
}

function bytes(value: string): number {
  return new TextEncoder().encode(value).length;
}

/* Saving --------------------------------------------------------------------- */

export function uniqueSorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort();
}

function pingRequest(
  draft: PingDraft,
  clientIds: Iterable<string>,
): PingTargetMutationRequest {
  return {
    name: draft.name.trim(),
    host: draft.host.trim(),
    probe_kind: draft.kind,
    port: draft.kind === "tcp" ? Number(draft.port) : null,
    enabled: draft.enabled,
    selector_expression: draft.servers.trim(),
    target_client_ids: uniqueSorted(clientIds),
    confirmed: true,
  };
}

/** A save as it was reviewed. Nothing typed later can change it. */
export type PingReview = {
  /** Null for a new target. */
  original: PingTargetView | null;
  request: PingTargetMutationRequest;
  servers: AgentView[];
  /** The servers were worked out anew, not taken over. */
  serversResolved: boolean;
  startsNewHistory: boolean;
};

/** Which servers check it is decided anew only when the choice was changed. */
export function needsServers(
  draft: PingDraft,
  original: PingTargetView | null,
): boolean {
  return (
    original === null ||
    draft.servers.trim() !== original.selector_expression.trim()
  );
}

export function pingReview(
  draft: PingDraft,
  original: PingTargetView | null,
  servers: AgentView[],
): PingReview {
  const request = pingRequest(
    draft,
    servers.map((server) => server.id),
  );
  return {
    original,
    request,
    servers,
    serversResolved: needsServers(draft, original),
    startsNewHistory: Boolean(
      original &&
      (original.host !== request.host ||
        original.probe_kind !== request.probe_kind ||
        original.port !== (request.port ?? null) ||
        original.enabled !== request.enabled),
    ),
  };
}

/**
 * The answer to a save does not look at the choice of servers again, unless
 * the save itself did. What was known about it before stays valid.
 */
export function savedPingTarget(
  returned: PingTargetView,
  review: Pick<PingReview, "original" | "serversResolved">,
): PingTargetView {
  if (review.serversResolved) {
    return {
      ...returned,
      target_update_available: false,
      target_update_evidence_available: true,
    };
  }
  return review.original
    ? keepServerCheck(returned, review.original)
    : returned;
}

export function keepServerCheck(
  returned: PingTargetView,
  known: PingTargetView,
): PingTargetView {
  return {
    ...returned,
    target_update_available: known.target_update_available,
    target_update_evidence_available: known.target_update_evidence_available,
  };
}

export function withPingTarget(
  targets: readonly PingTargetView[],
  next: PingTargetView,
): PingTargetView[] {
  const known = targets.some((target) => target.id === next.id);
  const records = known
    ? targets.map((target) => (target.id === next.id ? next : target))
    : [...targets, next];
  return records.sort(byPingOrder);
}

export function byPingOrder(
  left: PingTargetView,
  right: PingTargetView,
): number {
  return (
    comparePingTargetDisplayOrder(left, right) ||
    left.name.localeCompare(right.name)
  );
}

export function serversChange(
  changes: ReadonlyArray<{
    added_client_ids: string[];
    removed_client_ids: string[];
  }>,
): boolean {
  return changes.some(
    (change) =>
      change.added_client_ids.length > 0 ||
      change.removed_client_ids.length > 0,
  );
}

/* What became of a change ------------------------------------------------------ */

export type SyncOutcome = {
  failed: Array<{ clientId: string; reason: string }>;
  /** Servers the change is on its way to. */
  sent: number;
};

/** A change is saved first and then sent to each server. */
export function syncOutcome(
  records: readonly RuntimeConfigDispatchRecord[],
): SyncOutcome {
  const failed = records.filter((record) => record.status !== "queued");
  return {
    failed: failed.map((record) => ({
      clientId: record.client_id,
      reason: record.error?.trim() || "The control plane did not say why.",
    })),
    sent: records.length - failed.length,
  };
}

export type PingTargetState = {
  /** More about it, for a tooltip and the detail. */
  detail: string | null;
  label: string;
  /** Problems first. */
  rank: number;
  tone: Tone;
};

/** What a target does right now, in a few words. */
export function pingTargetState(
  target: PingTargetView,
  outcome?: SyncOutcome,
): PingTargetState {
  if (outcome && outcome.failed.length > 0) {
    return {
      detail: "Saved, but not every server got the change.",
      label: `Failed on ${outcome.failed.length}`,
      rank: 0,
      tone: "bad",
    };
  }
  const state =
    outcome && outcome.sent > 0 ? "queued" : target.runtime_sync.state;
  if (state === "failed") {
    return {
      detail:
        "At least one server could not apply its latest settings. Configuration shows which one and why.",
      label: "Failed on some servers",
      rank: 0,
      tone: "bad",
    };
  }
  if (state === "queued") {
    return {
      detail: "The change is on its way to the servers.",
      label: "Applying",
      rank: 2,
      tone: "info",
    };
  }
  if (!target.enabled) {
    return {
      detail:
        state === "stale"
          ? "Some servers do not know yet and still check it."
          : null,
      label: "Paused",
      rank: 5,
      tone: "off",
    };
  }
  switch (state) {
    case "applied":
      return { detail: null, label: "Active", rank: 4, tone: "ok" };
    case "stale":
      return {
        detail:
          "Some servers still work with older settings. They get the new ones when they connect.",
        label: "Not on all servers yet",
        rank: 1,
        tone: "warn",
      };
    case "not_applicable":
      return {
        detail: "No server checks this target.",
        label: "No servers",
        rank: 1,
        tone: "off",
      };
    default:
      return {
        detail: "No server has confirmed these settings so far.",
        label: "Not confirmed yet",
        rank: 3,
        tone: "off",
      };
  }
}

export function isApplying(
  target: PingTargetView,
  outcome?: SyncOutcome,
): boolean {
  return outcome ? outcome.sent > 0 : target.runtime_sync.state === "queued";
}

/* Results right now --------------------------------------------------------------- */

export type PingNow = {
  /** Servers that show this target on their card and are answered. */
  answered: number;
  latencyMs: number | null;
  /** Mean of the servers that are answered. */
  lossRatio: number | null;
  silent: number;
};

/** Three missed minutes are a problem; before that the last result counts. */
const RESULT_AGE_MS = 3 * 60_000;

/** The cards carry a result only for the one target each of them shows. */
export function pingNow(
  cards: Iterable<MonitoringCardView>,
  targetId: string,
  now = Date.now(),
): PingNow | null {
  const latencies: number[] = [];
  let lost = 0;
  let answered = 0;
  let silent = 0;
  for (const { client, primary_ping: ping } of cards) {
    if (
      !ping ||
      ping.target_id !== targetId ||
      !ping.enabled ||
      ping.checked_at === null ||
      client.status !== "online" ||
      now - Date.parse(ping.checked_at) > RESULT_AGE_MS
    ) {
      continue;
    }
    if (["down", "error", "failed", "timeout"].includes(ping.state)) {
      silent += 1;
      continue;
    }
    answered += 1;
    lost += ping.loss_ratio ?? 0;
    if (ping.latency_avg_ms !== null) latencies.push(ping.latency_avg_ms);
  }
  if (answered + silent === 0) return null;
  return {
    answered,
    latencyMs: median(latencies),
    lossRatio: answered === 0 ? null : lost / answered,
    silent,
  };
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

/* Words ---------------------------------------------------------------------------- */

export function pingAddress(
  target: Pick<PingTargetView, "host" | "port" | "probe_kind">,
): string {
  const host =
    target.port !== null && target.host.includes(":")
      ? `[${target.host}]`
      : target.host;
  return target.port === null ? host : `${host}:${target.port}`;
}

export function pingKind(target: Pick<PingTargetView, "probe_kind">): string {
  return target.probe_kind === "tcp" ? "TCP" : "ICMP";
}

type Refusal = { field?: keyof PingProblems; message: string };

const CHANGED =
  "Someone changed this ping target in the meantime. Look at it again and repeat what you wanted to do.";

const REFUSALS: Record<string, Refusal> = {
  invalid_selector_expression: {
    field: "servers",
    message: "The expression for the servers has a mistake.",
  },
  ping_target_display_stale: { message: CHANGED },
  ping_target_display_unknown: { message: CHANGED },
  ping_target_host_invalid: {
    field: "host",
    message: "This is not a host name or an IP address.",
  },
  ping_target_name_invalid: {
    field: "name",
    message: `Use 1 to ${NAME_LIMIT} characters.`,
  },
  ping_target_not_found: {
    message: "This ping target was deleted in the meantime.",
  },
  ping_target_preview_stale: {
    message:
      "The servers that match changed since you looked at them. Close this and check them again.",
  },
  ping_target_resolution_stale: {
    message:
      "Other servers match your choice now than a moment ago. Close this and check them again.",
  },
  ping_target_tcp_port_required: {
    field: "port",
    message: "Enter a port from 1 to 65,535.",
  },
  ping_target_update_stale: { message: CHANGED },
  selector_targets_unavailable: {
    message:
      "The control plane could not work out which servers match. Nothing was changed. Try again.",
  },
};

/** Refusals of the control plane in words, and where to fix them. */
export function pingRefusal(
  error: unknown,
  serverName: (clientId: string) => string,
): Refusal {
  if (error instanceof ApiResponseError) {
    const full = /ping_targets_per_client_too_many:(.+)$/.exec(
      error.detail?.trim() ?? "",
    );
    if (full) {
      return {
        field: "servers",
        message: `${serverName(full[1])} already checks 16 ping targets, which is the most for one server. Leave it out or remove another target from it.`,
      };
    }
    const known = REFUSALS[error.code];
    if (known) return known;
  }
  return { message: errorText(error) };
}
