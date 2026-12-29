import { expect, test } from "@playwright/test";
import {
  auditClientIds,
  presentAudit,
  type AuditNames,
} from "../src/auditPresentation";
import type { AuditLogRecord, JsonValue } from "../src/types";

function auditRecord(
  metadata: JsonValue,
  overrides: Partial<AuditLogRecord> = {},
): AuditLogRecord {
  return {
    action: "monitoring_share.visitor_opened",
    actor_id: null,
    command_hash: null,
    created_at: "2026-08-02T00:00:00Z",
    id: "audit-test",
    metadata,
    target: "monitoring_share:11111111-2222-4333-8444-555555555555",
    ...overrides,
  };
}

const OLGA = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const NOC = "99999999-aaaa-4bbb-8ccc-000000000002";

const known =
  (entries: Record<string, string>) =>
  (id: string): string | null =>
    entries[id] ?? null;
const names: AuditNames = {
  object: known({
    "monitoring_share:51515151-0000-4000-8000-000000000001": "Status page",
    "tunnel_plan:61616161-0000-4000-8000-000000000001": "tokyo-paris",
  }),
  person: known({ [NOC]: "noc-operator" }),
  server: (id) => ({ "v-1": "edge-01", "v-2": "core-02" })[id] ?? id,
  sessionOwner: known({ "session-1": "noc-operator" }),
};

function sentence(
  action: string,
  target: string,
  metadata: JsonValue = {},
): string {
  return presentAudit(auditRecord(metadata, { action, target }), names).what;
}

test("backup cleanup separates preview, queue acceptance and confirmed removal", () => {
  const action = "backup_policy.retention_pruned";
  const target = "backup_policy_retention";
  expect(sentence(action, target, { dry_run: true })).toBe(
    "Previewed backup cleanup",
  );
  expect(sentence(action, target, { result: "queued", queued_rows: 2 })).toBe(
    "Queued old backups for cleanup",
  );
  expect(
    sentence(action, target, {
      result: "succeeded",
      pruned_rows: 0,
      object_delete_requested: true,
    }),
  ).toBe("Requested cleanup of old backups");
  expect(
    sentence("backup_policy.artifact_removed", "backup_request:id", {
      client_id: "v-1",
    }),
  ).toBe("Removed an old backup of edge-01");
});

test("an entry says who it was without guessing", () => {
  const actor = (metadata: JsonValue, overrides: Partial<AuditLogRecord> = {}) => {
    const { actor, actorDetail } = presentAudit(
      auditRecord(metadata, overrides),
      names,
    );
    return [actor, actorDetail];
  };
  expect(
    actor(
      { operator_role: "admin", operator_username: "olga" },
      { actor_id: OLGA },
    ),
  ).toEqual(["olga", "Admin"]);
  // An old entry has the id of the account, but not its name.
  expect(actor({}, { actor_id: NOC })).toEqual(["noc-operator", null]);
  expect(actor({}, { actor_id: OLGA })).toEqual(["Operator aaaaaaaa", null]);
  expect(
    actor({
      origin_kind: "public_share",
      visitor_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    }),
  ).toEqual(["Visitor of a shared page", "Visitor aaaaaaaa"]);
  expect(
    actor(
      { attempted_username: "root" },
      { action: "operator_auth.login_failure", target: "operator-login:root" },
    ),
  ).toEqual(["Not signed in", "Typed the username root"]);
  expect(actor({ source_schedule_id: "51515151" })).toEqual(["Schedule", null]);
  expect(actor({ component: "history-retention-controller" })).toEqual([
    "System",
    "History retention controller",
  ]);
  expect(actor({})).toEqual(["System", null]);
});

test("what a schedule does is not put down to its owner", () => {
  const run = presentAudit(
    auditRecord(
      {
        operator_username: "olga",
        origin_kind: "worker",
        schedule_name: "Nightly",
      },
      { action: "schedule.due_no_targets", actor_id: OLGA },
    ),
  );
  expect(run).toMatchObject({
    actor: "Schedule",
    actorDetail: "Owner olga",
    actorId: null,
  });
  const backup = presentAudit(
    auditRecord(
      { source_schedule_id: "schedule-1" },
      { action: "backup.requested_metadata_only", actor_id: NOC },
    ),
    names,
  );
  expect(backup.actor).toBe("Schedule");
  // Changing a schedule is something a person did.
  const change = presentAudit(
    auditRecord(
      { operator_username: "olga", origin_kind: "operator_request" },
      { action: "schedule.updated", actor_id: OLGA },
    ),
  );
  expect(change).toMatchObject({ actor: "olga", actorId: OLGA });
});

test("metadata of the wrong type is not turned into facts", () => {
  const presentation = presentAudit(
    auditRecord({
      job_id: { id: "11111111-1111-4111-8111-111111111111" },
      operator_username: ["olga"],
      remote_ip: 42,
      result: { status: "failed" },
      user_agent: null,
      visitor_id: true,
    }),
  );
  expect(presentation).toMatchObject({
    actor: "System",
    outcome: null,
    references: [],
    userAgent: null,
  });
});

test("the address of a visitor is read under both of its names", () => {
  for (const key of ["remote_ip", "source_ip"]) {
    expect(
      presentAudit(auditRecord({ [key]: "203.0.113.80" })).sourceIp,
    ).toBe("203.0.113.80");
  }
});

test("only problems are mentioned as a result", () => {
  const outcome = (result: string) =>
    presentAudit(auditRecord({ result })).outcome;
  for (const expected of ["accepted", "completed", "recorded", "succeeded"]) {
    expect(outcome(expected), expected).toBeNull();
  }
  expect(outcome("failure")).toEqual({ label: "Failed", tone: "bad" });
  expect(outcome("throttled")).toEqual({ label: "Blocked", tone: "bad" });
  expect(outcome("ignored")).toEqual({ label: "Ignored", tone: "warn" });
  expect(outcome("unavailable")).toEqual({
    label: "Not available",
    tone: "warn",
  });
  // A result this console does not know is shown, but not judged.
  expect(outcome("half_done")).toEqual({ label: "Half done", tone: "off" });
});

test("the state of a server counts as a result only for job results", () => {
  const skipped = { status: "skipped" };
  expect(
    presentAudit(
      auditRecord(skipped, { action: "job.target_result", target: "client:v-1" }),
    ).outcome,
  ).toEqual({ label: "Skipped", tone: "warn" });
  expect(presentAudit(auditRecord(skipped)).outcome).toBeNull();
  expect(
    presentAudit(auditRecord({ details: { status: "failed" } })).outcome,
  ).toBeNull();
});

test("a failed sign-in gives the reason in words", () => {
  expect(
    presentAudit(
      auditRecord(
        { reason: "bad_totp", result: "failure" },
        { action: "operator_auth.login_failure" },
      ),
    ).outcome,
  ).toEqual({ label: "Wrong code", tone: "warn" });
});

test("links lead only to ids the entry itself records", () => {
  const first = "11111111-1111-4111-8111-111111111111";
  const second = "22222222-2222-4222-8222-222222222222";
  const session = "aaaaaaaa-1111-4222-8333-bbbbbbbbbbbb";
  const { references } = presentAudit(
    auditRecord({
      agent_lost_job_ids: [first, 7, ""],
      nested: { job_id: "33333333-3333-4333-8333-333333333333" },
      revoked_operator_session_id: session,
      skipped_unstarted_job_ids: [second, first],
    }),
  );
  expect(references).toEqual([
    { id: first, kind: "job" },
    { id: second, kind: "job" },
    { id: session, kind: "operator_session" },
  ]);
});

test("old monitoring entries keep their facts one level down", () => {
  const details = {
    schedule_id: "11111111-2222-4333-8444-555555555555",
    target_client_ids: ["v-1", "v-15"],
    target_count: 2,
  };
  const record = auditRecord({ component: "monitoring-controller", details });
  expect(auditClientIds(record)).toEqual(["v-1", "v-15"]);
  expect(presentAudit(record).references).toEqual([
    { id: "11111111-2222-4333-8444-555555555555", kind: "schedule" },
  ]);
  // Anybody else's nested values may belong to something else.
  const other = auditRecord({ component: "job-controller", details });
  expect(auditClientIds(other)).toEqual([]);
  expect(presentAudit(other).references).toEqual([]);
});

test("a sentence names what was changed", () => {
  expect(sentence("client_key.revoked", "client:v-1")).toBe(
    "Revoked the key of edge-01",
  );
  expect(
    sentence("job.dispatch_requested", "job:1", {
      client_ids: ["v-1", "v-2"],
      command_type: "network_speed_test",
      target_count: 2,
    }),
  ).toBe("Speed test on edge-01 and core-02");
  expect(
    sentence("job.dispatch_requested", "job:1", {
      command_type: "network_speed_test",
      target_count: 104,
    }),
  ).toBe("Speed test on 104 servers");
  expect(
    sentence("operator.password_reset", "operator:aaaaaaaa-bbbb", {
      target_operator_username: "olga",
    }),
  ).toBe("Reset the password of olga");
  expect(
    sentence("history_retention.pruned", "history_retention:job_outputs"),
  ).toBe("Cleaned up job output");
  expect(
    sentence("agent.alias_updated", "client:v-1", {
      new_display_name: "edge-01",
      old_display_name: "test",
    }),
  ).toBe("Renamed test to edge-01");
});

test("one action that means two things gets two sentences", () => {
  expect(sentence("agent_identity.upserted", "client:v-1")).toBe(
    "Added the server edge-01",
  );
  expect(
    sentence("agent_identity.upserted", "client:v-1", {
      replace_existing_key: true,
    }),
  ).toBe("Assigned a new key to edge-01");
});

test("an account is named even if its entry has only the id", () => {
  expect(sentence("operator.disabled", `operator:${NOC}`)).toBe(
    "Disabled the account noc-operator",
  );
  expect(sentence("operator.updated", `operator:${OLGA}`)).toBe(
    "Changed the access of aaaaaaaa",
  );
  expect(
    sentence("operator_session.revoked", "operator-session:session-1", {
      revoked_operator_session_id: "session-1",
    }),
  ).toBe("Ended a session of noc-operator");
  expect(
    sentence("operator_session.revoked", "operator-session:session-2"),
  ).toBe("Ended a session");
});

test("things are named by what the entry or the rest of the log knows", () => {
  const share = "51515151-0000-4000-8000-000000000001";
  const tunnel = "61616161-0000-4000-8000-000000000001";
  expect(
    sentence("fleet.alert_policy_upserted", `fleet_alert_policy:${share}`, {
      policy: { name: "Disk almost full" },
    }),
  ).toBe("Saved the alert rule Disk almost full");
  expect(
    sentence("monitoring_share.definition_updated", `monitoring_share:${share}`, {
      after: { name: "Status" },
      before: { name: "Old status" },
    }),
  ).toBe("Changed the shared page Status");
  expect(
    sentence("monitoring_share.visitor_opened", `monitoring_share:${share}`),
  ).toBe("Opened the shared page Status page");
  expect(
    sentence("network.tunnel_connection_assessed", `tunnel_plan:${tunnel}`),
  ).toBe("Rated the tunnel tokyo-paris");
  // A name is shown as it is, whatever characters it has.
  expect(
    sentence("schedule.created", "schedule:1", { name: "Pay $& for {server}" }),
  ).toBe("Created the schedule Pay $& for {server}");
});

test("one entry about several things counts them", () => {
  const shares = [1, 2, 3].map(
    (index) => `51515151-0000-4000-8000-00000000000${index}`,
  );
  const stopped = (share_ids: string[]) =>
    sentence("monitoring_share.revoked", "monitoring_shares:bulk", {
      share_ids,
    });
  expect(stopped(shares)).toBe("Stopped sharing 3 pages");
  expect(stopped(shares.slice(0, 1))).toBe("Stopped sharing the page Status page");
  expect(stopped(shares.slice(1, 2))).toBe("Stopped sharing a page");
  expect(
    sentence("ping_target.bulk_disabled", "ping_targets:bulk", {
      target_ids: ["ping-1", "ping-2"],
    }),
  ).toBe("Turned off 2 ping targets");
  expect(
    sentence("network.tunnel_plan_evidence_cleared", "tunnel_plans:bulk", {
      plan_ids: ["tunnel-1", "tunnel-2"],
    }),
  ).toBe("Cleared the measurements of 2 tunnels");
});

test("a server and the one that replaces it are not mixed up", () => {
  const both = { source_client_id: "v-1", target_client_id: "v-2" };
  expect(
    sentence("migration.linked_metadata_only", "migration_link:1", both),
  ).toBe("Recorded that core-02 replaces edge-01");
  expect(sentence("restore.planned_metadata_only", "restore_plan:1", both)).toBe(
    "Prepared a restore of edge-01 to core-02",
  );
  expect(
    sentence("restore.planned_metadata_only", "restore_plan:1", {
      source_client_id: "v-2",
      target_client_id: "v-2",
    }),
  ).toBe("Prepared a restore to core-02");
  // The job that belongs to it does not record its type.
  expect(
    sentence("job.dispatch_requested", "api:/api/v1/jobs", {
      migration_link_id: "1",
      target_client_ids: ["v-2"],
    }),
  ).toBe("Restore backup on core-02");
});

test("a server that comes and goes is told apart from a change to it", () => {
  const state = (status: string, result = status) => {
    const { actor, outcome, what } = presentAudit(
      auditRecord(
        { result },
        { action: `agent.status_${status}`, target: "client:v-1" },
      ),
      names,
    );
    return [actor, what, outcome?.label ?? null];
  };
  expect(state("online")).toEqual(["System", "edge-01 came online", null]);
  expect(state("offline")).toEqual(["System", "edge-01 went offline", "Offline"]);
  // The control plane's worker words the same change differently.
  expect(state("offline", "transitioned")).toEqual([
    "System",
    "edge-01 went offline",
    "Offline",
  ]);
  expect(state("disconnected")).toEqual([
    "System",
    "edge-01 lost its connection",
    "Connection lost",
  ]);
});

test("a missing name still makes a sentence", () => {
  expect(
    sentence("schedule.updated", "schedule:51515151-5151-4151-8151-515151515151"),
  ).toBe("Changed the schedule 51515151");
  expect(sentence("ping_target.updated", "ping_targets")).toBe(
    "Changed a ping target",
  );
  expect(sentence("network_adapter_definition.created", "adapters")).toBe(
    "Created an adapter",
  );
});

test("an unknown action is shown by its own name with its servers", () => {
  expect(sentence("gateway.tls_renewed", "client:v-2")).toBe(
    "Gateway TLS renewed, core-02",
  );
});
