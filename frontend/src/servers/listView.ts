import type { ConsoleDataGridGroup } from "../components/ConsoleDataGrid";
import { tagNamespace } from "../tagOrder";
import { attentionRank, type ServerRow } from "./serverRow";

/** How the list and the cards of servers are narrowed, grouped and remembered. */

/* States ---------------------------------------------------------------------- */

const STATE_FILTERS = [
  "all",
  "attention",
  "online",
  "offline",
  "suspended",
] as const;

export type StateFilter = (typeof STATE_FILTERS)[number];

function stateFilter(value: string | null): StateFilter {
  return STATE_FILTERS.find((filter) => filter === value) ?? "all";
}

/**
 * "Needs attention" cuts across the states, so it also holds the rare ones:
 * never connected, not responding, access revoked.
 */
export function matchesState(row: ServerRow, filter: StateFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "attention":
      return row.reasons.length > 0;
    case "online":
      return row.state.key === "online" || row.state.key === "no_heartbeat";
    default:
      return row.state.key === filter;
  }
}

/* Other filters ---------------------------------------------------------------- */

/** Which servers a list shows. It is part of the address of the page. */
export type ListFilters = {
  country: string | null;
  provider: string | null;
  state: StateFilter;
  tag: string | null;
};

/** Everything in the address that belongs to the list, the search included. */
export const LIST_PARAMS = [
  "q",
  "state",
  "tag",
  "provider",
  "country",
] as const;

export const NO_LIST_FILTERS = {
  country: null,
  provider: null,
  state: null,
  tag: null,
} as const;

export function readListFilters(params: URLSearchParams): ListFilters {
  return {
    country: params.get("country"),
    provider: params.get("provider"),
    state: stateFilter(params.get("state")),
    tag: params.get("tag"),
  };
}

/** Everything but the state, which has a number for each of its choices. */
export function matchesPlace(
  row: ServerRow,
  { country, provider, tag }: Omit<ListFilters, "state">,
): boolean {
  return (
    (country === null || row.country === country) &&
    (provider === null || row.provider === provider) &&
    (tag === null || row.server.tags.includes(tag))
  );
}

export type FilterChoice = { count: number; label: string; value: string };

/**
 * What the servers can be narrowed by, each with its number of servers. A
 * filter that is set stays a choice, even when its last server is gone.
 */
export function filterChoices(
  rows: readonly ServerRow[],
  current: ListFilters,
): Record<"countries" | "providers" | "tags", FilterChoice[]> {
  const choices = (
    values: (row: ServerRow) => ReadonlyArray<string | null>,
    chosen: string | null,
  ): FilterChoice[] => {
    const counts = new Map<string, number>(chosen ? [[chosen, 0]] : []);
    for (const row of rows) {
      for (const value of values(row)) {
        if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
      }
    }
    return [...counts]
      .map(([value, count]) => ({ count, label: value, value }))
      .sort((left, right) => left.label.localeCompare(right.label));
  };
  return {
    countries: choices((row) => [row.country], current.country),
    providers: choices((row) => [row.provider], current.provider),
    tags: choices(
      (row) =>
        row.server.tags.filter((tag) => {
          const namespace = tagNamespace(tag);
          return namespace !== "country" && namespace !== "provider";
        }),
      current.tag,
    ),
  };
}

/* Groups ---------------------------------------------------------------------- */

/** "tag:role" groups by the tags that start with "role:". */
export type Grouping =
  | "country"
  | "none"
  | "provider"
  | "region"
  | "state"
  | `tag:${string}`;

/** These have a grouping of their own, so they are not offered as tags. */
const NAMED_NAMESPACES = new Set(["country", "provider", "region"]);

export function groupingOptions(
  rows: readonly ServerRow[],
): Array<{ label: string; value: Grouping }> {
  const namespaces = new Map<string, number>();
  for (const row of rows) {
    const own = new Set(row.server.tags.map(tagNamespace));
    for (const namespace of own) {
      if (namespace === null || NAMED_NAMESPACES.has(namespace)) continue;
      namespaces.set(namespace, (namespaces.get(namespace) ?? 0) + 1);
    }
  }
  return [
    { label: "Not grouped", value: "none" },
    { label: "By state", value: "state" },
    { label: "By country", value: "country" },
    { label: "By region", value: "region" },
    { label: "By provider", value: "provider" },
    ...[...namespaces.keys()].sort().map((namespace) => ({
      label: `By ${namespace}`,
      value: `tag:${namespace}` as const,
    })),
  ];
}

/** Sorts after every name. */
const LAST = "\uffff";

/**
 * Names the group of every row, each with the number of its servers that need
 * a person. A server with several matching tags belongs to the first one in
 * the saved tag order.
 */
export function groupRows(
  rows: readonly ServerRow[],
  grouping: Grouping,
  tagOrder: ReadonlyMap<string, number>,
): ((row: ServerRow) => ConsoleDataGridGroup) | undefined {
  if (grouping === "none") return undefined;
  const nameOf = (row: ServerRow) => groupName(row, grouping, tagOrder);
  const attention = new Map<string, number>();
  for (const row of rows) {
    const { id } = nameOf(row);
    attention.set(
      id,
      (attention.get(id) ?? 0) + (row.reasons.length > 0 ? 1 : 0),
    );
  }
  return (row) => {
    const group = nameOf(row);
    const waiting = attention.get(group.id) ?? 0;
    return {
      ...group,
      detail:
        waiting > 0
          ? `${waiting} ${waiting === 1 ? "needs" : "need"} attention`
          : undefined,
    };
  };
}

function groupName(
  row: ServerRow,
  grouping: Exclude<Grouping, "none">,
  tagOrder: ReadonlyMap<string, number>,
): { id: string; label: string; order: number | string } {
  switch (grouping) {
    case "state":
      return {
        id: row.state.key,
        label: row.state.label,
        order: STATE_ORDER.indexOf(row.state.key),
      };
    case "country":
    case "provider":
    case "region": {
      const value = row[grouping];
      return value
        ? { id: value, label: value, order: value }
        : { id: "", label: `No ${grouping}`, order: LAST };
    }
    default: {
      const namespace = grouping.slice("tag:".length);
      const [tag] = row.server.tags
        .filter((candidate) => tagNamespace(candidate) === namespace)
        .sort(
          (left, right) =>
            (tagOrder.get(left) ?? Infinity) -
              (tagOrder.get(right) ?? Infinity) || left.localeCompare(right),
        );
      return tag
        ? {
            id: tag,
            label: tag,
            order: tagOrder.get(tag) ?? `${LAST}${tag}`,
          }
        : { id: "", label: `No ${namespace} tag`, order: `${LAST}${LAST}` };
    }
  }
}

/** What is broken first, what is meant to be off last. */
const STATE_ORDER: ReadonlyArray<ServerRow["state"]["key"]> = [
  "revoked",
  "deleted",
  "offline",
  "stale",
  "unknown",
  "no_heartbeat",
  "never",
  "online",
  "suspended",
];

/* Order ----------------------------------------------------------------------- */

export type ListSorting = Array<{ desc: boolean; id: string }>;

/** Problems on top, everybody else by name. */
export const DEFAULT_SORTING: ListSorting = [{ desc: false, id: "status" }];

/** Orders that answer a question; the rest is one click on a column header. */
export const SORT_CHOICES: ReadonlyArray<{
  desc: boolean;
  id: string;
  label: string;
}> = [
  { desc: false, id: "status", label: "Needs attention first" },
  { desc: false, id: "name", label: "Name" },
  { desc: true, id: "cpu", label: "CPU" },
  { desc: true, id: "load", label: "Load" },
  { desc: true, id: "load_core", label: "Load per core" },
  { desc: true, id: "memory", label: "Memory, share" },
  { desc: true, id: "memory_used", label: "Memory, amount" },
  { desc: true, id: "disk", label: "Disk, share" },
  { desc: true, id: "disk_used", label: "Disk, amount" },
  { desc: true, id: "network", label: "Network speed" },
  { desc: true, id: "traffic", label: "Traffic, share of the quota" },
  { desc: true, id: "traffic_used", label: "Traffic, amount" },
  { desc: true, id: "connections", label: "Connections" },
  { desc: false, id: "renews", label: "Next renewal" },
  { desc: false, id: "location", label: "Location" },
  { desc: false, id: "provider", label: "Provider" },
];

/** Servers without a problem follow those with one; suspended ones are last. */
export function statusSortValue(row: ServerRow): number {
  return attentionRank(row) + (row.state.key === "suspended" ? 1 : 0);
}

/**
 * What a missing value sorts as. Unknown is neither the highest nor the lowest,
 * so it comes last in both directions.
 */
export function missingLast(sorting: ListSorting, columnId: string): number {
  const own = sorting.find((entry) => entry.id === columnId);
  return own && !own.desc ? Infinity : -Infinity;
}

/* What this browser remembers --------------------------------------------------- */

export type ListView = {
  cardSize: "compact" | "detailed";
  grouping: Grouping;
  sorting: ListSorting;
};

export const DEFAULT_LIST_VIEW: ListView = {
  cardSize: "compact",
  grouping: "none",
  sorting: DEFAULT_SORTING,
};

const STORAGE_KEY = "vpsman.servers.list";

export function readListView(storage: Pick<Storage, "getItem">): ListView {
  try {
    return parseListView(JSON.parse(storage.getItem(STORAGE_KEY) ?? "null"));
  } catch {
    return DEFAULT_LIST_VIEW;
  }
}

export function writeListView(
  storage: Pick<Storage, "setItem">,
  view: ListView,
): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(view));
  } catch {
    // Only a convenience: the list works the same without it.
  }
}

/** Anything unreadable falls back to its default, one setting at a time. */
export function parseListView(value: unknown): ListView {
  const stored: Partial<Record<keyof ListView, unknown>> =
    value && typeof value === "object" ? value : {};
  return {
    cardSize: stored.cardSize === "detailed" ? "detailed" : "compact",
    grouping: isGrouping(stored.grouping) ? stored.grouping : "none",
    sorting: isSorting(stored.sorting) ? stored.sorting : DEFAULT_SORTING,
  };
}

function isGrouping(value: unknown): value is Grouping {
  return (
    typeof value === "string" &&
    (["country", "none", "provider", "region", "state"].includes(value) ||
      /^tag:[^:]+$/.test(value))
  );
}

function isSorting(value: unknown): value is ListSorting {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (entry: unknown) =>
        entry !== null &&
        typeof entry === "object" &&
        typeof (entry as { id?: unknown }).id === "string" &&
        typeof (entry as { desc?: unknown }).desc === "boolean",
    )
  );
}
