import type { ConsoleDataGridGroup } from "../components/ConsoleDataGrid";
import { tagNamespace } from "../tagOrder";
import { attentionRank, type ServerRow } from "./serverRow";

/** How the list of servers is narrowed, grouped and remembered. */

/* States ---------------------------------------------------------------------- */

const STATE_FILTERS = [
  "all",
  "attention",
  "online",
  "offline",
  "suspended",
] as const;

export type StateFilter = (typeof STATE_FILTERS)[number];

export function stateFilter(value: string | null): StateFilter {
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
  view: "cards" | "table";
};

export const DEFAULT_LIST_VIEW: ListView = {
  cardSize: "compact",
  grouping: "none",
  sorting: DEFAULT_SORTING,
  view: "table",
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
    view: stored.view === "cards" ? "cards" : "table",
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
