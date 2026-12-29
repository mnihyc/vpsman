import { expect, test } from "@playwright/test";
import { reconcileColumnOrder } from "../src/components/ConsoleDataGrid";

test("a saved column order survives new, removed and repeated columns", () => {
  const defaults = ["name", "state", "provider", "traffic"];

  expect(reconcileColumnOrder([], defaults)).toEqual(defaults);
  expect(reconcileColumnOrder(["state", "name"], defaults)).toEqual([
    "state",
    "name",
    "provider",
    "traffic",
  ]);
  expect(
    reconcileColumnOrder(
      ["traffic", "gone", "traffic", "name", "state", "provider"],
      defaults,
    ),
  ).toEqual(["traffic", "name", "state", "provider"]);
});
