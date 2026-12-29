import { expect, test } from "@playwright/test";
import {
  agentOrder,
  blockedReason,
  deletionResult,
  planAction,
  signDeletions,
  suspensionReasonError,
  suspensionRequests,
  suspensionResult,
} from "../src/servers/serverActions";
import type {
  AgentSuspensionBatchOutcome,
  AgentView,
  DeleteAgentBatchOutcome,
} from "../src/types";

function server(id: string, status: string): AgentView {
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
    last_seen_at: "2026-06-01T12:00:00Z",
    status,
    tags: ["role:edge"],
  };
}

const every = [
  "online",
  "offline",
  "disconnected",
  "stale",
  "never",
  "suspended",
  "revoked",
].map((status) => server(status, status));

function ids(servers: AgentView[]): string[] {
  return servers.map(({ id }) => id);
}

test.describe("who takes part in an action", () => {
  test("only servers the API accepts are suspended", () => {
    const plan = planAction("suspend", every);
    expect(ids(plan.targets)).toEqual([
      "disconnected",
      "never",
      "offline",
      "stale",
    ]);
    expect(
      plan.leftOut.map(({ reason, servers }) => [reason, ids(servers)]),
    ).toEqual([
      ["online", ["online"]],
      ["access revoked", ["revoked"]],
      ["already suspended", ["suspended"]],
    ]);
  });

  test("lifting applies to suspended servers only", () => {
    expect(ids(planAction("lift", every).targets)).toEqual(["suspended"]);
  });

  test("agents that cannot be reached are not ordered to stop", () => {
    for (const action of ["restart", "stop"] as const) {
      expect(ids(planAction(action, every).targets)).toEqual([
        "online",
        "stale",
      ]);
    }
  });

  test("every server can be deleted", () => {
    const plan = planAction("delete", every);
    expect(plan.targets).toHaveLength(every.length);
    expect(plan.leftOut).toEqual([]);
  });

  test("the review keeps a sorted copy, whatever happens to the list", () => {
    const live = [server("v-2", "offline"), server("v-1", "offline")];
    const plan = planAction("suspend", live);
    live[0].tags.push("late");
    live[0].status = "online";
    expect(ids(plan.targets)).toEqual(["v-1", "v-2"]);
    expect(plan.targets[1].tags).toEqual(["role:edge"]);
    expect(plan.targets[1].status).toBe("offline");
  });

  test("a menu entry says why it has nothing to act on", () => {
    expect(blockedReason("suspend", [server("a", "online")])).toBe(
      "Only a server that is offline can be suspended",
    );
    expect(blockedReason("restart", [server("a", "never")])).toBe(
      "Never connected",
    );
    expect(blockedReason("lift", every)).toBeNull();
    expect(
      blockedReason("stop", [
        server("a", "offline"),
        server("b", "offline"),
        server("c", "suspended"),
      ]),
    ).toBe("None of them can: 2 offline, 1 suspended");
  });
});

test.describe("requests", () => {
  test("stop and restart are one confirmed job over the frozen servers", () => {
    const { targets } = planAction("stop", [
      server("v-2", "online"),
      server("v-1", "online"),
    ]);
    const job = agentOrder("stop", targets);
    expect(job).toEqual({
      argv: [],
      command: "agent_stop",
      confirmed: true,
      destructive: true,
      force_unprivileged: false,
      job_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      max_timeout_secs: 120,
      operation: { type: "agent_stop" },
      privileged: true,
      selector_expression: "id:v-1 || id:v-2",
      target_client_ids: ["v-1", "v-2"],
    });
    expect(agentOrder("restart", targets)).toMatchObject({
      command: "agent_restart",
      operation: { type: "agent_restart" },
    });
    expect(agentOrder("stop", targets).job_id).not.toBe(job.job_id);
  });

  test("a job for very many servers stays within the selector limit", () => {
    const many = Array.from({ length: 300 }, (_, index) =>
      server(`pay-prod-edge-${String(index).padStart(3, "0")}`, "online"),
    );
    const job = agentOrder("restart", planAction("restart", many).targets);
    expect(job.target_client_ids).toHaveLength(300);
    expect(
      new TextEncoder().encode(job.selector_expression).length,
    ).toBeLessThanOrEqual(2048);
  });

  test("each deletion is signed for exactly its own server", async () => {
    const material = { superKeyHex: "11".repeat(32) };
    const deletions = await signDeletions(
      [server("v-1", "offline"), server("v-2", "online")],
      material,
    );
    expect(deletions.map(({ client_id }) => client_id)).toEqual(["v-1", "v-2"]);
    for (const { request } of deletions) {
      expect(request).toMatchObject({
        confirmed: true,
        reason: "Deleted from fleet inventory selection action",
      });
    }
    const [first, second] = deletions.map(
      ({ request }) => request.privilege_assertion,
    );
    expect(first).toBeTruthy();
    expect(first).not.toEqual(second);
  });

  test("a suspension carries its reason, lifting one never does", () => {
    const targets = [server("v-1", "offline")];
    expect(suspensionRequests("suspend", targets, "  Cold storage ")).toEqual([
      { action: "suspend", client_id: "v-1", reason: "Cold storage" },
    ]);
    expect(suspensionRequests("suspend", targets, "  ")).toEqual([
      { action: "suspend", client_id: "v-1", reason: null },
    ]);
    expect(suspensionRequests("lift", targets, "left over")).toEqual([
      { action: "unsuspend", client_id: "v-1", reason: null },
    ]);
  });

  test("a reason the API would refuse is caught before", () => {
    expect(suspensionReasonError("x".repeat(240))).toBeNull();
    expect(suspensionReasonError("x".repeat(241))).toBe(
      "Use up to 240 characters",
    );
    // The API counts characters, not UTF-16 units.
    expect(suspensionReasonError("🙂".repeat(240))).toBeNull();
    expect(suspensionReasonError("two\nlines")).toBe(
      "Use plain text on one line",
    );
  });
});

test.describe("answers", () => {
  function suspension(
    client_id: string,
    part: Partial<AgentSuspensionBatchOutcome> = {},
  ): AgentSuspensionBatchOutcome {
    return {
      action: "suspend",
      client_id,
      error: null,
      errorCode: null,
      response: {
        agent: server(client_id, "suspended"),
        resolved_alert_count: 1,
        skipped_unstarted_job_ids: ["job-1", "job-2"],
        suspended_at: null,
        suspended_by: null,
        suspended_from_status: "offline",
        suspended_reason: null,
      },
      ...part,
    };
  }

  test("a suspension adds up what it closed and names who was refused", () => {
    expect(
      suspensionResult([
        suspension("v-1"),
        suspension("v-2"),
        suspension("v-3", {
          error: "An online VPS cannot be suspended.",
          errorCode: "agent_suspend_online",
          response: null,
        }),
        suspension("v-4", {
          error: "Something new",
          errorCode: "agent_suspend_brand_new",
          response: null,
        }),
      ]),
    ).toEqual({
      done: ["v-1", "v-2"],
      failed: [
        { clientId: "v-3", detail: null, text: "It came online meanwhile" },
        {
          clientId: "v-4",
          detail: "Something new",
          text: "The control plane did not change it",
        },
      ],
      followUps: [],
      notes: ["4 waiting jobs skipped", "2 alerts closed"],
    });
  });

  function deletion(
    client_id: string,
    part: Partial<NonNullable<DeleteAgentBatchOutcome["response"]>> = {},
  ): DeleteAgentBatchOutcome {
    return {
      client_id,
      error: null,
      errorCode: null,
      response: {
        client_id,
        deleted: true,
        deleted_at: "2026-06-01T12:00:00Z",
        post_commit: [],
        runtime_sync: [],
        ...part,
      },
    };
  }

  test("a deletion separates failures from steps left over", () => {
    const result = deletionResult([
      deletion("v-1", {
        post_commit: [
          {
            error: null,
            operation: "job_terminal_reconciliation",
            status: "completed",
          },
          {
            error: "timed out",
            operation: "gateway_session_disconnect",
            status: "failed",
          },
        ],
        runtime_sync: [
          { client_id: "v-7", error: null, job_id: null, status: "queued" },
          {
            client_id: "v-8",
            error: "database busy",
            job_id: null,
            status: "queue_failed",
          },
          {
            client_id: "v-2",
            error: "VPS is no longer available",
            job_id: null,
            status: "not_queued",
          },
        ],
      }),
      deletion("v-2"),
      {
        client_id: "v-3",
        error:
          "Remove or confirm removal of active port forwarding before deleting this VPS.",
        errorCode: "agent_port_forwarding_cleanup_required",
        response: null,
      },
    ]);
    expect(result.done).toEqual(["v-1", "v-2"]);
    expect(result.failed).toEqual([
      {
        clientId: "v-3",
        detail: null,
        text: "It still has port forwarding rules. Remove them first",
      },
    ]);
    expect(result.notes).toEqual([
      "Tunnels are being removed on 1 other server",
    ]);
    // A peer that was deleted as well has nothing left to clean up.
    expect(
      result.followUps.map(({ clientId, detail }) => [clientId, detail]),
    ).toEqual([
      ["v-8", "database busy"],
      ["v-1", "timed out"],
    ]);
  });
});
