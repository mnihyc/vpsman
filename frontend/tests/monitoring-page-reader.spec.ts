import { expect, test } from "@playwright/test";
import { PageReader, type ReadRequest } from "../src/monitoring/pageReader";

type View = { name: string };

function request(id: string, range = "1d"): ReadRequest {
  return { path: `${id}?${range}`, subject: id };
}

/** Answers are given by hand, in any order. */
function source() {
  const open = new Map<
    string,
    { reject: (error: Error) => void; resolve: (view: View) => void }
  >();
  const asked: string[] = [];
  return {
    asked,
    open,
    read: (path: string) => {
      asked.push(path);
      return new Promise<View>((resolve, reject) => {
        open.set(path, { reject, resolve });
      });
    },
    async answer(path: string, name = path) {
      const waiting = open.get(path);
      if (!waiting) throw new Error(`${path} was not asked for`);
      open.delete(path);
      waiting.resolve({ name });
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    async fail(path: string, message: string) {
      open.get(path)?.reject(new Error(message));
      open.delete(path);
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

test("reads a few things at a time and all of them in the end", async () => {
  const api = source();
  const loader = new PageReader(api.read, () => undefined, 3);
  loader.show(
    ["a", "b", "c", "d", "e"].map((id) => request(id)),
    1_000,
  );
  expect(api.asked).toEqual(["a?1d", "b?1d", "c?1d"]);
  expect(loader.busy).toBe(true);
  await api.answer("b?1d");
  expect(api.asked).toHaveLength(4);
  for (const id of ["a", "c", "d", "e"]) await api.answer(`${id}?1d`);
  expect(loader.busy).toBe(false);
});

test("a late answer never replaces what is asked for now", async () => {
  const api = source();
  const loader = new PageReader(api.read, () => undefined, 3);
  loader.show([request("a", "1d")], 1_000);
  loader.show([request("a", "7d")], 1_000);
  await api.answer("a?7d", "week");
  await api.answer("a?1d", "day");
  expect(loader.entry(request("a", "7d")).view).toEqual({ name: "week" });
  expect(loader.entry(request("a", "7d")).stale).toBe(false);
});

test("the old curves stay, marked as old, until the new ones arrive", async () => {
  const api = source();
  const loader = new PageReader(api.read, () => undefined, 3);
  loader.show([request("a", "1d")], 1_000);
  await api.answer("a?1d", "day");
  loader.show([request("a", "7d")], 1_000);
  expect(loader.entry(request("a", "7d"))).toMatchObject({
    stale: true,
    view: { name: "day" },
  });
  // Another server never stands in.
  expect(loader.entry(request("b", "7d")).view).toBeNull();
  await api.answer("a?7d", "week");
  expect(loader.entry(request("a", "7d"))).toMatchObject({
    stale: false,
    view: { name: "week" },
  });
});

test("waiting requests nobody needs any more are not sent", async () => {
  const api = source();
  const loader = new PageReader(api.read, () => undefined, 3);
  loader.show(
    ["a", "b", "c", "d"].map((id) => request(id)),
    1_000,
  );
  loader.show([request("e")], 1_000);
  for (const id of ["a", "b", "c"]) await api.answer(`${id}?1d`);
  await api.answer("e?1d");
  expect(api.asked).toEqual(["a?1d", "b?1d", "c?1d", "e?1d"]);
});

test("going back to a recent choice needs no new request", async () => {
  const api = source();
  let now = 0;
  const loader = new PageReader(
    api.read,
    () => undefined,
    3,
    () => now,
  );
  loader.show([request("a", "1d")], 1_000);
  await api.answer("a?1d");
  loader.show([request("a", "7d")], 1_000);
  await api.answer("a?7d");
  now = 500;
  loader.show([request("a", "1d")], 1_000);
  expect(api.asked).toHaveLength(2);
  now = 5_000;
  loader.show([request("a", "1d")], 1_000);
  expect(api.asked).toHaveLength(3);
});

test("an earlier choice does not pass for one that failed", async () => {
  const api = source();
  const loader = new PageReader(api.read, () => undefined, 3);
  loader.show([request("a", "1d")], 1_000);
  await api.answer("a?1d", "day");
  loader.show([request("a", "7d")], 1_000);
  await api.fail("a?7d", "No answer");
  expect(loader.entry(request("a", "7d"))).toEqual({
    error: "No answer",
    loadedAt: null,
    stale: false,
    view: null,
  });
  loader.refresh();
  await api.answer("a?7d", "week");
  expect(loader.entry(request("a", "7d"))).toMatchObject({
    error: null,
    view: { name: "week" },
  });
});

test("a failed refresh keeps the data and says what went wrong", async () => {
  const api = source();
  let now = 100;
  const loader = new PageReader(
    api.read,
    () => undefined,
    3,
    () => now,
  );
  loader.show([request("a")], 1_000);
  await api.answer("a?1d", "first");
  now = 200;
  loader.refresh();
  await api.fail("a?1d", "No answer");
  expect(loader.entry(request("a"))).toEqual({
    error: "No answer",
    loadedAt: 100,
    stale: false,
    view: { name: "first" },
  });
  loader.refresh();
  await api.answer("a?1d", "second");
  expect(loader.entry(request("a"))).toMatchObject({
    error: null,
    loadedAt: 200,
    view: { name: "second" },
  });
});
