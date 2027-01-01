import { quoteSelectorValue } from "../searchExpression";
import { COMPARED_POINTS, DETAILED_POINTS } from "./historyQuery";
import {
  metricById,
  metricFromResourceMetric,
  type Direction,
  type MetricId,
} from "./metrics";
import type { QueryPatch } from "./queryState";
import { MOST_COMPARED, type GroupBy, type ServerOrder } from "./ranking";

/** What the comparison of servers shows, apart from its time range. */
export type CompareState = {
  /** Samples per line. More detail loads slower. */
  detail: Detail;
  direction: Direction;
  group: GroupBy;
  metric: MetricId;
  order: ServerOrder;
  /** Servers somebody picked. Empty means the first ones of the list. */
  picked: string[];
  /**
   * All servers added up although some are picked. The picked ones stay
   * ticked and get their lines back with the next choice.
   */
  together: boolean;
  /** Speed and traffic of all servers added up instead of one line each. */
  total: boolean;
};

export type Detail = "high" | "low" | "normal";

export const DETAIL_POINTS: Record<Detail, number> = {
  high: DETAILED_POINTS,
  low: COMPARED_POINTS / 2,
  normal: COMPARED_POINTS,
};

export const DEFAULT_COMPARE: CompareState = {
  detail: "normal",
  direction: "both",
  group: "none",
  metric: "cpu",
  order: "now",
  picked: [],
  together: false,
  total: true,
};

const GROUPS: readonly GroupBy[] = [
  "none",
  "provider",
  "country",
  "tag",
  "status",
];
const ORDERS: readonly ServerOrder[] = ["now", "range", "quota", "name"];
const DIRECTIONS: readonly Direction[] = ["both", "received", "sent"];
const DETAILS: readonly Detail[] = ["low", "normal", "high"];

/** What the address of the page says about the look. */
export const COMPARE_PARAMS = [
  "direction",
  "group",
  "lines",
  "metric",
  "order",
  "servers",
] as const;

/**
 * An address that names any part of the look has the defaults for the rest, so
 * it means the same in every browser. A bare one shows what was used last.
 */
export function compareFromQuery(
  params: URLSearchParams,
  remembered: CompareState,
): CompareState {
  const rest = COMPARE_PARAMS.some((name) => params.has(name))
    ? DEFAULT_COMPARE
    : remembered;
  return {
    detail: remembered.detail,
    direction: oneOf(DIRECTIONS, params.get("direction"), rest.direction),
    group: oneOf(GROUPS, params.get("group"), rest.group),
    metric: metricById(params.get("metric"))?.id ?? rest.metric,
    order: oneOf(ORDERS, params.get("order"), rest.order),
    picked: pickedServers(params.get("servers")),
    together: params.get("lines") === "total",
    total: params.has("lines") ? params.get("lines") === "total" : rest.total,
  };
}

/** The whole look: always the metric, and what differs from the defaults. */
export function compareQuery(state: CompareState): QueryPatch {
  const unusual = (field: "direction" | "group" | "order") =>
    state[field] === DEFAULT_COMPARE[field] ? null : state[field];
  return {
    direction: unusual("direction"),
    group: unusual("group"),
    lines: !state.total
      ? "servers"
      : state.together && state.picked.length > 0
        ? "total"
        : null,
    metric: state.metric,
    order: unusual("order"),
    servers: state.picked.map(encodeURIComponent).join(",") || null,
  };
}

function pickedServers(value: string | null): string[] {
  if (!value) return [];
  const ids = value.split(",").flatMap((part) => {
    try {
      const id = decodeURIComponent(part).trim();
      return id ? [id] : [];
    } catch {
      return [];
    }
  });
  return [...new Set(ids)].slice(0, MOST_COMPARED);
}

function oneOf<T extends string>(
  options: readonly T[],
  value: unknown,
  otherwise: T,
): T {
  return options.find((option) => option === value) ?? otherwise;
}

/* Remembered in this browser ------------------------------------------------------ */

const STORAGE_KEY = "vpsman.metrics";

/** Picked servers belong to one question and are not remembered. */
export function readCompareState(): CompareState {
  try {
    const stored = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "{}",
    ) as Partial<Record<keyof CompareState, unknown>>;
    return {
      detail: oneOf(DETAILS, stored.detail, DEFAULT_COMPARE.detail),
      direction: oneOf(DIRECTIONS, stored.direction, DEFAULT_COMPARE.direction),
      group: oneOf(GROUPS, stored.group, DEFAULT_COMPARE.group),
      metric:
        metricById(typeof stored.metric === "string" ? stored.metric : null)
          ?.id ?? DEFAULT_COMPARE.metric,
      order: oneOf(ORDERS, stored.order, DEFAULT_COMPARE.order),
      picked: [],
      together: false,
      total:
        typeof stored.total === "boolean"
          ? stored.total
          : DEFAULT_COMPARE.total,
    };
  } catch {
    return DEFAULT_COMPARE;
  }
}

export function writeCompareState(state: CompareState): void {
  try {
    const { picked: _picked, together: _together, ...kept } = state;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
  } catch {
    // A blocked store only means the page starts with its defaults.
  }
}

/* Links from before this page took over the dashboards ----------------------------- */

export type FormerLink = {
  /** The dashboard about alerts and jobs is Home now. */
  home: boolean;
  patch: QueryPatch;
  /** Selector expression for the servers the link was about. */
  scope: string | null;
};

const FORMER_PARAMS = [
  "dashboard",
  "group_by",
  "network_view",
  "resource_metric",
  "scope_kind",
  "scope_value",
  "traffic_sort",
] as const;

/** Reads a link to a former dashboard. Null when it is not one. */
export function readFormerLink(params: URLSearchParams): FormerLink | null {
  if (!FORMER_PARAMS.some((name) => params.has(name))) return null;
  const patch: QueryPatch = Object.fromEntries(
    FORMER_PARAMS.map((name) => [name, null]),
  );
  const dashboard = params.get("dashboard");
  const kind = params.get("scope_kind");
  const value = params.get("scope_value")?.trim() ?? "";
  const network =
    dashboard === "network_traffic" ||
    (!params.has("resource_metric") && params.has("network_view"));
  const metric = network
    ? params.get("network_view") === "traffic"
      ? "traffic"
      : "network"
    : metricFromResourceMetric(params.get("resource_metric"));
  if (metric) patch.metric = metric;
  const group = {
    countries: "country",
    providers: "provider",
    status: "status",
    tags: "tag",
  }[params.get("group_by") ?? ""];
  if (group) patch.group = group;
  const direction = { rx: "received", tx: "sent" }[
    params.get("traffic_sort") ?? ""
  ];
  if (direction && network) patch.direction = direction;
  if (kind === "client" && value) patch.servers = encodeURIComponent(value);
  return {
    home: dashboard === "fleet_operations",
    patch,
    scope: formerScope(kind, value),
  };
}

function formerScope(kind: string | null, value: string): string | null {
  if (!value) return null;
  switch (kind) {
    case "country":
    case "provider":
      return `${kind}:${quoteSelectorValue(value.startsWith(`${kind}:`) ? value.slice(kind.length + 1) : value)}`;
    case "tag":
      return `tag:${quoteSelectorValue(value)}`;
    default:
      return null;
  }
}
