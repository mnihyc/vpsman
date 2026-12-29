import { expect, test } from "@playwright/test";
import {
  DEFAULT_LIST_VIEW,
  groupingOptions,
  groupRows,
  matchesState,
  missingLast,
  parseListView,
  readListView,
  statusSortValue,
  writeListView,
} from "../src/servers/listView";
import type { ServerRow } from "../src/servers/serverRow";

type Part = {
  country?: string | null;
  key?: ServerRow["state"]["key"];
  problem?: boolean;
  tags?: string[];
};

function row(
  id: string,
  { country = null, key = "online", problem = false, tags = [] }: Part = {},
): ServerRow {
  return {
    country,
    id,
    provider: null,
    reasons: problem ? [{ code: "ping_down" }] : [],
    region: null,
    server: { tags },
    state: { key, label: key },
  } as unknown as ServerRow;
}

/** The groups in display order, the way the table builds them. */
function groups(
  rows: ServerRow[],
  grouping: Parameters<typeof groupRows>[1],
  order: string[] = [],
) {
  const name = groupRows(
    rows,
    grouping,
    new Map(order.map((tag, index) => [tag, index])),
  );
  return rows.map((entry) => {
    const group = name?.(entry);
    return [entry.id, group?.label, group?.detail];
  });
}

test("needs attention cuts across the states", () => {
  const rows = [
    row("fine"),
    row("busy", { problem: true }),
    row("off", { key: "offline", problem: true }),
    row("new", { key: "never", problem: true }),
    row("asleep", { key: "suspended" }),
  ];
  const ids = (filter: Parameters<typeof matchesState>[1]) =>
    rows.filter((entry) => matchesState(entry, filter)).map(({ id }) => id);
  expect(ids("all")).toHaveLength(5);
  expect(ids("attention")).toEqual(["busy", "off", "new"]);
  expect(ids("online")).toEqual(["fine", "busy"]);
  expect(ids("offline")).toEqual(["off"]);
  expect(ids("suspended")).toEqual(["asleep"]);
});

test("groups carry how many of their servers need a person", () => {
  const rows = [
    row("a", { country: "DE", problem: true }),
    row("b", { country: "DE" }),
    row("c", { country: null }),
  ];
  expect(groups(rows, "country")).toEqual([
    ["a", "DE", "1 needs attention"],
    ["b", "DE", "1 needs attention"],
    ["c", "No country", undefined],
  ]);
  expect(groupRows(rows, "none", new Map())).toBeUndefined();
});

test("a server with several tags of a kind belongs to the first in the saved order", () => {
  const rows = [
    row("both", { tags: ["role:web", "role:db"] }),
    row("web", { tags: ["role:web"] }),
    row("none", { tags: ["pci"] }),
  ];
  expect(
    groups(rows, "tag:role", ["role:db", "role:web"]).map(([id, label]) => [
      id,
      label,
    ]),
  ).toEqual([
    ["both", "role:db"],
    ["web", "role:web"],
    ["none", "No role tag"],
  ]);
});

test("only tags with a prefix can group, and those with a grouping of their own are not offered twice", () => {
  const options = groupingOptions([
    row("a", { tags: ["country:DE", "env:prod", "pci", "role:web"] }),
    row("b", { tags: ["provider:x", "role:db"] }),
  ]);
  expect(options.map(({ value }) => value)).toEqual([
    "none",
    "state",
    "country",
    "region",
    "provider",
    "tag:env",
    "tag:role",
  ]);
});

test("suspended servers come last, after everybody who is fine", () => {
  const values = [
    row("problem", { problem: true }),
    row("fine"),
    row("asleep", { key: "suspended" }),
  ].map(statusSortValue);
  expect(values).toEqual([...values].sort((left, right) => left - right));
  expect(new Set(values).size).toBe(3);
});

test("a missing value is last in both directions", () => {
  expect(missingLast([{ desc: true, id: "cpu" }], "cpu")).toBe(-Infinity);
  expect(missingLast([{ desc: false, id: "cpu" }], "cpu")).toBe(Infinity);
});

test("a remembered view survives, a damaged one falls back setting by setting", () => {
  const stored = new Map<string, string>();
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  };
  expect(readListView(storage)).toEqual(DEFAULT_LIST_VIEW);
  const view = {
    cardSize: "detailed",
    grouping: "tag:role",
    sorting: [{ desc: true, id: "cpu" }],
    view: "cards",
  } as const;
  writeListView(storage, { ...view, sorting: [...view.sorting] });
  expect(readListView(storage)).toEqual(view);
  expect(
    parseListView({ grouping: "tag:", sorting: [], view: "cards" }),
  ).toEqual({
    ...DEFAULT_LIST_VIEW,
    view: "cards",
  });
  stored.set([...stored.keys()][0], "{not json");
  expect(readListView(storage)).toEqual(DEFAULT_LIST_VIEW);
});
