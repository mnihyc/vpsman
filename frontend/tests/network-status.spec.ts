import { expect, test } from "@playwright/test";
import {
  destinationText,
  incomingText,
  portForwardsAreSettling,
  portForwardStatus,
} from "../src/portForwardStatus";
import type { SettingsAnswer, TunnelAnswer } from "../src/settingsAnswer";
import { tunnelEnds } from "../src/tunnelEnds";
import { pingReason } from "../src/tunnelReasons";
import { costText, routingState } from "../src/tunnelRouting";
import {
  tunnelsAreSettling,
  tunnelStatus,
  type TunnelStatusContext,
} from "../src/tunnelStatus";
import type {
  NetworkOspfUpdatePlanRecord,
  PortForwardRuleRecord,
  TopologyGraph,
  TopologyGraphEdge,
  TunnelPlanEndpointRuntimeConfig,
  TunnelPlanRecord,
} from "../src/types";

/* What a tunnel is doing, in words. The server decides; these tests pin which
   fact wins when several are true, because that is what people act on. */

const NAMES: Record<string, string> = { a: "alpha", b: "bravo" };
const ready: TunnelStatusContext = {
  live: "ready",
  name: (id) => NAMES[id] ?? id,
  suspended: () => false,
};

function delivery(
  clientId: string,
  status = "applied",
  extra: Partial<TunnelPlanEndpointRuntimeConfig> = {},
): TunnelPlanEndpointRuntimeConfig {
  return {
    client_id: clientId,
    desired: "present",
    error: null,
    job_id: null,
    status,
    updated_at: "2026-06-01T00:00:00Z",
    ...extra,
  };
}

function plan(extra: Partial<TunnelPlanRecord> = {}): TunnelPlanRecord {
  return {
    connection_assessment: "automatic",
    enabled: true,
    id: "plan",
    left_client_id: "a",
    left_runtime_config: delivery("a"),
    ospf_status: "verified",
    plan: { ospf: {} },
    revision: 3,
    right_client_id: "b",
    right_runtime_config: delivery("b"),
    updated_at: "2026-06-01T00:00:00Z",
    ...extra,
  } as TunnelPlanRecord;
}

function edge(extra: Partial<TopologyGraphEdge> = {}): TopologyGraphEdge {
  return {
    desired_missing_count: 0,
    health: "healthy",
    left_client_id: "a",
    left_reachability_state: "reachable",
    left_runtime_state: "healthy",
    plan_id: "plan",
    right_client_id: "b",
    right_reachability_state: "reachable",
    right_runtime_state: "healthy",
    runtime_reasons: [],
    stale_present_count: 0,
    ...extra,
  } as TopologyGraphEdge;
}

const label = (
  record: TunnelPlanRecord,
  line?: TopologyGraphEdge,
  context: TunnelStatusContext = ready,
) => {
  const { group, label: text, tone } = tunnelStatus(record, line, context);
  return `${group}/${tone}: ${text}`;
};

test("a working tunnel stays quiet, also while a change is on its way", () => {
  expect(label(plan(), edge())).toBe("healthy/ok: Healthy");
  const updating = tunnelStatus(
    plan({ right_runtime_config: delivery("b", "queued") }),
    edge(),
    ready,
  );
  expect(updating).toMatchObject({
    busy: true,
    detail: "Updating bravo.",
    group: "healthy",
  });
});

test("undelivered settings name the server and offer to send again", () => {
  const down = edge({ health: "unknown" });
  expect(
    label(plan({ left_runtime_config: delivery("a", "queued") }), down),
  ).toBe("working/info: Applying");
  const failed = tunnelStatus(
    plan({
      right_runtime_config: delivery("b", "failed", {
        error: "agent_timeout",
      }),
    }),
    down,
    ready,
  );
  expect(failed).toMatchObject({
    detail: "bravo: Stopped at the time limit.",
    group: "problem",
    label: "Apply failed on bravo",
    resend: true,
    tone: "bad",
  });
  // The old settings still carry traffic, so this is not a broken tunnel.
  expect(
    label(plan({ right_runtime_config: delivery("b", "failed") }), edge()),
  ).toBe("problem/warn: Last change failed on bravo");
  for (const status of ["stale_pending", "not_applied", "not_dispatched"]) {
    expect(
      label(
        plan({
          left_runtime_config: delivery("a", status),
          right_runtime_config: delivery("b", status),
        }),
        down,
      ),
    ).toBe("problem/warn: Not on both servers yet");
  }
});

test("a new tunnel stays calm while its settings are handed over", () => {
  const down = edge({ health: "unknown" });
  const unsent = (status: string) =>
    plan({
      left_runtime_config: delivery("a", status, {
        job_id: "older",
        updated_at: "2026-05-31T00:00:00Z",
      }),
      revision: 1,
      right_runtime_config: delivery("b", status),
    });
  const at = (seconds: number) => ({
    ...ready,
    now: Date.parse("2026-06-01T00:00:00Z") + seconds * 1_000,
  });
  for (const status of ["stale_pending", "not_applied", "not_dispatched"]) {
    expect(tunnelStatus(unsent(status), down, at(10))).toMatchObject({
      busy: true,
      detail: "Waiting for both servers.",
      group: "working",
      label: "Being set up",
      resend: false,
    });
    expect(tunnelStatus(unsent(status), down, at(90))).toMatchObject({
      label: "Not on both servers yet",
      resend: true,
    });
  }
  // The server's last job was about something before this tunnel existed.
  const [left] = tunnelEnds(unsent("not_applied"), down, at(10));
  expect(left).toMatchObject({ changedAt: null, jobId: null, label: "Applying" });
});

test("waiting for a server that is away reads as such", () => {
  const queued = plan({
    left_runtime_config: delivery("a", "queued"),
    right_runtime_config: delivery("b", "queued"),
  });
  const away = (ids: string[]) =>
    tunnelStatus(queued, edge({ health: "unknown" }), {
      ...ready,
      offline: (id) => ids.includes(id),
    });
  expect(away([])).toMatchObject({
    detail: "Waiting for both servers.",
    // The control plane ignores a repeat while the first job still waits.
    resend: false,
  });
  expect(away(["b"]).lines).toEqual([
    "Waiting for both servers.",
    "bravo is not connected.",
  ]);
  expect(away(["a", "b"]).lines).toEqual([
    "Waiting for both servers to connect.",
  ]);
});

/** One server's answer to its settings, the same for every tunnel. */
function answers(answer: TunnelAnswer | null): SettingsAnswer {
  return { tunnel: () => answer };
}

test("the server's answer says whether this tunnel is the one that failed", () => {
  const refused = plan({
    right_runtime_config: delivery("b", "failed", {
      error: "runtime_config_sync: tunnel_plan_saved_enabled",
      job_id: "job",
    }),
  });
  const down = edge({ health: "unknown" });
  const asked: Array<string | null> = [];
  const read = (answer: SettingsAnswer | "loading" | null) =>
    tunnelStatus(refused, down, {
      ...ready,
      answer: (clientId, jobId) => {
        asked.push(clientId, jobId);
        return answer;
      },
    });
  // The code only repeats why the settings were sent, so it is never shown.
  expect(read(null)).toMatchObject({
    detail: "bravo refused the settings.",
    label: "Apply failed on bravo",
    resend: true,
  });
  expect(asked).toEqual(["b", "job"]);
  expect(read("loading")).toMatchObject({
    busy: true,
    group: "loading",
    label: "Checking",
    resend: false,
  });
  expect(
    read(
      answers({
        done: false,
        problem: {
          cause: (server) => `${server} does not have the program "ip".`,
          raw: "$ /sbin/ip link show dev gre1",
          todo: "Install the package iproute2, then send again.",
        },
      }),
    ),
  ).toMatchObject({
    detail:
      'bravo does not have the program "ip". Install the package iproute2, then send again.',
    label: "Apply failed on bravo",
  });
  // Another tunnel of the same server failed; this one is in place.
  expect(read(answers({ done: true, problem: null }))).toMatchObject({
    detail: null,
    group: "unconfirmed",
    resend: false,
  });
  expect(
    read(
      answers({
        done: true,
        problem: {
          cause: (server) => `Your command after the start failed on ${server}.`,
          raw: "$ /opt/notify",
          todo: null,
        },
      }),
    ),
  ).toMatchObject({
    detail: "Your command after the start failed on bravo.",
    label: "A command failed on bravo",
    tone: "warn",
  });
});

test("an off tunnel is only quiet once it is gone from both servers", () => {
  const off = (left: string, right: string) =>
    label(
      plan({
        enabled: false,
        left_runtime_config: delivery("a", left),
        right_runtime_config: delivery("b", right),
      }),
    );
  expect(off("removed", "removed")).toBe("off/off: Off");
  expect(off("not_dispatched", "not_dispatched")).toBe("off/off: Off");
  const [left] = tunnelEnds(
    plan({
      enabled: false,
      left_runtime_config: delivery("a", "removed", {
        job_id: "older",
        updated_at: "2026-05-31T00:00:00Z",
      }),
    }),
    undefined,
    ready,
  );
  // Created turned off: the server never had it, so nothing was removed.
  expect(left).toMatchObject({
    changedAt: null,
    jobId: null,
    label: "Not on the server",
  });
  expect(off("queued", "removed")).toBe("working/info: Turning off");
  expect(off("removed", "removal_required")).toBe("problem/warn: Still on bravo");
  expect(off("stale_pending", "removed")).toBe(
    "problem/warn: Removal not sent to alpha yet",
  );
  expect(off("failed", "queued")).toBe("problem/bad: Removal failed on alpha");
});

test("the most telling cause of a degraded line comes first", () => {
  const degraded = (extra: Partial<TopologyGraphEdge>) =>
    label(plan(), edge({ health: "degraded", ...extra }));
  expect(
    degraded({
      left_reachability_state: "probe_failed",
      right_reachability_state: "probe_failed",
      right_runtime_reason: "endpoint_offline",
      right_runtime_state: "degraded",
    }),
  ).toBe("problem/warn: bravo is offline");
  expect(
    degraded({
      left_runtime_reason: "interface_operstate:down",
      left_runtime_state: "degraded",
    }),
  ).toBe("problem/warn: Interface is down on alpha");
  expect(
    degraded({
      left_runtime_reason: "wg1_not_found",
      left_runtime_state: "degraded",
      right_runtime_reason: "wg1_not_found",
      right_runtime_state: "degraded",
    }),
  ).toBe("problem/warn: Interface is missing on both servers");
  expect(
    degraded({
      right_runtime_reason: "peer handshake is too old",
      right_runtime_state: "degraded",
    }),
  ).toBe("problem/warn: Script reports a problem on bravo");
  expect(degraded({ left_reachability_state: "probe_failed" })).toBe(
    "problem/warn: Ping fails from alpha",
  );
  expect(
    degraded({
      left_reachability_state: "probe_failed",
      right_reachability_state: "probe_failed",
    }),
  ).toBe("problem/warn: Ping fails both ways");
  // Without a ping program a server says nothing about the tunnel.
  const mute = edge({
    health: "degraded",
    left_reachability_reason:
      "latency_probe_failed:latency probe binary not found",
    left_reachability_state: "probe_failed",
  });
  expect(tunnelStatus(plan(), mute, ready)).toMatchObject({
    detail:
      'alpha does not have the program "ping". Install the package iputils-ping there.',
    label: "alpha cannot ping",
  });
  expect(degraded({ right_runtime_state: "stale" })).toBe(
    "problem/warn: No recent report from bravo",
  );
  expect(degraded({ desired_missing_count: 1 })).toBe(
    "problem/warn: Interfaces or routes are missing",
  );
});

test("a mark by hand settles a doubtful ping but never hides a real fault", () => {
  const pingFails = edge({
    health: "degraded",
    left_reachability_state: "probe_failed",
    right_reachability_state: "probe_failed",
  });
  const connected = tunnelStatus(
    plan({ connection_assessment: "connected" }),
    pingFails,
    ready,
  );
  expect(connected).toMatchObject({
    detail: "Ping fails both ways.",
    group: "healthy",
    label: "Marked connected by hand",
  });
  expect(
    label(
      plan({ connection_assessment: "connected" }),
      edge({
        health: "degraded",
        left_runtime_reason: "endpoint_offline",
        left_runtime_state: "degraded",
      }),
    ),
  ).toBe("problem/warn: alpha is offline");
  expect(label(plan({ connection_assessment: "disconnected" }), edge())).toBe(
    "problem/warn: Marked disconnected by hand",
  );
});

test("missing facts are said, never guessed", () => {
  expect(label(plan(), undefined, { ...ready, live: "loading" })).toBe(
    "loading/off: Checking",
  );
  expect(label(plan(), undefined, { ...ready, live: "failed" })).toBe(
    "unconfirmed/off: State unavailable",
  );
  // The server leaves tunnels of suspended servers out of the live state.
  expect(
    label(plan(), undefined, { ...ready, suspended: (id) => id === "b" }),
  ).toBe("off/off: Paused: bravo is suspended");
  const unknown = (extra: Partial<TopologyGraphEdge>) =>
    label(plan(), edge({ health: "unknown", ...extra }));
  expect(
    unknown({
      left_runtime_reason: "declared_endpoint_not_observed",
      left_runtime_state: "unknown",
    }),
  ).toBe("unconfirmed/off: Waiting for a report from alpha");
  expect(unknown({ right_reachability_state: "unknown" })).toBe(
    "unconfirmed/off: Only tested from alpha",
  );
  expect(
    unknown({
      left_reachability_state: "stale",
      right_reachability_state: "stale",
    }),
  ).toBe("unconfirmed/off: No recent ping");
});

test("each end tells its own story", () => {
  const [left, right] = tunnelEnds(
    plan({ right_runtime_config: delivery("b", "failed", { job_id: "job" }) }),
    edge({
      left_reachability_reason: "latency_probe_exit:Some(1):linux_ping_preset",
      left_reachability_state: "probe_failed",
    }),
    ready,
  );
  expect(left).toMatchObject({
    clientId: "a",
    label: "Up",
    peerId: "b",
    reach: { label: "Ping fails", reason: "No reply" },
  });
  expect(right).toMatchObject({
    jobId: "job",
    label: "Apply failed",
    resend: true,
  });
  expect(pingReason("ping_exit:Some(2)")).toBe("Ping could not run");
});

test("only a recent change is followed closely", () => {
  const now = Date.parse("2026-06-01T00:01:00Z");
  const queued = plan({ left_runtime_config: delivery("a", "queued") });
  const graph = (line: TopologyGraphEdge) =>
    ({ edges: [line] }) as TopologyGraph;
  expect(tunnelsAreSettling([queued], graph(edge()), now)).toBe(true);
  // An offline server can stay queued for days.
  expect(tunnelsAreSettling([queued], graph(edge()), now + 600_000)).toBe(false);
  expect(tunnelsAreSettling([plan()], graph(edge()), now)).toBe(false);
  expect(
    tunnelsAreSettling([plan()], graph(edge({ health: "unknown" })), now),
  ).toBe(true);
  // Just created: the server's last job is much older than the tunnel.
  const created = plan({
    left_runtime_config: delivery("a", "not_applied", {
      updated_at: "2026-05-01T00:00:00Z",
    }),
  });
  expect(
    tunnelsAreSettling([created], graph(edge({ health: "unknown" })), now),
  ).toBe(true);
});

/* Routing cost -------------------------------------------------------------- */

function update(
  status: string,
  extra: Partial<NetworkOspfUpdatePlanRecord> = {},
): NetworkOspfUpdatePlanRecord {
  return {
    control_mode: "reviewed",
    evidence: { healthy_probe_streak: 1, required_healthy_probe_streak: 2 },
    status,
    ...extra,
  } as NetworkOspfUpdatePlanRecord;
}

test("routing cost names one next step", () => {
  const next = (status: string) => {
    const result = routingState(plan(), update(status));
    return [result?.label, result?.action, Boolean(result?.caution)];
  };
  expect(next("review_required")).toEqual(["New cost to approve", "approve", false]);
  expect(next("review_degraded")).toEqual(["New cost to approve", "approve", true]);
  expect(next("review_planned_baseline")).toEqual([
    "New cost to approve",
    "approve",
    true,
  ]);
  expect(next("needs_adapter_status")).toEqual([
    "Check the current cost first",
    "check",
    false,
  ]);
  expect(next("adapter_unavailable")).toEqual(["No update command", "setup", false]);
  expect(next("automatic_waiting_evidence")).toEqual([
    "Waiting for good tests, 1 of 2",
    null,
    false,
  ]);
  expect(next("noop")).toEqual(["Cost is right", null, false]);
  expect(
    routingState(plan({ plan: { ospf: null } } as Partial<TunnelPlanRecord>), undefined),
  ).toBeNull();
});

test("reported costs show both ends when they differ or are unknown", () => {
  expect(costText(14, 14)).toBe("14");
  expect(costText(31, 47)).toBe("L31/R47");
  expect(costText(65_535, null)).toBe("L65535/R?");
  expect(costText(null, null)).toBe("L?/R?");
});

/* Port forwarding ----------------------------------------------------------- */

function rule(extra: Partial<PortForwardRuleRecord> = {}): PortForwardRuleRecord {
  return {
    enabled: true,
    mappings: [{ incoming: { end: 80, start: 80 }, target: { end: 8080, start: 8080 } }],
    mode: "dnat",
    protocol: "tcp",
    runtime_status: "applied",
    target_hostname: null,
    target_ip: "10.0.0.5",
    updated_at: "2026-06-01T00:00:00Z",
    ...extra,
  } as PortForwardRuleRecord;
}

test("a forwarding rule never claims that its target answers", () => {
  expect(portForwardStatus(rule())).toMatchObject({
    detail: "The rule is in place. The target itself is not tested.",
    group: "active",
    label: "Active",
  });
  expect(
    portForwardStatus(rule({ runtime_status: "pending" }), false),
  ).toMatchObject({
    detail: "The server is offline. The change is applied when it is back.",
    group: "waiting",
  });
  expect(
    portForwardStatus(rule({ enabled: false, runtime_status: "disabled" })),
  ).toMatchObject({ group: "off", label: "Off" });
  expect(
    portForwardStatus(
      rule({ enabled: false, runtime_error: "nft: busy", runtime_status: "failed" }),
    ),
  ).toMatchObject({ detail: "nft: busy", label: "Could not be turned off" });
  expect(
    portForwardStatus(
      rule({ deleted_at: "2026-06-01T00:00:00Z", runtime_status: "removal_pending" }),
    ),
  ).toMatchObject({ busy: true, group: "removing" });
});

test("only a recent forwarding change is followed closely", () => {
  const now = Date.parse("2026-06-01T00:01:00Z");
  const pending = rule({ runtime_status: "pending" });
  expect(portForwardsAreSettling([pending], now)).toBe(true);
  expect(portForwardsAreSettling([pending], now + 600_000)).toBe(false);
  expect(portForwardsAreSettling([rule()], now)).toBe(false);
});

test("a forwarding rule reads as from and to", () => {
  expect(incomingText(rule())).toBe("TCP 80");
  expect(destinationText(rule())).toBe("10.0.0.5:8080");
  expect(destinationText(rule({ target_ip: "2001:db8::5" }))).toBe(
    "[2001:db8::5]:8080",
  );
  expect(destinationText(rule({ mode: "redirect", target_ip: null }))).toBe(
    "This server, port 8080",
  );
  const twoPorts = [80, 443].map((port) => ({
    incoming: { end: port, start: port },
    target: { end: port + 8000, start: port + 8000 },
  }));
  expect(
    destinationText(
      rule({ mappings: twoPorts, mode: "redirect", target_ip: null }),
    ),
  ).toBe("This server, ports 8080, 8443");
  expect(
    destinationText(
      rule({
        pool: {
          incoming: [{ end: 80, start: 80 }],
          strategy: "round_robin",
          upstreams: [{}, {}, {}],
        } as PortForwardRuleRecord["pool"],
      }),
    ),
  ).toBe("3 addresses, round-robin");
});
