import { expect, test } from "@playwright/test";
import { ApiResponseError } from "../src/api";
import {
  followColor,
  hexToHsv,
  hsvToHex,
  wheelPoint,
} from "../src/monitoring/hsv";
import {
  arrangementToSave,
  canonicalColor,
  refreshArrangement,
  savedArrangement,
} from "../src/monitoring/pingArrangement";
import {
  isApplying,
  NEW_PING_DRAFT,
  pingAddress,
  pingNow,
  pingProblems,
  pingRefusal,
  pingReview,
  pingTargetState,
  savedPingTarget,
  syncOutcome,
  withPingTarget,
  type PingDraft,
} from "../src/monitoring/pingTargets";
import {
  coversShares,
  createShareRequest,
  editShareRequest,
  extendedUntil,
  isSharePeriod,
  keepShareChecks,
  mergeShares,
  newShareDraft,
  shareLink,
  shareProblems,
  shareStatus,
  shownVisibility,
  supersedes,
  visibilityLabels,
  visibilityText,
  withRevisions,
} from "../src/monitoring/shares";
import {
  DEFAULT_PING_COLORS,
  defaultPingTargetColor,
} from "../src/pingTargetDisplay";
import type {
  AgentView,
  MonitoringCardView,
  MonitoringShareRevisionView,
  MonitoringShareView,
  PingTargetView,
} from "../src/types";

const NOW = Date.parse("2026-06-10T12:00:00Z");
const DAY_MS = 86_400_000;

function target(patch: Partial<PingTargetView> = {}): PingTargetView {
  return {
    assigned_count: 2,
    created_at: "2026-06-01T00:00:00Z",
    enabled: true,
    generation: 3,
    host: "1.1.1.1",
    id: "target-a",
    name: "Resolver",
    port: null,
    primary_count: 1,
    probe_kind: "icmp",
    runtime_sync: { reason: "", state: "applied" },
    selector_expression: "tag:edge",
    target_client_ids: ["a", "b"],
    target_update_available: true,
    target_update_evidence_available: true,
    updated_at: "2026-06-01T00:00:00Z",
    ...patch,
  };
}

function server(id: string): AgentView {
  return {
    capabilities: {
      can_apply_process_limits: true,
      can_attempt_privileged_ops: true,
      can_manage_runtime_tunnels: true,
      max_job_timeout_secs: 3_600,
      privilege_mode: "root",
    },
    display_name: id,
    id,
    status: "online",
    tags: [],
  };
}

const DRAFT: PingDraft = {
  ...NEW_PING_DRAFT,
  host: " 1.1.1.1 ",
  name: " Resolver ",
};

test.describe("a ping target", () => {
  test("is sent trimmed, with sorted servers, and a port only for TCP", () => {
    expect(
      pingReview({ ...DRAFT, port: "443" }, null, [
        server("b"),
        server("a"),
        server("b"),
      ]).request,
    ).toEqual({
      name: "Resolver",
      host: "1.1.1.1",
      probe_kind: "icmp",
      port: null,
      enabled: true,
      selector_expression: "*",
      target_client_ids: ["a", "b"],
      confirmed: true,
    });
    expect(
      pingReview({ ...DRAFT, kind: "tcp", port: "443" }, null, []).request,
    ).toMatchObject({ port: 443, probe_kind: "tcp" });
  });

  test("starts a new history only when it checks something else", () => {
    const same = { ...DRAFT, name: "Other name", servers: "*" };
    expect(pingReview(same, target(), []).startsNewHistory).toBe(false);
    for (const patch of [
      { host: "9.9.9.9" },
      { kind: "tcp" as const, port: "53" },
      { enabled: false },
    ]) {
      expect(
        pingReview({ ...DRAFT, ...patch }, target(), []).startsNewHistory,
      ).toBe(true);
    }
  });

  test("keeps what was known about its servers unless the save looked at them", () => {
    const answered = target({
      target_update_available: false,
      target_update_evidence_available: false,
    });
    expect(
      savedPingTarget(answered, { original: target(), serversResolved: false }),
    ).toMatchObject({
      target_update_available: true,
      target_update_evidence_available: true,
    });
    expect(
      savedPingTarget(answered, { original: target(), serversResolved: true }),
    ).toMatchObject({
      target_update_available: false,
      target_update_evidence_available: true,
    });
  });

  test("replaces its row in the order everyone sees", () => {
    const first = target({ display_order: 0, id: "one", name: "Z" });
    const second = target({ display_order: 1, id: "two", name: "A" });
    const unplaced = target({ id: "three", name: "B" });
    expect(
      withPingTarget([second, first], unplaced).map((row) => row.id),
    ).toEqual(["one", "two", "three"]);
    expect(
      withPingTarget([first, second], { ...second, name: "New" }).map(
        (row) => row.name,
      ),
    ).toEqual(["Z", "New"]);
  });

  test("says what is wrong with what was typed", () => {
    const host = (value: string) =>
      pingProblems({ ...DRAFT, host: value }).host;
    for (const fine of [
      "1.1.1.1",
      "host.example.net",
      "2001:db8::1",
      "[2001:db8::1]",
      "::1",
      "x-1",
    ]) {
      expect(host(fine), fine).toBeUndefined();
    }
    expect(host("")).toMatch(/Enter a host name/);
    expect(host("https://example.net")).toMatch(/without https/);
    expect(host("example.net/status")).toMatch(/without https/);
    expect(host("example.net:443")).toMatch(/Choose TCP/);
    expect(host("-bad.example.net")).toMatch(/not a host name/);
    expect(host(`${"a".repeat(64)}.net`)).toMatch(/not a host name/);
    expect(pingProblems({ ...DRAFT, name: "é".repeat(65) }).name).toMatch(
      /at most 128/,
    );
    expect(pingProblems({ ...DRAFT, servers: " " }).servers).toMatch(/Choose/);
    expect(pingProblems({ ...DRAFT, servers: "tag:a &&" }).servers).toMatch(
      /mistake/,
    );
    for (const port of ["", "0", "65536", "80.5", "http"]) {
      expect(pingProblems({ ...DRAFT, kind: "tcp", port }).port).toBeTruthy();
      expect(pingProblems({ ...DRAFT, kind: "icmp", port }).port).toBe(
        undefined,
      );
    }
  });

  test("shows a failure before anything else, and a pause quietly", () => {
    const outcome = syncOutcome([
      { client_id: "a", error: null, job_id: "1", status: "queued" },
      {
        client_id: "b",
        error: " Offline ",
        job_id: null,
        status: "queue_failed",
      },
    ]);
    expect(outcome).toEqual({
      failed: [{ clientId: "b", reason: "Offline" }],
      sent: 1,
    });
    expect(pingTargetState(target(), outcome)).toMatchObject({
      label: "Failed on 1",
      tone: "bad",
    });
    const state = (name: string, enabled = true) =>
      pingTargetState(
        target({ enabled, runtime_sync: { reason: "", state: name } }),
      );
    expect(state("applied")).toMatchObject({ label: "Active", tone: "ok" });
    expect(state("queued")).toMatchObject({ label: "Applying" });
    expect(state("failed")).toMatchObject({ tone: "bad" });
    expect(state("stale")).toMatchObject({ tone: "warn" });
    expect(state("not_applicable").label).toBe("No servers");
    expect(state("something new").label).toBe("Not confirmed yet");
    expect(state("stale", false)).toMatchObject({
      label: "Paused",
      tone: "off",
    });
    expect(isApplying(target(), { failed: [], sent: 2 })).toBe(true);
    expect(isApplying(target(), { failed: [], sent: 0 })).toBe(false);
  });

  test("shows an address with its port as it is typed elsewhere", () => {
    expect(pingAddress(target())).toBe("1.1.1.1");
    expect(pingAddress(target({ port: 53 }))).toBe("1.1.1.1:53");
    expect(pingAddress(target({ host: "2001:db8::1", port: 53 }))).toBe(
      "[2001:db8::1]:53",
    );
  });

  test("counts only fresh results of the cards that show it", () => {
    const card = (
      id: string,
      ping: Partial<NonNullable<MonitoringCardView["primary_ping"]>>,
      status = "online",
    ) =>
      ({
        client: { ...server(id), status },
        primary_ping: {
          checked_at: new Date(NOW - 30_000).toISOString(),
          enabled: true,
          generation: 1,
          latency_avg_ms: 10,
          loss_ratio: 0,
          reason: null,
          state: "ok",
          status: "ok",
          target_id: "target-a",
          target_name: "Resolver",
          ...ping,
        },
      }) as MonitoringCardView;
    const cards = [
      card("a", { latency_avg_ms: 10 }),
      card("b", { latency_avg_ms: 30 }),
      card("c", { latency_avg_ms: 90, loss_ratio: 0.75 }),
      card("d", { latency_avg_ms: null, state: "down" }),
      card("e", { target_id: "target-b" }),
      card("f", { checked_at: new Date(NOW - 600_000).toISOString() }),
      card("g", {}, "offline"),
    ];
    expect(pingNow(cards, "target-a", NOW)).toEqual({
      answered: 3,
      latencyMs: 30,
      lossRatio: 0.25,
      silent: 1,
    });
    expect(pingNow(cards, "target-z", NOW)).toBeNull();
  });

  test("names the server that cannot take another target", () => {
    const refusal = pingRefusal(
      new ApiResponseError(
        409,
        "ping_target_conflict",
        "ping_targets_per_client_too_many:agent-7",
      ),
      (id) => `<${id}>`,
    );
    expect(refusal).toMatchObject({ field: "servers" });
    expect(refusal.message).toContain("<agent-7> already checks 16");
    expect(
      pingRefusal(new ApiResponseError(409, "ping_target_update_stale"), String)
        .message,
    ).toMatch(/Someone changed/);
  });
});

test.describe("order and colors of ping targets", () => {
  const one = target({ display_color: "#1a73e8", display_order: 0, id: "one" });
  const two = target({ display_color: "#188038", display_order: 1, id: "two" });
  const three = target({ display_color: "#f29900", id: "three" });

  test("follow the list while nothing was changed", () => {
    const base = savedArrangement([two, one]);
    expect(base).toEqual([
      { color: "#1A73E8", target_id: "one" },
      { color: "#188038", target_id: "two" },
    ]);
    const next = refreshArrangement({ base, draft: base }, [one, two, three]);
    expect(next.draft).toEqual(next.base);
    expect(next.draft).toHaveLength(3);
  });

  test("survive a new list: deleted targets drop out, new ones go last", () => {
    const base = savedArrangement([one, two]);
    const draft = [
      { color: "#CC00FF", target_id: "two" },
      { color: "#1A73E8", target_id: "one" },
    ];
    expect(refreshArrangement({ base, draft }, [two, three]).draft).toEqual([
      { color: "#CC00FF", target_id: "two" },
      { color: "#F29900", target_id: "three" },
    ]);
  });

  test("are only saved when every color is one", () => {
    expect(canonicalColor(" #c0f ")).toBe("#CC00FF");
    expect(canonicalColor("#12345")).toBeNull();
    expect(canonicalColor("red")).toBeNull();
    expect(arrangementToSave([{ color: "#abc", target_id: "one" }])).toEqual([
      { color: "#AABBCC", target_id: "one" },
    ]);
    expect(arrangementToSave([{ color: "#ab", target_id: "one" }])).toBeNull();
  });

  test("start from the color the control plane gives an id", () => {
    expect(DEFAULT_PING_COLORS).toEqual([
      "#1a73e8",
      "#188038",
      "#f29900",
      "#9334e6",
      "#d93025",
      "#129eaf",
      "#5f6368",
      "#8a4d00",
    ]);
    // Written down with the ids, because the API computes the same.
    expect(defaultPingTargetColor("")).toBe("#1a73e8");
    expect(defaultPingTargetColor("a")).toBe(DEFAULT_PING_COLORS[97 % 8]);
  });

  test("keep hue and saturation through gray and black", () => {
    for (const color of ["#1A73E8", "#CC00FF", "#000000", "#FFFFFF"]) {
      expect(hsvToHex(hexToHsv(color))).toBe(color);
    }
    const violet = hexToHsv("#9334E6");
    const black = followColor(violet, "#000000");
    expect(black).toMatchObject({ s: violet.s, v: 0 });
    expect(followColor(violet, "#808080").h).toBe(violet.h);
    expect(wheelPoint(violet, 0, 0)).toMatchObject({ h: violet.h, s: 0 });
    expect(wheelPoint(violet, 0, 2)).toMatchObject({ h: 90, s: 1 });
  });
});

function share(patch: Partial<MonitoringShareView> = {}): MonitoringShareView {
  return {
    created_at: new Date(NOW - DAY_MS).toISOString(),
    created_by: null,
    expires_at: new Date(NOW + DAY_MS).toISOString(),
    first_visited_at: null,
    id: "share-a",
    last_visited_at: null,
    name: "Customer",
    revoked_at: null,
    selector_expression: "tag:edge",
    status: "active",
    target_client_ids: ["a"],
    target_count: 1,
    target_update_available: true,
    target_update_evidence_available: true,
    updated_at: "2026-06-10T10:00:00Z",
    visibility: { ...newShareDraft(null).visibility },
    visitor_count: 0,
    ...patch,
  };
}

test.describe("a shared page", () => {
  test("ends by the clock, before the list says so", () => {
    expect(shareStatus(share(), NOW)).toBe("active");
    expect(shareStatus(share(), NOW + 2 * DAY_MS)).toBe("expired");
    expect(shareStatus(share({ status: "expired" }), NOW)).toBe("expired");
    expect(
      shareStatus(
        share({ expires_at: "2020-01-01T00:00:00Z", revoked_at: "2020-01-01" }),
        NOW,
      ),
    ).toBe("revoked");
  });

  test("starts with the metrics and nothing about the owner", () => {
    const draft = newShareDraft(null);
    expect(draft).toMatchObject({ expiresInSecs: 86_400, servers: "" });
    expect(shareProblems({ ...draft, name: "x" }, true)).toHaveProperty(
      "servers",
    );
    expect(newShareDraft(" id:a ").servers).toBe("id:a");
    expect(visibilityText(draft.visibility)).toBe(
      "Resources, network, traffic, ping, history",
    );
    expect(visibilityLabels(draft.visibility).hidden).toEqual([
      "System",
      "Provider and location",
      "Price",
    ]);
  });

  test("shows no history when there is nothing to show it of", () => {
    let wished = newShareDraft(null).visibility;
    for (const field of ["resources", "network", "traffic"] as const) {
      wished = { ...wished, [field]: false };
      expect(shownVisibility(wished).detail_history).toBe(true);
    }
    wished = { ...wished, ping: false };
    expect(shownVisibility(wished).detail_history).toBe(false);
    expect(visibilityText(shownVisibility(wished))).toBeNull();
    // The price has no history. The system has one, and the wish comes back.
    expect(shownVisibility({ ...wished, billing: true }).detail_history).toBe(
      false,
    );
    expect(
      shownVisibility({ ...wished, system_information: true }).detail_history,
    ).toBe(true);
  });

  test("is created and changed with exactly what was reviewed", () => {
    const draft = { ...newShareDraft("tag:x "), name: " Customer A " };
    expect(
      createShareRequest({ ...draft, expiresInSecs: 3_600 }, [
        server("b"),
        server("a"),
      ]),
    ).toEqual({
      confirmed: true,
      expires_in_secs: 3_600,
      name: "Customer A",
      selector_expression: "tag:x",
      target_client_ids: ["b", "a"],
      visibility: draft.visibility,
    });
    expect(editShareRequest(draft, share(), [server("a")])).toEqual({
      confirmed: false,
      expected_updated_at: "2026-06-10T10:00:00Z",
      name: "Customer A",
      selector_expression: "tag:x",
      target_client_ids: ["a"],
      visibility: draft.visibility,
    });
  });

  test("lasts from a minute to a year", () => {
    expect(isSharePeriod(59)).toBe(false);
    expect(isSharePeriod(60)).toBe(true);
    expect(isSharePeriod(365 * 86_400)).toBe(true);
    expect(isSharePeriod(365 * 86_400 + 1)).toBe(false);
    expect(isSharePeriod(null)).toBe(false);
    const draft = { ...newShareDraft("*"), expiresInSecs: 5, name: "x" };
    expect(shareProblems(draft, true)).toHaveProperty("expires");
    // An edit does not touch the end.
    expect(shareProblems(draft, false)).toEqual({});
    expect(extendedUntil(share(), 3_600, NOW)).toBe(NOW + DAY_MS + 3_600_000);
    expect(extendedUntil(share(), 400 * 86_400, NOW)).toBe(NOW + 365 * DAY_MS);
  });

  test("has its key in the fragment and nothing else in the link", () => {
    expect(
      shareLink("#/share/id/key", "https://panel.example/ui/?window=7d#/x"),
    ).toBe("https://panel.example/ui/#/share/id/key");
  });

  test("keeps the newest known servers against an older list", () => {
    const revision: MonitoringShareRevisionView = {
      share_id: "share-a",
      target_client_ids: ["a", "b"],
      target_count: 2,
      target_update_available: false,
      target_update_evidence_available: true,
      updated_at: "2026-06-10T11:00:00Z",
    };
    const [updated] = withRevisions([share()], [revision]);
    expect(updated).toMatchObject({
      target_client_ids: ["a", "b"],
      target_count: 2,
      updated_at: revision.updated_at,
    });
    expect(supersedes(share(), revision)).toBe(false);
    expect(supersedes(updated, revision)).toBe(true);
    expect(
      supersedes({ ...updated, target_client_ids: ["a", "c"] }, revision),
    ).toBe(false);
    expect(
      supersedes(share({ updated_at: "2026-06-10T11:00:01Z" }), revision),
    ).toBe(true);
    expect(coversShares([revision], ["share-a"])).toBe(true);
    expect(coversShares([revision, revision], ["share-a"])).toBe(false);
    expect(coversShares([revision], ["share-a", "share-b"])).toBe(false);
  });

  test("keeps its hint about other servers when it is extended", () => {
    const answered = share({
      target_update_available: false,
      target_update_evidence_available: false,
    });
    expect(keepShareChecks([answered], [share()])[0]).toMatchObject({
      target_update_available: true,
      target_update_evidence_available: true,
    });
    const newer = share({ created_at: new Date(NOW).toISOString(), id: "b" });
    expect(mergeShares([share()], [newer]).map(({ id }) => id)).toEqual([
      "b",
      "share-a",
    ]);
  });
});
