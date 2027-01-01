import type { ServerRow } from "../servers/serverRow";
import { byName } from "../servers/serverRow";
import type { AgentView, TelemetryRollupRecord } from "../types";
import type { Direction, Metric } from "./metrics";

export type RankedServer = {
  /**
   * Highest value within the range, or the traffic of the whole range, for the
   * servers the control plane ranked.
   */
  peak: number | null;
  row: ServerRow;
  value: number | null;
};

/** "quota": by the share of the traffic quota that is used up. */
export type ServerOrder = "name" | "now" | "quota" | "range";

/**
 * Every server with its value, highest first. A server that does not report
 * comes last: its old value says nothing about now, whatever it was.
 */
export function rankServers(
  rows: readonly ServerRow[],
  {
    direction,
    metric,
    order,
    peaks,
    rollups,
  }: {
    direction: Direction;
    metric: Metric;
    order: ServerOrder;
    peaks?: ReadonlyMap<string, number>;
    rollups: ReadonlyMap<string, TelemetryRollupRecord>;
  },
): RankedServer[] {
  return rows
    .map((row): RankedServer => {
      const value = metric.now(row, {
        direction,
        rollup: rollups.get(row.id),
      });
      return {
        peak: peaks?.get(row.id) ?? null,
        row,
        value: isReporting(row) ? value : null,
      };
    })
    .sort((left, right) => {
      if (order === "name") return byName(left.row, right.row);
      return (
        (order === "range" ? descending(left.peak, right.peak) : 0) ||
        (order === "quota"
          ? descending(left.row.traffic.percent, right.row.traffic.percent)
          : 0) ||
        descending(left.value, right.value) ||
        byName(left.row, right.row)
      );
    });
}

/** Only a connected server has values of now. */
export function isReporting(row: ServerRow): boolean {
  return row.state.key === "online" || row.state.key === "no_heartbeat";
}

/* Groups ----------------------------------------------------------------------- */

export type GroupBy = "country" | "none" | "provider" | "status" | "tag";

export type ServerGroup = {
  /** Mean of the servers that report, weighted by size for shares. */
  average: number | null;
  highest: number | null;
  id: string;
  label: string;
  members: RankedServer[];
  reporting: number;
  /** Sum, for values that can be added up. */
  total: number | null;
};

/**
 * Compares providers, countries or tags by the same values the list shows. A
 * server counts in every tag it has, but only once in each.
 */
export function groupServers(
  ranked: readonly RankedServer[],
  by: Exclude<GroupBy, "none">,
  metric: Metric,
): ServerGroup[] {
  const groups = new Map<string, RankedServer[]>();
  for (const entry of ranked) {
    for (const id of new Set(groupIds(entry.row, by))) {
      const members = groups.get(id);
      if (members) members.push(entry);
      else groups.set(id, [entry]);
    }
  }
  return [...groups]
    .map(([id, members]): ServerGroup => {
      const known = members.filter(
        (entry): entry is RankedServer & { value: number } =>
          entry.value !== null,
      );
      const sum = known.reduce((total, entry) => total + entry.value, 0);
      return {
        average: known.length === 0 ? null : weightedMean(known, metric),
        highest:
          known.length === 0
            ? null
            : Math.max(...known.map((entry) => entry.value)),
        id,
        label: id
          ? by === "country"
            ? countryName(id)
            : id
          : MISSING_LABEL[by],
        members,
        reporting: members.filter((entry) => isReporting(entry.row)).length,
        total: metric.additive && known.length > 0 ? sum : null,
      };
    })
    .sort(
      (left, right) =>
        Number(!left.id) - Number(!right.id) ||
        descending(groupValue(left, metric), groupValue(right, metric)) ||
        left.label.localeCompare(right.label),
    );
}

/** What a group is ranked by: the sum where one makes sense, else the mean. */
function groupValue(group: ServerGroup, metric: Metric): number | null {
  return metric.additive ? group.total : group.average;
}

const MISSING_LABEL: Record<Exclude<GroupBy, "none">, string> = {
  country: "No country",
  provider: "No provider",
  status: "Unknown",
  tag: "No tags",
};

/** "Germany" for "DE". Tags can hold anything, so other text stays as it is. */
export function countryName(code: string): string {
  try {
    return COUNTRY_NAMES.of(code) ?? code;
  } catch {
    return code;
  }
}

const COUNTRY_NAMES = new Intl.DisplayNames("en", { type: "region" });

function groupIds(
  row: ServerRow,
  by: Exclude<GroupBy, "none">,
): readonly string[] {
  switch (by) {
    case "country":
      return [row.country ?? ""];
    case "provider":
      return [row.provider ?? ""];
    case "status":
      return [row.state.label];
    case "tag":
      return row.server.tags.length > 0 ? row.server.tags : [""];
  }
}

/**
 * Half of a 1 GB server and half of a 64 GB server are not the same amount of
 * memory, so memory and disk are weighted by size, as the control plane does.
 */
function weightedMean(
  entries: ReadonlyArray<RankedServer & { value: number }>,
  metric: Metric,
): number {
  const weight = (entry: RankedServer) =>
    metric.id === "memory"
      ? (entry.row.metrics.memory?.totalBytes ?? 0)
      : metric.id === "disk"
        ? (entry.row.metrics.disk?.totalBytes ?? 0)
        : 1;
  const whole = entries.reduce((sum, entry) => sum + weight(entry), 0);
  return whole === 0
    ? 0
    : entries.reduce((sum, entry) => sum + entry.value * weight(entry), 0) /
        whole;
}

/* Charted servers ---------------------------------------------------------------- */

/** Matches the largest ranking the overview API accepts. */
export const MOST_COMPARED = 16;

/**
 * Ticks or unticks one entry. Those that a filter hides right now stay ticked;
 * they are only given up when there is no room for them any more.
 */
export function withTick(
  ticked: readonly string[],
  id: string,
  on: boolean,
  isListed: (id: string) => boolean,
): string[] {
  const others = ticked.filter((other) => other !== id);
  if (!on) return others;
  const room = MOST_COMPARED - 1;
  const hidden = others.filter((other) => !isListed(other));
  const extra = new Set(hidden.slice(0, Math.max(0, others.length - room)));
  return [...others.filter((other) => !extra.has(other)), id];
}

/**
 * Whether an operator left this server out of charts. Mirrors
 * `agent_matches_curve_exclusion` in routes_dashboard.rs.
 */
export function isLeftOut(
  server: AgentView,
  exclusions: readonly string[],
): boolean {
  if (exclusions.includes(`keep:${server.id}`)) return false;
  return exclusions.some((entry) => {
    const selector = entry.trim();
    if (selector.startsWith("exact:")) return selector.slice(6) === server.id;
    if (selector.startsWith("keep:")) return false;
    if (!selector) return false;
    const split = selector.indexOf(":");
    if (split < 0) {
      return server.tags.some((tag) => sameText(tag, selector));
    }
    const kind = selector.slice(0, split).trim().toLowerCase();
    const value = selector
      .slice(split + 1)
      .trim()
      .toLowerCase();
    if (!value) return false;
    const hasTag = (tag: string) =>
      server.tags.some((own) => sameText(own, tag));
    switch (kind) {
      case "name":
        return server.display_name.toLowerCase().includes(value);
      case "id":
        return server.id.toLowerCase().startsWith(value);
      case "tag":
        return hasTag(value);
      case "country":
      case "provider":
        return hasTag(
          value.startsWith(`${kind}:`) ? value : `${kind}:${value}`,
        );
      default:
        return hasTag(selector);
    }
  });
}

/** A stored rule in words, by the same reading as `isLeftOut`. */
export function exclusionText(
  rule: string,
  serverName: (id: string) => string,
): string {
  if (rule.startsWith("exact:")) return serverName(rule.slice(6));
  if (rule.startsWith("keep:")) return `Except ${serverName(rule.slice(5))}`;
  const split = rule.indexOf(":");
  const kind = rule.slice(0, Math.max(0, split)).trim().toLowerCase();
  const value = rule.slice(split + 1).trim();
  switch (kind) {
    case "name":
      return `Name contains ${value}`;
    case "id":
      return `ID starts with ${value}`;
    case "country":
    case "provider":
      return `Tag ${value.startsWith(`${kind}:`) ? value : `${kind}:${value}`}`;
    default:
      return `Tag ${kind === "tag" ? value : rule}`;
  }
}

/** Preserve prefix and tag rules, including their effect on future servers. */
export function setChartExclusion(
  server: AgentView,
  rules: readonly string[],
  exclude: boolean,
): string[] {
  const others = rules.filter(
    (rule) => rule !== `exact:${server.id}` && rule !== `keep:${server.id}`,
  );
  if (isLeftOut(server, others) === exclude) return others;
  return [...others, `${exclude ? "exact" : "keep"}:${server.id}`];
}

function sameText(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

/** Larger first, unknown last. */
function descending(left: number | null, right: number | null): number {
  if (left === null || right === null) {
    return Number(left === null) - Number(right === null);
  }
  return right - left;
}
