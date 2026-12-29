import { expect, test } from "@playwright/test";
import { buildTagOrderBlocks, tagOrderLeafId } from "../src/tagOrder";
import {
  startTagOrder,
  tagOrderChanged,
  topLevelId,
  withDrop,
  withSavedOrder,
  withSortByName,
  withSortedGroup,
  withStep,
} from "../src/servers/tags/tagOrderDraft";

const names = [
  "provider:Zeta",
  "provider:A10",
  "provider:A2",
  "maintenance",
  "country:US",
  "country:DE",
  "provider:Beta",
  "provider:Alpha",
  "backup",
];
const start = startTagOrder({ names, sortByName: false });
const leaf = tagOrderLeafId;
const group = (first: string) => {
  const block = buildTagOrderBlocks(names).find((own) => own.names[0] === first);
  if (!block) throw new Error(`No group starts with ${first}`);
  return topLevelId(block);
};

test("moving back is not a change", () => {
  const moved = withDrop(start, leaf("backup"), leaf("maintenance"));
  expect(tagOrderChanged(moved)).toBe(true);
  const back = withDrop(moved, leaf("backup"), leaf("provider:Alpha"));
  expect(tagOrderChanged(back)).toBe(false);
});

test("a group moves as a whole, and joins one of the same kind it lands next to", () => {
  const moved = withDrop(start, group("country:US"), group("provider:Zeta"));
  expect(moved.current.names.slice(0, 5)).toEqual([
    "country:US",
    "country:DE",
    "provider:Zeta",
    "provider:A10",
    "provider:A2",
  ]);
});

test("dropping on a closed group goes before it from below and after it from above", () => {
  expect(
    withDrop(start, leaf("backup"), group("country:US")).current.names.slice(3, 6),
  ).toEqual(["maintenance", "backup", "country:US"]);
  expect(
    withDrop(start, leaf("maintenance"), group("country:US")).current.names.slice(3, 6),
  ).toEqual(["country:US", "country:DE", "maintenance"]);
});

test("a tag steps inside its group, a single tag and a group step over their neighbors", () => {
  expect(withStep(start, leaf("provider:A10"), -1).current.names.slice(0, 3)).toEqual([
    "provider:A10",
    "provider:Zeta",
    "provider:A2",
  ]);
  // The first of its group has nowhere to go inside it.
  expect(withStep(start, leaf("provider:Zeta"), -1)).toBe(start);
  expect(withStep(start, leaf("maintenance"), 1).current.names.slice(3, 6)).toEqual([
    "country:US",
    "country:DE",
    "maintenance",
  ]);
  expect(withStep(start, group("provider:Zeta"), 1).current.names.slice(0, 2)).toEqual([
    "maintenance",
    "provider:Zeta",
  ]);
});

test("sorting by name keeps the groups in place, once or for good", () => {
  const once = withSortedGroup(start, group("provider:Zeta"));
  expect(once.current.names.slice(0, 4)).toEqual([
    "provider:A2",
    "provider:A10",
    "provider:Zeta",
    "maintenance",
  ]);
  expect(once.current.names.slice(6, 8)).toEqual(["provider:Beta", "provider:Alpha"]);
  const always = withSortByName(start, true);
  expect(always.current.names.slice(6, 8)).toEqual(["provider:Alpha", "provider:Beta"]);
  expect(tagOrderChanged(withSortByName(start, true))).toBe(true);
  // Turned off again, the order that was reached stays; only the rule is gone.
  expect(withSortByName(always, false).current.names).toEqual(always.current.names);
});

test("a newer saved order is taken over, unless somebody is moving tags", () => {
  const newer = { names: ["backup", ...names.slice(0, 8)], sortByName: true };
  expect(withSavedOrder(start, newer)).toEqual(startTagOrder(newer));

  const moved = withDrop(start, leaf("maintenance"), group("country:US"));
  const merged = withSavedOrder(moved, {
    names: [...names.filter((name) => name !== "backup"), "provider:C"],
    sortByName: false,
  });
  expect(merged.current.names).toEqual([
    "provider:Zeta",
    "provider:A10",
    "provider:A2",
    "country:US",
    "country:DE",
    "maintenance",
    "provider:Beta",
    "provider:Alpha",
    "provider:C",
  ]);
  expect(tagOrderChanged(merged)).toBe(true);
});
