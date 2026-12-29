import {
  agentStatusPresentation,
  type ServerStateLook,
} from "../agentDisplayState";
import { finite } from "../monitoring/history";
import { serverPing, type ServerPing } from "../servers/serverPing";
import {
  hasTrafficReading,
  trafficPeriodEnd,
  type ServerTraffic,
  type TrafficState,
} from "../servers/serverTraffic";
import { countryTagValue } from "../tagDisplay";
import type {
  MonitoringShareVisibilityView,
  PublicMonitoringCardView,
  PublicPingMetricView,
  PublicResourceMetricView,
  PublicTrafficMetricView,
} from "../types";
import {
  timestampMillis,
  trafficLimitingQuota,
  trafficQuotaState,
  trafficUnlimitedQuota,
} from "../utils";

/** One server as a visitor sees it, worked out once for card, list and page. */
export type SharedServer = {
  card: PublicMonitoringCardView;
  country: string | null;
  group: ServerGroup;
  key: string;
  name: string;
  ping: ServerPing | null;
  /** Why it needs attention although it is online. */
  problems: string[];
  providers: string[];
  regions: string[];
  state: ServerStateLook;
  traffic: ServerTraffic;
  /** The newest value of anything the page shows. */
  updatedAt: string | null;
};

export type ServerGroup = "attention" | "offline" | "online";

export type SharedSees = MonitoringShareVisibilityView;

/** Targets are checked every minute; three missed checks are a problem. */
const PING_OVERDUE_MS = 3 * 60_000;
/** Accepted metrics that are not shown after this time of the server clock. */
const DELAY_GRACE_MS = 10_000;

export function sharedServer(
  record: PublicMonitoringCardView,
  sees: SharedSees,
  now = Date.now(),
): SharedServer {
  // Use the current publication policy for search and comparison as well as
  // rendering, including during a refresh that narrows the available data.
  const reading = sees.traffic ? record.traffic : undefined;
  const traffic = sharedTraffic(reading, now);
  const card: PublicMonitoringCardView = {
    client_key: record.client_key,
    display_name: record.display_name,
    status: record.status,
    ...(projectedValues(sees) && {
      projection_pending_since: record.projection_pending_since,
      projection_checked_at: record.projection_checked_at,
    }),
    ...(sees.identity_context && {
      tags: record.tags,
      product_name: record.product_name,
    }),
    ...(sees.billing && { billing: record.billing }),
    ...(sees.system_information && {
      system_information: record.system_information,
    }),
    ...(sees.resources && {
      resources: record.resources,
      resource_history: record.resource_history,
    }),
    ...(sees.network && {
      network: record.network,
      network_history: record.network_history,
    }),
    ...(sees.traffic && { traffic: currentTraffic(reading, traffic) }),
    ...(sees.ping && {
      primary_ping: record.primary_ping,
      primary_ping_history: record.primary_ping_history,
    }),
  };
  const state = visitorState(card.status);
  const tags = card.tags ?? [];
  const problems =
    state.key === "online" ? sharedProblems(card, sees, traffic, now) : [];
  return {
    card,
    country: countryTagValue(tags),
    group:
      state.key === "offline"
        ? "offline"
        : state.key === "online" && problems.length === 0
          ? "online"
          : "attention",
    key: card.client_key,
    name: card.display_name || "Unnamed server",
    ping: sharedPing(card.primary_ping),
    problems,
    providers: tagValues(tags, "provider"),
    regions: tagValues(tags, "region"),
    state,
    traffic,
    updatedAt: newest([
      sees.resources ? card.resources?.observed_at : null,
      sees.network ? card.network?.observed_at : null,
      sees.traffic ? card.traffic?.observed_at : null,
      sees.ping ? card.primary_ping?.checked_at : null,
    ]),
  };
}

/** A visitor does not know keys and inventories: it cannot be reached. */
function visitorState(status: string): ServerStateLook {
  const look = agentStatusPresentation(status);
  switch (look.key) {
    case "deleted":
    case "revoked":
      return agentStatusPresentation("offline");
    case "never":
      return { ...look, label: "Not connected yet" };
    default:
      return look;
  }
}

/**
 * Only what the page shows can be a problem on it. Whether values are old is
 * the server's word: reports may be an hour apart, and clocks differ.
 */
function sharedProblems(
  card: PublicMonitoringCardView,
  sees: SharedSees,
  traffic: ServerTraffic,
  now: number,
): string[] {
  const problems: Array<string | null> = [];
  if (sees.resources && !readable(card.resources?.observed_at)) {
    problems.push("No metrics yet");
  }
  if (
    sees.network &&
    card.network?.rate_expected !== false &&
    !readable(card.network?.observed_at)
  ) {
    problems.push("No network speed yet");
  }
  if (sees.traffic) problems.push(trafficProblem(traffic));
  if (sees.ping) problems.push(pingProblem(card.primary_ping, now));
  if (projectedValues(sees) && isDelayed(card)) {
    problems.push("Metrics are delayed");
  }
  return problems.filter((problem) => problem !== null);
}

function projectedValues(sees: SharedSees): boolean {
  return (
    sees.system_information ||
    sees.resources ||
    sees.network ||
    sees.traffic ||
    sees.ping
  );
}

function isDelayed(card: PublicMonitoringCardView): boolean {
  if (!card.projection_pending_since) return false;
  const since = timestampMillis(card.projection_pending_since);
  const checked = timestampMillis(card.projection_checked_at ?? "");
  return (
    Number.isFinite(since) &&
    Number.isFinite(checked) &&
    checked - since > DELAY_GRACE_MS
  );
}

/* Traffic --------------------------------------------------------------------------- */

/** Exclude outdated and placeholder amounts from sorting, totals, exports
 * and comparison. Keep the port speed and whether counting is configured. */
function currentTraffic(
  reading: PublicTrafficMetricView | undefined,
  traffic: ServerTraffic,
): PublicTrafficMetricView | undefined {
  if (!reading || traffic.usedBytes !== null) return reading;
  return {
    configured: reading.configured,
    state: reading.state,
    reset_day: reading.reset_day,
    port_speed: reading.port_speed,
  };
}

function trafficProblem(traffic: ServerTraffic): string | null {
  if (traffic.over) return "Over the traffic limit";
  switch (traffic.state) {
    case "counting":
    case "period_ended":
    case "not_set_up":
      return null;
    case "no_recent_data":
      return "Traffic is out of date";
    case "incomplete":
      return "Traffic is only partly counted";
    default:
      return "No traffic counted yet";
  }
}

const TRAFFIC_STATES: Record<string, TrafficState> = {
  incomplete: "incomplete",
  ok: "counting",
  stale: "no_recent_data",
};

/** The same reading as in the console, from what a shared page carries. */
export function sharedTraffic(
  traffic: PublicTrafficMetricView | undefined,
  now = Date.now(),
): ServerTraffic {
  const end = trafficPeriodEnd(traffic);
  const ended = end !== null && now >= end;
  const configured =
    traffic?.configured &&
    !ended &&
    hasTrafficReading(traffic.state, traffic.observed_at)
      ? traffic
      : null;
  const limiting = configured && trafficLimitingQuota(configured);
  const unlimited =
    configured && trafficQuotaState(configured) === "unlimited"
      ? trafficUnlimitedQuota(configured)
      : null;
  const share = limiting ? finite(configured?.cycle_percent) : null;
  const percent = share !== null && share >= 0 ? share : null;
  return {
    direction: limiting?.direction ?? unlimited?.direction ?? null,
    over: percent !== null && percent > 100,
    percent,
    problem: null,
    quotaBytes: limiting?.quota ?? null,
    record: null,
    state: !traffic
      ? "unknown"
      : !traffic.configured
        ? "not_set_up"
        : ended
          ? "period_ended"
          : (TRAFFIC_STATES[traffic.state] ?? "waiting"),
    unlimited: unlimited !== null,
    usedBytes: configured
      ? (limiting?.used ?? unlimited?.used ?? finite(configured.total_bytes))
      : null,
  };
}

/* Ping -------------------------------------------------------------------------------- */

function sharedPing(ping: PublicPingMetricView | undefined): ServerPing | null {
  if (!ping) return null;
  const state = ping.state.trim().toLowerCase();
  return serverPing({
    checked_at: ping.checked_at,
    display_color: ping.display_color,
    enabled: state !== "disabled",
    generation: 0,
    latency_avg_ms: ping.latency_avg_ms,
    loss_ratio: ping.loss_ratio,
    reason: null,
    // The last single check may say more than the state of the last minutes.
    state: state && state !== "ok" ? state : ping.status?.trim() || state,
    status: ping.status,
    target_id: "",
    target_name: ping.target_name,
  });
}

function pingProblem(
  metric: PublicPingMetricView | undefined,
  now: number,
): string | null {
  const ping = sharedPing(metric);
  switch (ping?.state) {
    case "degraded":
      return "Packet loss";
    case "down":
      return "Ping gets no answer";
    case "error":
      return "Ping check fails";
    case "ok":
      return now - timestampMillis(ping.checkedAt ?? "") > PING_OVERDUE_MS
        ? "No recent ping result"
        : null;
    // Paused, or not checked so far: nothing is wrong with the server.
    default:
      return null;
  }
}

/* Sorting and filtering ------------------------------------------------------------------ */

export type SharedSort =
  | "connections"
  | "cpu"
  | "disk"
  | "disk_used"
  | "load"
  | "load_per_core"
  | "location"
  | "memory"
  | "memory_used"
  | "name"
  | "network"
  | "problems"
  | "provider"
  | "traffic"
  | "traffic_share";

export const SHARED_SORTS: ReadonlyArray<{
  label: string;
  /** What has to be on the page for it. */
  needs: keyof SharedSees | null;
  value: SharedSort;
}> = [
  { label: "Needs attention first", needs: null, value: "problems" },
  { label: "Name", needs: null, value: "name" },
  { label: "CPU", needs: "resources", value: "cpu" },
  { label: "Load", needs: "resources", value: "load" },
  { label: "Load per core", needs: "resources", value: "load_per_core" },
  { label: "Memory, share", needs: "resources", value: "memory" },
  { label: "Memory, amount", needs: "resources", value: "memory_used" },
  { label: "Disk, share", needs: "resources", value: "disk" },
  { label: "Disk, amount", needs: "resources", value: "disk_used" },
  { label: "Connections", needs: "resources", value: "connections" },
  { label: "Network speed", needs: "network", value: "network" },
  { label: "Traffic, amount", needs: "traffic", value: "traffic" },
  {
    label: "Traffic, share of the limit",
    needs: "traffic",
    value: "traffic_share",
  },
  { label: "Location", needs: "identity_context", value: "location" },
  { label: "Provider", needs: "identity_context", value: "provider" },
];

const GROUP_ORDER: Record<ServerGroup, number> = {
  attention: 1,
  offline: 0,
  online: 2,
};

/** Highest value first. A missing value never leads, and names break ties. */
export function compareSharedServers(
  left: SharedServer,
  right: SharedServer,
  sort: SharedSort,
): number {
  const byName =
    left.name.localeCompare(right.name) || left.key.localeCompare(right.key);
  switch (sort) {
    case "name":
      return byName;
    case "problems":
      return GROUP_ORDER[left.group] - GROUP_ORDER[right.group] || byName;
    case "location":
      return (
        compareText(left.country, right.country) ||
        compareText(left.regions[0], right.regions[0]) ||
        byName
      );
    case "provider":
      return (
        compareText(left.providers[0], right.providers[0]) ||
        compareText(left.regions[0], right.regions[0]) ||
        byName
      );
    default: {
      const a = sortValue(left.card, sort);
      const b = sortValue(right.card, sort);
      if (a === null) return b === null ? byName : 1;
      return b === null ? -1 : b - a || byName;
    }
  }
}

function compareText(
  left: string | null | undefined,
  right: string | null | undefined,
): number {
  if (!left) return right ? 1 : 0;
  return right ? left.localeCompare(right) : -1;
}

function sortValue(
  card: PublicMonitoringCardView,
  sort: SharedSort,
): number | null {
  const resources = card.resources;
  switch (sort) {
    case "traffic":
      return card.traffic?.configured ? amount(card.traffic.total_bytes) : null;
    case "traffic_share":
      return card.traffic?.configured
        ? amount(card.traffic.cycle_percent)
        : null;
    case "network":
      return sum(card.network?.rx_bps, card.network?.tx_bps);
    case "connections":
      return sum(resources?.tcp_sockets, resources?.udp_sockets);
    case "cpu":
      return share(resources?.cpu_usage_avg);
    case "load":
      return amount(resources?.load_1);
    case "load_per_core": {
      const load = amount(resources?.load_1);
      return load === null || !resources || resources.cpu_cores <= 0
        ? null
        : load / resources.cpu_cores;
    }
    case "memory":
      return memoryOf(resources)?.share ?? null;
    case "memory_used": {
      const memory = memoryOf(resources);
      return memory && memory.share * memory.total;
    }
    case "disk":
      return diskOf(resources)?.share ?? null;
    case "disk_used": {
      const disk = diskOf(resources);
      return disk && disk.share * disk.total;
    }
    default:
      return null;
  }
}

/* Values ------------------------------------------------------------------------------------ */

export type Capacity = { share: number; total: number };

export function memoryOf(
  resources: PublicResourceMetricView | undefined,
): Capacity | null {
  return capacity(
    resources?.memory_used_ratio_avg,
    resources?.memory_total_bytes,
  );
}

/** Without a sample the numbers are zero, which would read as an empty disk. */
export function diskOf(
  resources: PublicResourceMetricView | undefined,
): Capacity | null {
  return (resources?.disk_sample_count ?? 0) > 0
    ? capacity(resources?.disk_used_ratio_avg, resources?.disk_total_bytes)
    : null;
}

export function swapOf(
  resources: PublicResourceMetricView | undefined,
): Capacity | null {
  return (resources?.swap_sample_count ?? 0) > 0
    ? capacity(resources?.swap_used_ratio_avg, resources?.swap_total_bytes)
    : null;
}

function capacity(
  used: number | null | undefined,
  total: number | null | undefined,
): Capacity | null {
  const usedShare = share(used);
  const size = amount(total);
  return usedShare === null || size === null || size === 0
    ? null
    : { share: usedShare, total: size };
}

function share(value: number | null | undefined): number | null {
  const checked = finite(value);
  return checked !== null && checked >= 0 && checked <= 1 ? checked : null;
}

function amount(value: number | null | undefined): number | null {
  const checked = finite(value);
  return checked !== null && checked >= 0 ? checked : null;
}

function sum(
  left: number | null | undefined,
  right: number | null | undefined,
): number | null {
  const a = amount(left);
  const b = amount(right);
  return a === null || b === null ? null : a + b;
}

function tagValues(tags: readonly string[], key: string): string[] {
  const prefix = `${key}:`;
  return [
    ...new Set(
      tags
        .filter((tag) => tag.toLowerCase().startsWith(prefix))
        .map((tag) => tag.slice(prefix.length).trim())
        .filter(Boolean),
    ),
  ];
}

function readable(time: string | null | undefined): boolean {
  return Boolean(time) && Number.isFinite(timestampMillis(time ?? ""));
}

function newest(times: Array<string | null | undefined>): string | null {
  return times.reduce<string | null>(
    (latest, time) =>
      time &&
      Number.isFinite(timestampMillis(time)) &&
      (latest === null || timestampMillis(time) > timestampMillis(latest))
        ? time
        : latest,
    null,
  );
}

/* Totals ----------------------------------------------------------------------------------- */

type SummaryMeasure = { total: number; servers: number };
export type SharedTotals = {
  countries: string[] | null;
  received: SummaryMeasure | null;
  sent: SummaryMeasure | null;
  traffic: SummaryMeasure | null;
};

function withSample(
  current: SummaryMeasure | null,
  sample: number | null | undefined,
): SummaryMeasure | null {
  const value = amount(sample);
  return value === null
    ? current
    : {
        total: (current?.total ?? 0) + value,
        servers: (current?.servers ?? 0) + 1,
      };
}

export function sharedTotals(
  servers: readonly SharedServer[],
  sees: SharedSees,
): SharedTotals {
  const totals: SharedTotals = {
    countries: sees.identity_context
      ? [
          ...new Set(
            servers.flatMap(({ country }) => (country ? [country] : [])),
          ),
        ].sort()
      : null,
    received: null,
    sent: null,
    traffic: null,
  };
  for (const { card, state } of servers) {
    if (
      sees.network &&
      state.key === "online" &&
      card.network?.rate_expected !== false &&
      readable(card.network?.observed_at) &&
      !isDelayed(card)
    ) {
      totals.received = withSample(totals.received, card.network?.rx_bps);
      totals.sent = withSample(totals.sent, card.network?.tx_bps);
    }
    if (sees.traffic && card.traffic?.configured) {
      // The accounting rules select directions and handle overlap. Diagnostic
      // totals count both directions even for an outbound-only contract.
      totals.traffic = withSample(totals.traffic, card.traffic.total_bytes);
    }
  }
  return totals;
}
