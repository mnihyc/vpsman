import { expect, test } from "@playwright/test";
import { movedServers, pathOfTunnel } from "../src/panels/network/movedServers";
import { deliveryReason, readSettingsAnswer } from "../src/settingsAnswer";
import type {
  AgentView,
  JobOutputRecord,
  TunnelPlanInput,
} from "../src/types";

/* What a server says when it gets its settings. One job carries all tunnels,
   so the answer has to name the right one, its reason and what to do. */

type Report = Record<string, unknown>;

function answer(body: Report) {
  const data = btoa(JSON.stringify({ type: "runtime_config_sync", ...body }));
  return readSettingsAnswer([
    {
      client_id: "a",
      created_at: "2026-06-01T00:00:00Z",
      data_base64: data,
      done: true,
      exit_code: 1,
      job_id: "job",
      seq: 0,
      stream: "status",
    } satisfies JobOutputRecord,
  ]);
}

const reconciled = (...tunnels: Report[]) =>
  answer({ reconcile: { status: "failed", tunnels }, removals: [] });

const failed = (extra: Report): Report => ({
  failed_commands: [],
  plan_id: "mine",
  status: "failed",
  ...extra,
});

const command = (label: string, argv: string[], extra: Report = {}): Report => ({
  argv,
  error: null,
  exit_code: 2,
  label,
  required: true,
  stderr: { text: "" },
  stdout: { text: "" },
  ...extra,
});

/** Cause, what to do, and the raw text of a tunnel that was refused. */
function refusal(report: Report) {
  const result = reconciled(failed(report))?.tunnel("mine", true);
  expect(result?.done).toBe(false);
  const problem = result?.problem;
  return [problem?.cause("alpha"), problem?.todo ?? null, problem?.raw];
}

test("a missing program is named with the package that has it", () => {
  // As reported by a real agent: looking at an interface that does not exist
  // yet always fails, so the step that had to work is the one that counts.
  const error = (label: string) =>
    `failed to run runtime tunnel command ${label}: No such file or directory (os error 2)`;
  expect(
    refusal({
      error: error("runtime_link_show"),
      failed_commands: [
        command("runtime_link_show", ["/sbin/ip", "link", "show", "dev", "gre1"], {
          error: error("runtime_link_show"),
          exit_code: null,
          required: false,
        }),
        command("runtime_tunnel_add", ["/sbin/ip", "tunnel", "add", "gre1"], {
          error: error("runtime_tunnel_add"),
          exit_code: null,
        }),
      ],
    }),
  ).toEqual([
    'alpha does not have the program "ip".',
    "Install the package iproute2, then send again.",
    `$ /sbin/ip tunnel add gre1\n${error("runtime_tunnel_add")}`,
  ]);
  // Before the first step only the text of the error arrives.
  expect(refusal({ error: error("runtime_openvpn_version") }).slice(0, 2)).toEqual([
    'alpha does not have the program "openvpn".',
    "Install the package openvpn, then send again.",
  ]);
  expect(
    refusal({
      failed_commands: [
        command("runtime_adapter_startup", ["/opt/tunnel", "start"], {
          error: error("runtime_adapter_startup"),
          exit_code: null,
        }),
      ],
    })[0],
  ).toBe(
    "alpha cannot start /opt/tunnel: the file, or the program named in its first line, does not exist.",
  );
});

test("what a tool prints becomes a reason, with the raw text beside it", () => {
  const printed = (label: string, argv: string[], stderr: string) =>
    refusal({
      failed_commands: [command(label, argv, { stderr: { text: `${stderr}\n` } })],
    });
  const add = ["/sbin/ip", "link", "add", "wg1", "type", "wireguard"];
  expect(
    printed("runtime_wireguard_link_add", add, "Error: Unknown device type."),
  ).toEqual([
    "The kernel of alpha does not know this type of tunnel.",
    "Load the kernel module there, or choose another type.",
    "$ /sbin/ip link add wg1 type wireguard\nError: Unknown device type.\nExit code 2",
  ]);
  expect(
    printed("runtime_tunnel_add", add, "RTNETLINK answers: Operation not permitted")[0],
  ).toBe("alpha may not change its own network.");
  expect(
    printed("runtime_tunnel_add", add, "RTNETLINK answers: File exists")[0],
  ).toBe(
    "alpha already has an interface with this name or a tunnel between the same addresses.",
  );
  // The same words mean something else for another step.
  expect(
    printed(
      "runtime_route_replace",
      ["/sbin/ip", "route", "replace", "10.0.0.0/24"],
      "RTNETLINK answers: File exists",
    )[0],
  ).toBe('"ip route replace" failed on alpha: RTNETLINK answers: File exists.');
  expect(
    printed("runtime_hook_pre_start", ["/opt/before"], "cannot reach the API")[0],
  ).toBe("Your command before the start failed on alpha: cannot reach the API.");
  expect(
    refusal({
      failed_commands: [
        command("runtime_adapter_startup", ["/opt/tunnel"], { timed_out: true }),
      ],
    })[0],
  ).toBe("Your script took too long on alpha.");
  expect(
    refusal({
      error:
        "existing runtime tunnel gre1 does not match saved plan: mode expected gre, got ipip",
    }),
  ).toEqual([
    "alpha already has this interface, but with other settings.",
    "Remove it there, or choose another interface name.",
    "existing runtime tunnel gre1 does not match saved plan: mode expected gre, got ipip",
  ]);
});

test("a failed job does not blame the tunnels that are in place", () => {
  const result = reconciled(
    failed({ plan_id: "other" }),
    { failed_commands: [], plan_id: "mine", status: "converged" },
  );
  expect(result?.tunnel("mine", true)).toEqual({ done: true, problem: null });
  expect(result?.tunnel("other", true)?.done).toBe(false);
  expect(result?.tunnel("unknown", true)).toBeNull();
  // It was not among the ones to remove, so the server did not have it.
  expect(result?.tunnel("off", false)).toEqual({ done: true, problem: null });
  // Port forwarding failed and no tunnel had to change.
  expect(
    answer({ reconcile: { status: "unchanged", total: 3 } })?.tunnel("mine", true),
  ).toEqual({ done: true, problem: null });
});

test("a tunnel can run although a command that belongs to it failed", () => {
  const result = reconciled({
    failed_commands: [
      command("runtime_link_show", ["/sbin/ip", "link", "show"], {
        exit_code: 1,
        required: false,
      }),
      command("runtime_hook_post_start", ["/opt/notify"], { exit_code: 7 }),
    ],
    plan_id: "mine",
    status: "converged",
  })?.tunnel("mine", true);
  expect(result?.done).toBe(true);
  expect(result?.problem?.cause("alpha")).toBe(
    "Your command after the start failed on alpha with exit code 7.",
  );
});

test("a removal that did not work says so", () => {
  const result = answer({
    reconcile: { status: "completed", tunnels: [] },
    removals: [
      { failed_commands: [], plan_id: "mine", status: "remove_unavailable" },
      { failed_commands: [], plan_id: "gone", status: "removed" },
    ],
  });
  expect(result?.tunnel("gone", false)).toEqual({ done: true, problem: null });
  expect(result?.tunnel("mine", false)?.problem?.cause("alpha")).toBe(
    "The script on alpha has no command to stop this tunnel or clean up.",
  );
});

test("other output is no answer", () => {
  expect(readSettingsAnswer([])).toBeNull();
  expect(answer({ type: "command_timeout" })).toBeNull();
});

test("the one line the control plane keeps is only shown when it says why", () => {
  expect(deliveryReason("runtime_config_sync: tunnel_plan_saved_enabled")).toBeNull();
  expect(deliveryReason("failed")).toBeNull();
  expect(deliveryReason(null)).toBeNull();
  expect(deliveryReason("agent_timeout")).toBe("Stopped at the time limit");
});

/* A server that got a new address ------------------------------------------ */

function moved(
  input: Partial<TunnelPlanInput>,
  addresses: { a?: string; b?: string },
) {
  return movedServers(
    pathOfTunnel({
      kind: "gre",
      left_client_id: "a",
      left_remote_underlay: "203.0.113.2",
      right_client_id: "b",
      right_remote_underlay: "203.0.113.1",
      ...input,
    } as TunnelPlanInput),
    [
      { id: "a", last_ip: addresses.a ?? "203.0.113.1" },
      { id: "b", last_ip: addresses.b ?? "203.0.113.2" },
    ] as AgentView[],
  ).map(({ clientId, from, to }) => `${clientId}: ${from} to ${to}`);
}

test("a server that connects from another address is noticed", () => {
  expect(moved({}, {})).toEqual([]);
  expect(moved({}, { a: "203.0.113.9" })).toEqual([
    "a: 203.0.113.1 to 203.0.113.9",
  ]);
  // It connects over the other family, which says nothing about this address.
  expect(moved({}, { a: "2001:db8::9" })).toEqual([]);
  expect(
    moved(
      { left_remote_underlay: "2001:db8::2", right_remote_underlay: "2001:db8:0::1" },
      { a: "2001:db8::1", b: "2001:DB8::3" },
    ),
  ).toEqual(["b: 2001:db8::2 to 2001:DB8::3"]);
});

test("addresses that differ on purpose are left alone", () => {
  // The servers meet in a private network and reach vpsman over the internet.
  expect(
    moved(
      { left_remote_underlay: "10.0.0.2", right_remote_underlay: "10.0.0.1" },
      {},
    ),
  ).toEqual([]);
  // The fixed end learns where the roaming one is; only its own address counts.
  expect(
    moved(
      {
        kind: "wireguard",
        runtime_control: {
          manager: "agent_builtin",
          wireguard: { endpoint_mode: "left" },
        } as TunnelPlanInput["runtime_control"],
      },
      { a: "203.0.113.8", b: "203.0.113.9" },
    ),
  ).toEqual(["a: 203.0.113.1 to 203.0.113.8"]);
  expect(
    moved(
      {
        runtime_control: {
          manager: "external_observed",
        } as TunnelPlanInput["runtime_control"],
      },
      { a: "203.0.113.9" },
    ),
  ).toEqual([]);
});
