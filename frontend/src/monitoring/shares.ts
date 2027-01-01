import { ApiResponseError } from "../api";
import { errorText } from "../errorText";
import type {
  AgentView,
  CreateMonitoringShareRequest,
  MonitoringShareRevisionView,
  MonitoringShareView,
  MonitoringShareVisibilityView,
  UpdateMonitoringShareRequest,
} from "../types";
import { timestampMillis } from "../utils";
import { serversProblem } from "./pingTargets";

/* State ------------------------------------------------------------------------ */

export type ShareStatus = "active" | "expired" | "revoked";

/** A page that ran out counts as expired before the list is read again. */
export function shareStatus(
  share: Pick<MonitoringShareView, "expires_at" | "revoked_at" | "status">,
  now = Date.now(),
): ShareStatus {
  if (share.revoked_at || share.status === "revoked") return "revoked";
  if (share.status === "expired" || timestampMillis(share.expires_at) <= now) {
    return "expired";
  }
  return "active";
}

export function sharesByStatus(
  shares: readonly MonitoringShareView[],
  now = Date.now(),
): Record<ShareStatus, MonitoringShareView[]> {
  const grouped: Record<ShareStatus, MonitoringShareView[]> = {
    active: [],
    expired: [],
    revoked: [],
  };
  for (const share of shares) grouped[shareStatus(share, now)].push(share);
  return grouped;
}

/* What visitors see -------------------------------------------------------------- */

export type ShareVisibility = MonitoringShareVisibilityView;
export type ShareField = keyof ShareVisibility;

const NEW_SHARE_VISIBILITY: ShareVisibility = {
  billing: false,
  detail_history: true,
  identity_context: false,
  network: true,
  ping: true,
  resources: true,
  system_information: false,
  traffic: true,
};

export type ShareChoice = {
  field: ShareField;
  hint: string;
  label: string;
  /** Name in a list of several. */
  short: string;
};

export const SHARE_METRICS: readonly ShareChoice[] = [
  {
    field: "resources",
    hint: "CPU, memory, disk and load",
    label: "Resources",
    short: "resources",
  },
  {
    field: "network",
    hint: "Data received and sent per second",
    label: "Network speed",
    short: "network",
  },
  {
    field: "traffic",
    hint: "Data used, the limit and when it resets",
    label: "Traffic",
    short: "traffic",
  },
  {
    field: "ping",
    hint: "Latency and packet loss, with the names of the ping targets",
    label: "Ping results",
    short: "ping",
  },
];

export const SHARE_FACTS: readonly ShareChoice[] = [
  {
    field: "system_information",
    hint: "Operating system, CPU model, kernel and uptime",
    label: "System",
    short: "system",
  },
  {
    field: "identity_context",
    hint: "Provider, product name, country and region. No other tags",
    label: "Provider and location",
    short: "location",
  },
  {
    field: "billing",
    hint: "Price and billing period",
    label: "Price",
    short: "price",
  },
];

/** History needs something it can show. */
export function mayShowHistory(visibility: ShareVisibility): boolean {
  return (
    visibility.system_information ||
    visibility.resources ||
    visibility.network ||
    visibility.traffic ||
    visibility.ping
  );
}

/**
 * What visitors get. A form keeps the wish for history while nothing is chosen
 * that has one, so it comes back together with the first metric.
 */
export function shownVisibility(wished: ShareVisibility): ShareVisibility {
  return mayShowHistory(wished)
    ? { ...wished }
    : { ...wished, detail_history: false };
}

/** "Resources, traffic, ping, history". Null when it is only names. */
export function visibilityText(visibility: ShareVisibility): string | null {
  const parts = [...SHARE_METRICS, ...SHARE_FACTS]
    .filter(({ field }) => visibility[field])
    .map(({ short }) => short);
  if (visibility.detail_history) parts.push("history");
  const text = parts.join(", ");
  return text ? text[0].toUpperCase() + text.slice(1) : null;
}

const HISTORY: Pick<ShareChoice, "field" | "label"> = {
  field: "detail_history",
  label: "History",
};

/** Everything a page can show, split by whether this one does. */
export function visibilityLabels(visibility: ShareVisibility): {
  hidden: string[];
  shown: string[];
} {
  const choices = [...SHARE_METRICS, ...SHARE_FACTS, HISTORY];
  const labels = (shown: boolean) =>
    choices
      .filter(({ field }) => visibility[field] === shown)
      .map(({ label }) => label);
  return { hidden: labels(false), shown: labels(true) };
}

/* The form ------------------------------------------------------------------------ */

export type ShareDraft = {
  /** How long the link works. Only for a new page. */
  expiresInSecs: number | null;
  name: string;
  /** Selector expression. */
  servers: string;
  visibility: ShareVisibility;
};

const HOUR = 3_600;
export const DAY = 24 * HOUR;
const MIN_SHARE_SECS = 60;
const MAX_SHARE_SECS = 365 * DAY;

export const SHARE_PERIODS: ReadonlyArray<{ label: string; secs: number }> = [
  { label: "1 hour", secs: HOUR },
  { label: "1 day", secs: DAY },
  { label: "1 week", secs: 7 * DAY },
  { label: "30 days", secs: 30 * DAY },
];

/** Only an explicit selection or an active server filter seeds a new page. */
export function newShareDraft(servers: string | null): ShareDraft {
  return {
    expiresInSecs: DAY,
    name: "",
    servers: servers?.trim() ?? "",
    visibility: { ...NEW_SHARE_VISIBILITY },
  };
}

export function shareDraftOf(share: MonitoringShareView): ShareDraft {
  return {
    expiresInSecs: DAY,
    name: share.name,
    servers: share.selector_expression,
    visibility: { ...share.visibility },
  };
}

export function sameShareDraft(left: ShareDraft, right: ShareDraft): boolean {
  const [seen, others] = [left, right].map((draft) =>
    shownVisibility(draft.visibility),
  );
  return (
    left.expiresInSecs === right.expiresInSecs &&
    left.name.trim() === right.name.trim() &&
    left.servers.trim() === right.servers.trim() &&
    (Object.keys(seen) as ShareField[]).every(
      (field) => seen[field] === others[field],
    )
  );
}

export type ShareProblems = Partial<
  Record<"expires" | "name" | "servers", string>
>;

/** Limits of the control plane, in bytes. */
const NAME_LIMIT = 128;
const SELECTOR_LIMIT = 65_535;

export function shareProblems(
  draft: ShareDraft,
  isNew: boolean,
): ShareProblems {
  const problems: ShareProblems = {};
  const name = draft.name.trim();
  if (!name) problems.name = "Enter a name.";
  else if (new TextEncoder().encode(name).length > NAME_LIMIT) {
    problems.name = `Use at most ${NAME_LIMIT} characters.`;
  }
  const servers = serversProblem(draft.servers, SELECTOR_LIMIT);
  if (servers) problems.servers = servers;
  if (isNew && !isSharePeriod(draft.expiresInSecs)) {
    problems.expires = PERIOD_PROBLEM;
  }
  return problems;
}

export const PERIOD_PROBLEM = "Choose a time from 1 minute to 365 days.";

export function isSharePeriod(secs: number | null): secs is number {
  return (
    secs !== null &&
    Number.isSafeInteger(secs) &&
    secs >= MIN_SHARE_SECS &&
    secs <= MAX_SHARE_SECS
  );
}

/** When a page ends after it was extended. A year from now is the most. */
export function extendedUntil(
  share: Pick<MonitoringShareView, "expires_at">,
  secs: number,
  now = Date.now(),
): number {
  return Math.min(
    timestampMillis(share.expires_at) + secs * 1_000,
    now + MAX_SHARE_SECS * 1_000,
  );
}

/* Requests ---------------------------------------------------------------------- */

export function createShareRequest(
  draft: ShareDraft & { expiresInSecs: number },
  servers: readonly AgentView[],
): CreateMonitoringShareRequest {
  return {
    confirmed: true,
    expires_in_secs: draft.expiresInSecs,
    name: draft.name.trim(),
    selector_expression: draft.servers.trim(),
    target_client_ids: servers.map((server) => server.id),
    visibility: shownVisibility(draft.visibility),
  };
}

/** Asks what would change. The same request is sent again to apply it. */
export function editShareRequest(
  draft: ShareDraft,
  share: MonitoringShareView,
  servers: readonly AgentView[],
): UpdateMonitoringShareRequest {
  return {
    confirmed: false,
    expected_updated_at: share.updated_at,
    name: draft.name.trim(),
    selector_expression: draft.servers.trim(),
    target_client_ids: servers.map((server) => server.id),
    visibility: shownVisibility(draft.visibility),
  };
}

/**
 * The link carries the key to the page, so it belongs in the fragment, which
 * no server ever sees, and nothing of the current address goes along.
 */
export function shareLink(fragmentPath: string, here: string): string {
  const url = new URL(here);
  url.search = "";
  url.hash = fragmentPath.startsWith("#")
    ? fragmentPath.slice(1)
    : fragmentPath;
  return url.toString();
}

/* The list ------------------------------------------------------------------------ */

export function mergeShares(
  current: readonly MonitoringShareView[],
  updated: readonly MonitoringShareView[],
): MonitoringShareView[] {
  const byId = new Map(current.map((share) => [share.id, share]));
  for (const share of updated) byId.set(share.id, share);
  return [...byId.values()].sort(
    (left, right) =>
      timestampMillis(right.created_at) - timestampMillis(left.created_at) ||
      left.id.localeCompare(right.id),
  );
}

/**
 * The answer to an update of servers is newer than any list on its way. A
 * list only wins when it knows this revision or a later one.
 */
export function supersedes(
  share: MonitoringShareView,
  revision: MonitoringShareRevisionView,
): boolean {
  const listed = timestampMillis(share.updated_at);
  const answered = timestampMillis(revision.updated_at);
  return (
    listed > answered || (listed === answered && sameServers(share, revision))
  );
}

export function withRevisions(
  shares: readonly MonitoringShareView[],
  revisions: Iterable<MonitoringShareRevisionView>,
): MonitoringShareView[] {
  const byId = new Map(
    [...revisions].map((revision) => [revision.share_id, revision]),
  );
  return shares.map((share) => {
    const revision = byId.get(share.id);
    return revision
      ? {
          ...share,
          target_client_ids: [...revision.target_client_ids],
          target_count: revision.target_count,
          target_update_available: revision.target_update_available,
          target_update_evidence_available:
            revision.target_update_evidence_available,
          updated_at: revision.updated_at,
        }
      : share;
  });
}

function sameServers(
  share: MonitoringShareView,
  revision: MonitoringShareRevisionView,
): boolean {
  return (
    share.target_count === revision.target_count &&
    share.target_update_available === revision.target_update_available &&
    share.target_update_evidence_available ===
      revision.target_update_evidence_available &&
    share.target_client_ids.length === revision.target_client_ids.length &&
    share.target_client_ids.every(
      (id, index) => id === revision.target_client_ids[index],
    )
  );
}

/** The answer has to name every page it was asked for, once. */
export function coversShares(
  revisions: readonly MonitoringShareRevisionView[],
  shareIds: readonly string[],
): boolean {
  const asked = new Set(shareIds);
  const answered = new Set(revisions.map((revision) => revision.share_id));
  return (
    revisions.length === asked.size &&
    answered.size === asked.size &&
    [...asked].every((id) => answered.has(id))
  );
}

/** Extending does not look at the servers, so what was known stays. */
export function keepShareChecks(
  updated: readonly MonitoringShareView[],
  current: readonly MonitoringShareView[],
): MonitoringShareView[] {
  const known = new Map(current.map((share) => [share.id, share]));
  return updated.map((share) => ({
    ...share,
    target_update_available:
      known.get(share.id)?.target_update_available ?? false,
    target_update_evidence_available:
      known.get(share.id)?.target_update_evidence_available ?? false,
  }));
}

/* Words ---------------------------------------------------------------------------- */

const CHANGED =
  "Someone changed this page in the meantime. Close this, look at it again and repeat what you wanted to do.";

export const NO_SERVERS =
  "No server matches this choice, so there is nothing to show.";

const REFUSALS: Record<
  string,
  { field?: keyof ShareProblems; message: string }
> = {
  invalid_selector_expression: {
    field: "servers",
    message: "The expression for the servers has a mistake.",
  },
  monitoring_share_name_invalid: {
    field: "name",
    message: `Use 1 to ${NAME_LIMIT} characters.`,
  },
  monitoring_share_not_active: {
    message: "This page has expired or was revoked in the meantime.",
  },
  monitoring_share_not_found: {
    message: "This page does not exist any more.",
  },
  monitoring_share_preview_stale: { message: CHANGED },
  monitoring_share_resolution_stale: {
    message:
      "Other servers match your choice now than a moment ago. Close this and check them again.",
  },
  monitoring_share_target_selection_required: {
    field: "servers",
    message: NO_SERVERS,
  },
  selector_targets_unavailable: {
    message:
      "The control plane could not work out which servers match. Nothing was changed. Try again.",
  },
};

export function shareRefusal(error: unknown): {
  field?: keyof ShareProblems;
  message: string;
} {
  if (error instanceof ApiResponseError) {
    if (`${error.code} ${error.detail}`.includes("target_count_too_large")) {
      return {
        field: "servers",
        message: "One page can show at most 1,000 servers.",
      };
    }
    const known = REFUSALS[error.code];
    if (known) return known;
  }
  return { message: errorText(error) };
}
