import { expect, test } from "@playwright/test";
import { parseSearchExpression } from "../src/searchExpression";
import { searchProblem } from "../src/searchProblem";

const BROKEN = [
  "provider:",
  ":hetzner",
  "(role:edge",
  "role:edge)",
  "role:edge &&",
  "&& role:edge",
  "role:edge || || role:db",
  "!",
  "name = ",
  "name in a",
  "name in []",
  "name in [a b]",
  "name in [(]",
  'name = "edge',
  "name in [/edge]",
  "name in [/edge/i]",
  "name in [/(/]",
  "role:edge ]",
  "/* note",
  "role:edge & role:db",
  "vps.rules",
  "vps.rules.quota",
  "vps.rules:nothing",
  "vps.rules != traffic.quota.total",
  "vps.rules > traffic.quota.total",
  "vps.rules not in [traffic.quota.total]",
  "vps.rules:product.name > 3",
  "vps.rules:traffic.reset_day > 50",
  "vps.rules:traffic.quota.total > many",
  "vps.rules:traffic.reset_day = never",
];

test("every way to break a filter is explained in plain words", () => {
  const raw: string[] = [];
  for (const expression of BROKEN) {
    const { error } = parseSearchExpression(expression);
    expect(error, expression).not.toBeNull();
    const sentence = searchProblem(error)!;
    if (sentence.toLowerCase() === error!.toLowerCase()) raw.push(error!);
    expect(sentence, expression).toMatch(/^[A-Z“].*\.$/s);
    expect(sentence, expression).not.toMatch(
      /operand|scalar|namespace|predicate|VPS rule|membership|token/i,
    );
  }
  expect(raw).toEqual([]);
});

test("a message that is not known is shown as it is", () => {
  expect(searchProblem("gateway is restarting")).toBe("Gateway is restarting");
  expect(searchProblem(null)).toBeNull();
});
