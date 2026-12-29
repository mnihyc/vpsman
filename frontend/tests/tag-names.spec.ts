import { expect, test } from "@playwright/test";
import {
  knownTags,
  matchingTags,
  NEW_SERVER_TAG_LIMITS,
  splitTagText,
  tagListError,
  tagNameError,
  withTags,
} from "../src/tagNames";

test("accepts the names the control plane accepts", () => {
  for (const name of [
    "maintenance",
    "provider:hetzner",
    "country:US",
    "app:web:blue",
    "a.b_c-d",
    "x".repeat(128),
  ]) {
    expect(tagNameError(name), name).toBeNull();
  }
});

test("explains every name the control plane refuses", () => {
  const refused: Array<[string, RegExp]> = [
    ["x".repeat(129), /up to 128 characters/],
    ["role edge", /letters, numbers/],
    ["rôle:edge", /letters, numbers/],
    ["role:", /both sides of the colon/],
    [":edge", /both sides of the colon/],
    ["a::b", /both sides of the colon/],
    ["id:v-1", /cannot start with id:/],
    ["name:edge", /cannot start with id: or name:/],
  ];
  for (const [name, message] of refused) {
    expect(tagNameError(name), name).toMatch(message);
  }
});

test("applies the stricter limits of adding a server", () => {
  expect(tagListError(["x".repeat(64)], NEW_SERVER_TAG_LIMITS)).toBeNull();
  expect(tagListError(["x".repeat(65)], NEW_SERVER_TAG_LIMITS)).toMatch(
    /up to 64 characters/,
  );
  const many = Array.from({ length: 33 }, (_, index) => `t${index}`);
  expect(tagListError(many, NEW_SERVER_TAG_LIMITS)).toBe(
    "Up to 32 tags can be set here.",
  );
  expect(tagListError(many)).toBeNull();
  expect(tagListError(["ok", "not ok!"])).toMatch(/^not ok!: /);
});

test("splits pasted text and keeps each tag once", () => {
  expect(splitTagText(" role:edge, country:US\nweb ")).toEqual([
    "role:edge",
    "country:US",
    "web",
  ]);
  expect(splitTagText(" , ")).toEqual([]);
  expect(withTags(["web"], ["db", "web"])).toEqual(["web", "db"]);
});

test("counts servers per tag and lists the most used first", () => {
  expect(
    knownTags(
      [{ tags: ["web", "web", "eu"] }, { tags: ["eu"] }, { tags: [] }],
      ["unused", "eu"],
    ),
  ).toEqual([
    { count: 2, name: "eu" },
    { count: 1, name: "web" },
    { count: 0, name: "unused" },
  ]);
});

test("suggests the exact tag, then beginnings, then values, then the rest", () => {
  const known = [
    { count: 9, name: "team:edgeless" },
    { count: 8, name: "role:edge" },
    { count: 7, name: "edge-old" },
    { count: 6, name: "old-edge" },
    { count: 5, name: "Edge" },
    { count: 4, name: "db" },
  ];
  expect(matchingTags(known, "edge").map((tag) => tag.name)).toEqual([
    "Edge",
    "edge-old",
    "team:edgeless",
    "role:edge",
    "old-edge",
  ]);
  expect(matchingTags(known, "", ["db"]).map((tag) => tag.name)).toEqual([
    "team:edgeless",
    "role:edge",
    "edge-old",
    "old-edge",
    "Edge",
  ]);
});
