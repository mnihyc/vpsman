import { expect, test } from "@playwright/test";
import {
  freezeTagChange,
  namesTag,
  serversToChange,
  sharedTags,
  signTagChange,
  signTagDeletion,
  tagPreviewRequest,
  tagUsage,
  usageText,
} from "../src/servers/tagChanges";
import type {
  AgentView,
  FleetAlertPolicyRecord,
  ScheduleRecord,
} from "../src/types";

const material = { superKeyHex: "22".repeat(32) };

function server(id: string, tags: string[]): AgentView {
  return {
    capabilities: {
      can_apply_process_limits: true,
      can_attempt_privileged_ops: true,
      can_manage_runtime_tunnels: true,
      max_job_timeout_secs: 3600,
      privilege_mode: "root",
    },
    display_name: id,
    id,
    status: "online",
    tags,
  };
}

test("preview, signature and change carry the same three values", async () => {
  const change = freezeTagChange("add", "role:edge", [
    server("v-2", []),
    server("v-1", []),
  ]);
  const shared = {
    action: "add",
    selector_expression: "id:v-1 || id:v-2",
    tag: "role:edge",
    target_client_ids: ["v-1", "v-2"],
  };
  expect(tagPreviewRequest(change)).toEqual({
    ...shared,
    confirmed: false,
    privilege_assertion: null,
  });
  const request = await signTagChange(change, "hash-of-the-preview", material);
  expect(request).toMatchObject({
    ...shared,
    confirmed: true,
    preview_hash: "hash-of-the-preview",
  });
  expect(request.privilege_assertion.expires_unix * 1000).toBeGreaterThan(
    Date.now(),
  );
});

test("a deletion is signed for the servers of its own preview", async () => {
  const one = await signTagDeletion("role:edge", ["v-1"], material);
  const two = await signTagDeletion("role:edge", ["v-1", "v-2"], material);
  expect(one).not.toEqual(two);
});

test("undo concerns only the servers that really changed", () => {
  const servers = [
    server("a", ["role:edge"]),
    server("b", []),
    server("c", ["role:edge", "pci"]),
  ];
  const ids = (action: "add" | "remove") =>
    serversToChange(action, "role:edge", servers).map(({ id }) => id);
  expect(ids("add")).toEqual(["b"]);
  expect(ids("remove")).toEqual(["a", "c"]);
});

test("tags of several servers: the common ones first", () => {
  expect(
    sharedTags([
      server("a", ["pci", "role:edge"]),
      server("b", ["role:edge", "role:edge"]),
      server("c", ["app:web", "role:edge"]),
    ]),
  ).toEqual([
    { count: 3, name: "role:edge" },
    { count: 1, name: "app:web" },
    { count: 1, name: "pci" },
  ]);
});

test("finds a tag in a choice of servers, but not inside another tag", () => {
  for (const text of [
    "role:edge",
    "tag:role:edge",
    "tags:role:edge",
    "vps.tag:role:edge",
    "vps.tags:ROLE:EDGE && status:online",
    "(pci || role:edge)",
  ]) {
    expect(namesTag(text, "role:edge"), text).toBe(true);
  }
  for (const text of ["role:edge-2", "my-role:edge", "role:edges", "", null]) {
    expect(namesTag(text, "role:edge"), String(text)).toBe(false);
  }
  expect(namesTag("app.v1", "app.v1")).toBe(true);
  expect(namesTag("appxv1", "app.v1")).toBe(false);
});

test("deleted schedules and rules that are off do not count as use", () => {
  const schedule = (selector_expression: string, deleted_at: string | null) =>
    ({
      deleted_at,
      id: selector_expression,
      selector_expression,
    }) as ScheduleRecord;
  const rule = (selector_expression: string, enabled: boolean) =>
    ({
      enabled,
      id: selector_expression,
      selector_expression,
    }) as FleetAlertPolicyRecord;
  const usage = tagUsage(
    "pci",
    [
      schedule("pci", null),
      schedule("pci", "2026-01-01T00:00:00Z"),
      schedule("edge", null),
    ],
    [rule("tag:pci", true), rule("tag:pci", false), rule("pci && edge", true)],
  );
  expect(usage.rules.map(({ id }) => id)).toEqual(["tag:pci", "pci && edge"]);
  expect(usage.schedules.map(({ id }) => id)).toEqual(["pci"]);
  expect(usageText(usage)).toBe("1 schedule, 2 alert rules");
  expect(usageText({ rules: [], schedules: [] })).toBeNull();
});
