import { expect, test } from "@playwright/test";
import { structuredResult } from "../src/jobData";
import { targetReason } from "../src/jobLabels";
import { readAppliedSettings } from "../src/panels/jobs/applyResult";

const missing = "No such file or directory (os error 2)";
const command = (label: string, required: boolean) => ({
  argv: ["/sbin/ip", "link", "show", "dev", "gre1"],
  error: `failed to run runtime tunnel command ${label}: ${missing}`,
  exit_code: null,
  required,
  stderr: { bytes: 0, text: "" },
  success: false,
  timed_out: false,
});
const tunnel = (values: object) => ({
  error: null,
  failed_commands: [],
  hook_results: [],
  interface: "gre1",
  plan: "tokyo-frankfurt",
  plan_id: "664afffe-4e19-4682-a463-78cfb472aa29",
  reason: null,
  status: "converged",
  ...values,
});
const applied = (values: object) =>
  JSON.stringify({
    desired_version: 39,
    hook_failures: 0,
    port_forwarding: { status: "unchanged" },
    reason: "tunnel_plan_saved_enabled",
    reconcile: { converged: 0, failed: 0, status: "completed", tunnels: [] },
    removals: [],
    status: "applied",
    type: "runtime_config_sync",
    ...values,
  });

test("applying settings says what failed and why, in words", () => {
  const failed = readAppliedSettings(
    applied({
      reconcile: {
        tunnels: [
          tunnel({ plan: "one" }),
          tunnel({ plan: "two" }),
          tunnel({
            failed_commands: [
              command("runtime_link_show", false),
              command("runtime_tunnel_add", true),
            ],
            status: "failed",
          }),
        ],
      },
      status: "failed",
    }),
  );
  expect(failed).toEqual({
    cause: "New tunnel turned on",
    lines: [
      {
        detail: "Could not run ip. The program is missing on this server.",
        subject: "Tunnel tokyo-frankfurt (gre1)",
        tone: "bad",
      },
      { detail: "In place", subject: "2 tunnels", tone: "ok" },
    ],
  });
});

test("what a program wrote is the reason, whatever its exit code", () => {
  const [line] =
    readAppliedSettings(
      applied({
        reconcile: {
          tunnels: [
            tunnel({
              failed_commands: [
                {
                  ...command("runtime_tunnel_add", true),
                  error: null,
                  exit_code: 2,
                  stderr: { text: "RTNETLINK answers: File exists\nmore" },
                },
              ],
              status: "failed",
            }),
          ],
        },
      }),
    )?.lines ?? [];
  expect(line.detail).toBe("ip: RTNETLINK answers: File exists");
});

test("port forwarding, removals and a server without root are told apart", () => {
  const read = readAppliedSettings(
    applied({
      port_forwarding: { error_code: "nft_missing", status: "failed" },
      reason: "moved to the new provider",
      reconcile: {
        tunnels: [
          tunnel({ reason: "agent_unprivileged", status: "degraded_unprivileged" }),
        ],
      },
      removals: [tunnel({ plan: "old", status: "removed" })],
    }),
  );
  // What a person wrote as the reason stays as it is.
  expect(read?.cause).toBe("moved to the new provider");
  expect(read?.lines.map(({ detail, subject, tone }) => [tone, subject, detail])).toEqual([
    ["bad", "Port forwarding", "nftables is not installed on this server"],
    [
      "warn",
      "Tunnel tokyo-frankfurt (gre1)",
      "The agent there does not run as root, so it cannot change the network",
    ],
    ["ok", "Tunnel old (gre1)", "Removed"],
  ]);
  expect(readAppliedSettings(applied({}))?.lines).toEqual([]);
  expect(readAppliedSettings('{"type":"backup"}')).toBeNull();
  expect(readAppliedSettings("plain text")).toBeNull();
});

test("a code the server wrote is never a headline", () => {
  const failed = { exit_code: 1, status: "failed" };
  expect(
    targetReason({
      ...failed,
      message: "runtime_config_sync: tunnel_plan_saved_enabled",
    }),
  ).toBeNull();
  expect(targetReason({ ...failed, message: "something_unheard_of" })).toBe(
    "Something unheard of",
  );
  expect(targetReason({ ...failed, message: "some_job: disk_is_full" })).toBe(
    "Disk is full",
  );
});

test("problems come first, zeros and ids wait behind the rest", () => {
  const result = structuredResult(
    JSON.stringify({
      failed: 1,
      job_id: "c0e10af8",
      skipped: 0,
      tunnels: [
        {
          compensation: { commands: [] },
          error: "No route",
          hook_failures: 0,
          interface: "gre1",
          manager: "agent_builtin",
          plan_id: "664afffe",
          side: "left",
        },
      ],
      type: "example",
    }),
  );
  expect(result?.shortened).toBe(true);
  const [facts, table] = result?.main ?? [];
  expect(facts).toMatchObject({ facts: [{ label: "Failed" }] });
  // However wide the table is, the reason stands beside the name.
  expect(table).toMatchObject({
    columns: ["Interface", "Error", "Manager", "Side"],
  });
  expect(result?.all[1]).toMatchObject({
    columns: [
      "Compensation", "Error", "Hook failures", "Interface", "Manager", "Plan ID", "Side",
    ],
  });

  const columnsOf = (row: Record<string, unknown>) =>
    structuredResult(JSON.stringify([row]))?.main[0];
  // A state in words says something, the letter of a process does not.
  expect(
    columnsOf({ interface: "gre1", manager: "agent", status: "failed" }),
  ).toMatchObject({ columns: ["Interface", "Status", "Manager"] });
  expect(columnsOf({ command: "init", pid: 1, state: "S" })).toMatchObject({
    columns: ["Command", "PID", "State"],
  });
});
