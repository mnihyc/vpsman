import { expect, test } from "@playwright/test";
import {
  copyName,
  forFromServers,
  FOR_ANY_SERVER,
  sameIdentity,
  saveCommandRequest,
  savedFor,
  savedForExpression,
  savedSettings,
  saveProblems,
  scopeOf,
} from "../src/panels/run/savedCommand";
import type { CommandTemplateRecord } from "../src/types";

function saved(part: Partial<CommandTemplateRecord>): CommandTemplateRecord {
  return {
    actor_id: null,
    built_in: false,
    command_type: "shell_argv",
    created_at: "2026-06-01T00:00:00Z",
    defaults: {},
    display_group: null,
    id: "saved",
    name: "Restart web",
    operation: { argv: ["/bin/true"], pty: false, type: "shell" },
    scope_kind: "global",
    scope_value: null,
    updated_at: "2026-06-01T00:00:00Z",
    ...part,
  };
}

test("a command is saved with the settings the API stores beside it", () => {
  expect(
    saveCommandRequest({
      forceUnprivileged: false,
      maxTimeoutSecs: 90,
      name: "  Restart web ",
      operation: { argv: ["/bin/systemctl", "restart", "nginx"], pty: false, type: "shell" },
      scope: scopeOf({ kind: "tag", value: "web" }),
    }),
  ).toEqual({
    confirmed: true,
    defaults: {
      confirmed: true,
      destructive: true,
      force_unprivileged: false,
      max_timeout_secs: 90,
    },
    display_group: "shell",
    name: "Restart web",
    operation: { argv: ["/bin/systemctl", "restart", "nginx"], pty: false, type: "shell" },
    scope_kind: "tag",
    scope_value: "web",
  });
  const read = saveCommandRequest({
    forceUnprivileged: false,
    maxTimeoutSecs: null,
    name: "Users",
    operation: { type: "user_sessions" },
    scope: scopeOf(FOR_ANY_SERVER),
  });
  expect(read).toMatchObject({ scope_kind: "global", scope_value: null });
  expect(read.defaults).toEqual({
    confirmed: false,
    destructive: false,
    force_unprivileged: false,
  });
});

test("an unchanged scope keeps its stored spelling, or saving would add a copy", () => {
  const stored = saved({ scope_kind: "provider", scope_value: "provider:hetzner" });
  expect(savedFor(stored)).toEqual({ kind: "provider", value: "hetzner" });
  expect(savedForExpression(stored)).toBe("provider:hetzner");
  expect(savedForExpression({scope_kind:"client",scope_value:"id:Edge.1"})).toBe("vps.id in [/^Edge\\.1$/]");
  expect(scopeOf({ kind: "provider", value: "hetzner" }, stored)).toEqual({
    scope_kind: "provider",
    scope_value: "provider:hetzner",
  });
  expect(scopeOf({ kind: "tag", value: "web" }, stored)).toEqual({
    scope_kind: "tag",
    scope_value: "web",
  });
  expect(sameIdentity(stored, "Restart web", { kind: "provider", value: "hetzner" })).toBe(true);
  expect(sameIdentity(stored, "Restart web", FOR_ANY_SERVER)).toBe(false);
  expect(sameIdentity(stored, "Other", { kind: "provider", value: "hetzner" })).toBe(false);
});

test("what it is for follows from the chosen servers when they are one thing", () => {
  expect(forFromServers("tag:web")).toEqual({ kind: "tag", value: "web" });
  expect(forFromServers("provider:hetzner")).toEqual({ kind: "provider", value: "hetzner" });
  expect(forFromServers("id:v-1")).toEqual({ kind: "client", value: "v-1" });
  for (const several of ["", "id:*", "tag:web || tag:db", "tag:web && !(id:v-1)", "name = x"]) {
    expect(forFromServers(several), several).toEqual(FOR_ANY_SERVER);
  }
});

test("stored settings are read back and a copy gets a free name", () => {
  expect(savedSettings(saved({ defaults: { max_timeout_secs: 60 } }))).toEqual({
    forceUnprivileged: false,
    maxTimeoutSecs: 60,
  });
  expect(savedSettings(saved({ defaults: null }))).toEqual({
    forceUnprivileged: false,
    maxTimeoutSecs: null,
  });
  expect(copyName("web", new Set(["web copy", "web copy 2"]))).toBe("web copy 3");
  expect(saveProblems(" ", { kind: "tag", value: "" })).toEqual({
    name: "Enter a name",
    value: "Choose one",
  });
  expect(saveProblems("x".repeat(97), FOR_ANY_SERVER).name).toBe("The name is too long");
});
