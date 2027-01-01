import { expect, test } from "@playwright/test";
import {
  choiceIncludes,
  NO_CHOICE,
  parseServerChoice,
  serverChoiceExpression,
  toggleServer,
  toggleTag,
  wordsAsExpression,
  type ServerChoice,
} from "../src/serverChoice";
import {
  agentsMatchingExpression,
  selectorExpressionForClientIds,
} from "../src/searchExpression";
import type { AgentView } from "../src/types";

const servers = [
  server("v-1", "ams-web-1", ["provider:hetzner", "web"]),
  server("v-2", "ams-db-1", ["provider:hetzner", "db"]),
  server("v-3", "fra-web-1", ["provider:ovh", "web", "country:DE"]),
  server("edge one", "odd", []),
];

function server(id: string, name: string, tags: string[]): AgentView {
  return {
    capabilities: {
      can_apply_process_limits: true,
      can_attempt_privileged_ops: true,
      can_manage_runtime_tunnels: true,
      max_job_timeout_secs: 3600,
      privilege_mode: "root",
    },
    display_name: name,
    id,
    status: "online",
    tags,
  };
}

function choice(part: Partial<ServerChoice>): ServerChoice {
  return { ...NO_CHOICE, ...part };
}

test("what was typed to find servers becomes an expression for just those", () => {
  const matching = (expression: string) =>
    agentsMatchingExpression(servers, expression);
  const found = (...ids: string[]) =>
    servers.filter(({ id }) => ids.includes(id));
  const written = (words: string[], ...ids: string[]) => {
    const expression = wordsAsExpression(words, found(...ids), matching);
    expect(matching(expression).map(({ id }) => id)).toEqual(ids);
    return expression;
  };
  expect(written(["ams"], "v-1", "v-2")).toBe("ams");
  expect(written(["ams", "web"], "v-1")).toBe("ams && web");
  // The list also looks at the tags.
  expect(written(["hetzner"], "v-1", "v-2")).toContain("tag:");
  // An address is not part of the language: the servers are named instead.
  expect(parseServerChoice(written(["198.51.100.7"], "v-3"))).toEqual(
    choice({ servers: ["v-3"] }),
  );
  expect(wordsAsExpression(["nobody"], [], matching)).toBe("");
});

test("nothing chosen is an empty expression, never the whole fleet", () => {
  expect(serverChoiceExpression(NO_CHOICE)).toBe("");
  expect(parseServerChoice("")).toEqual(NO_CHOICE);
  expect(parseServerChoice("  ")).toEqual(NO_CHOICE);
  expect(
    servers.some((candidate) => choiceIncludes(NO_CHOICE, candidate)),
  ).toBe(false);
});

const CHOICES: Array<[name: string, value: ServerChoice, expression: string]> = [
  ["all servers", choice({ all: true }), "id:*"],
  [
    "all but one",
    choice({ all: true, except: ["v-2"] }),
    "id:* && !(vps.id in [/^v-2$/])",
  ],
  ["one tag", choice({ tags: ["web"] }), "tag:web"],
  [
    "any of two tags",
    choice({ tags: ["provider:hetzner", "web"] }),
    "provider:hetzner || tag:web",
  ],
  [
    "both tags and one more server",
    choice({ match: "all", servers: ["v-2"], tags: ["provider:hetzner", "web"] }),
    "(provider:hetzner && tag:web) || vps.id in [/^v-2$/]",
  ],
  [
    "tags without two of their servers",
    choice({ except: ["v-1", "v-3"], tags: ["web", "db"] }),
    "(tag:web || tag:db) && !(vps.id in [/^v-1$/, /^v-3$/])",
  ],
  [
    "names that need quotes",
    choice({ servers: ["edge one"], tags: ["role:a b"] }),
    'tag:"role:a b" || vps.id in [/^edge one$/]',
  ],
];

for (const [name, value, expression] of CHOICES) {
  test(`writes and reads back: ${name}`, () => {
    expect(serverChoiceExpression(value)).toBe(expression);
    expect(parseServerChoice(expression)).toEqual(value);
    // The picker's own preview agrees with the selector language.
    expect(
      servers
        .filter((candidate) => choiceIncludes(value, candidate))
        .map((candidate) => candidate.id),
    ).toEqual(
      agentsMatchingExpression(servers, expression).map(
        (candidate) => candidate.id,
      ),
    );
  });
}

test("reads the expressions other pages hand over", () => {
  expect(parseServerChoice(selectorExpressionForClientIds(["v-1", "v-2"]))).toEqual(
    choice({ servers: ["v-1", "v-2"] }),
  );
  expect(parseServerChoice("*")).toEqual(choice({ all: true }));
  expect(parseServerChoice("tag:web && !id:v-1")).toEqual(
    choice({ except: ["v-1"], tags: ["web"] }),
  );
});

test("leaves richer expressions to the expression editor", () => {
  for (const expression of [
    "status:online",
    "tag:web && status:online",
    "name:edge*",
    "id:v-*",
    "edge",
    "(tag:a && tag:b) || tag:c",
    "vps.tag in [web, db]",
    "tag:web # production only",
    "tag:web &&",
  ]) {
    expect(parseServerChoice(expression), expression).toBeNull();
  }
});

test("clearing a server that a tag covers takes only that server out", () => {
  const web = choice({ tags: ["web"] });
  const without = toggleServer(web, "v-1", true);
  expect(without).toEqual(choice({ except: ["v-1"], tags: ["web"] }));
  expect(toggleServer(without, "v-1", true)).toEqual(web);
});

test("a server added by hand stays when its tag is removed", () => {
  const picked = toggleServer(NO_CHOICE, "v-1", false);
  const tagged = toggleTag(picked, "web");
  expect(toggleTag(tagged, "web")).toEqual(choice({ servers: ["v-1"] }));
  expect(toggleServer(picked, "v-1", false)).toEqual(NO_CHOICE);
});

test("picking a tag replaces the choice of all servers", () => {
  expect(toggleTag(choice({ all: true, except: ["v-2"] }), "web")).toEqual(
    choice({ tags: ["web"] }),
  );
});
