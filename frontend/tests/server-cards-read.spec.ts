import { expect, test } from "@playwright/test";
import { readServerCards } from "../src/servers/readServerCards";
import type { MonitoringCardsPageView } from "../src/types";

function page(
  ids: string[],
  offset: number,
  total: number,
  next_offset: number | null,
): MonitoringCardsPageView {
  return {
    items: ids.map((id) => ({ client: { id } })),
    limit: 2,
    next_offset,
    offset,
    total,
  } as unknown as MonitoringCardsPageView;
}

function answers(...pages: MonitoringCardsPageView[]) {
  const asked: number[] = [];
  return {
    asked,
    read: async (offset: number) => {
      asked.push(offset);
      const next = pages.shift();
      if (!next) throw new Error("asked for a page that does not exist");
      return next;
    },
  };
}

test("reads every page and returns every server once", async () => {
  const source = answers(
    page(["a", "b"], 0, 3, 2),
    page(["c"], 2, 3, null),
  );
  const cards = await readServerCards(source.read, () => true);
  expect(cards?.map((card) => card.client.id)).toEqual(["a", "b", "c"]);
  expect(source.asked).toEqual([0, 2]);
});

const BROKEN: Array<[string, MonitoringCardsPageView[], RegExp]> = [
  ["a wrong offset", [page(["a"], 5, 1, null)], /wrong order/],
  [
    "a server on two pages",
    [page(["a", "b"], 0, 4, 2), page(["b", "c"], 2, 4, null)],
    /twice/,
  ],
  ["more servers than announced", [page(["a", "b"], 0, 1, null)], /longer/],
  ["an early end", [page(["a"], 0, 2, null)], /too early/],
  ["an empty page that continues", [page([], 0, 2, 0)], /did not continue/],
  ["a gap between pages", [page(["a"], 0, 5, 3)], /did not continue/],
  ["a page beyond the end", [page(["a", "b"], 0, 2, 2), page([], 2, 1, null)], /longer/],
];

for (const [what, pages, message] of BROKEN) {
  test(`refuses a list with ${what}`, async () => {
    await expect(
      readServerCards(answers(...pages).read, () => true),
    ).rejects.toThrow(message);
  });
}

test("stops asking once nobody looks at the result", async () => {
  const source = answers(page(["a", "b"], 0, 4, 2), page(["c", "d"], 2, 4, null));
  expect(await readServerCards(source.read, () => false)).toBeNull();
  expect(source.asked).toEqual([0]);
});
