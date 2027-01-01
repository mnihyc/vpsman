import { expect, test } from "@playwright/test";
import {
  DEFAULT_LIST_VIEW,
  filterChoices,
  groupingOptions,
  groupRows,
  matchesPlace,
  matchesState,
  missingLast,
  parseListView,
  readListFilters,
  readListView,
  statusSortValue,
  writeListView,
} from "../src/servers/listView";
import type { ServerRow } from "../src/servers/serverRow";

type Part = {
  country?: string | null;
  key?: ServerRow["state"]["key"];
  problem?: boolean;
  provider?: string | null;
  tags?: string[];
};

function row(
  id: string,
  {
    country = null,
    key = "online",
    problem = false,
    provider = null,
    tags = [],
  }: Part = {},
): ServerRow {
  return {
    country,
    id,
    provider,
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

test("filters are offered with their numbers, and a chosen one stays", () => {
  const rows = [
    row("a", {
      country: "DE",
      provider: "alpha",
      tags: ["country:DE", "provider:alpha", "role:web"],
    }),
    row("b", { country: "DE", tags: ["country:DE", "role:web", "pci"] }),
    row("c", { country: "SG", provider: "beta", tags: ["role:db"] }),
  ];
  const filters = readListFilters(
    new URLSearchParams("country=DE&tag=role:gone&state=nonsense"),
  );
  expect(filters).toEqual({
    country: "DE",
    provider: null,
    state: "all",
    tag: "role:gone",
  });
  const texts = (choices: Array<{ count: number; value: string }>) =>
    choices.map(({ count, value }) => `${value} ${count}`);
  const { countries, providers, tags } = filterChoices(rows, filters);
  expect(texts(countries)).toEqual(["DE 2", "SG 1"]);
  expect(texts(providers)).toEqual(["alpha 1", "beta 1"]);
  // Country and provider have a filter of their own.
  expect(texts(tags)).toEqual([
    "pci 1",
    "role:db 1",
    "role:gone 0",
    "role:web 2",
  ]);

  const found = (query: string) => {
    const chosen = readListFilters(new URLSearchParams(query));
    return rows
      .filter((entry) => matchesPlace(entry, chosen))
      .map(({ id }) => id);
  };
  expect(found("")).toEqual(["a", "b", "c"]);
  expect(found("country=DE&tag=role:web")).toEqual(["a", "b"]);
  expect(found("country=DE&provider=beta")).toEqual([]);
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
  } as const;
  writeListView(storage, { ...view, sorting: [...view.sorting] });
  expect(readListView(storage)).toEqual(view);
  expect(
    parseListView({ cardSize: "detailed", grouping: "tag:", sorting: [] }),
  ).toEqual({ ...DEFAULT_LIST_VIEW, cardSize: "detailed" });
  stored.set([...stored.keys()][0], "{not json");
  expect(readListView(storage)).toEqual(DEFAULT_LIST_VIEW);
});
