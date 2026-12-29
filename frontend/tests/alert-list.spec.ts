import { expect, test } from "@playwright/test";
import { isActionableFleetAlert } from "../src/alertPresentation";
import {
  alertChangeRequest,
  alertNote,
  alertsFor,
  canUndoChange,
  closeRequest,
  muteProblem,
  stillAsChosen,
  undoRequest,
} from "../src/panels/alerts/alertActions";
import {
  alertsInView,
  alertsNeedingAttention,
  byImportance,
  countAlertViews,
  mergeAlerts,
} from "../src/panels/alerts/alertList";
import type { FleetAlertRecord } from "../src/types";

function alert(
  id: string,
  over: Omit<Partial<FleetAlertRecord>, "lifecycle"> & {
    lifecycle?: Partial<FleetAlertRecord["lifecycle"]>;
  } = {},
): FleetAlertRecord {
  const { lifecycle, ...rest } = over;
  return {
    category: "resource",
    client_id: "edge-1",
    detail: "",
    escalation_level: 0,
    evidence: {},
    id,
    lifecycle: {
      last_confirmed_at: "2026-06-02T10:00:00Z",
      resolution_actor_id: null,
      resolution_note: null,
      resolution_reason: null,
      resolved_at: null,
      state: "persisting",
      trigger_generation: 1,
      triggered_at: "2026-06-02T10:00:00Z",
      ...lifecycle,
    },
    muted_until_unix: null,
    observed_at: "2026-06-02T10:00:00Z",
    operator_state: "open",
    record_kind: "condition",
    severity: "warning",
    state_actor_id: null,
    state_reason: null,
    state_revision: 0,
    state_updated_at: null,
    status: "offline",
    target_id: "edge-1",
    target_kind: "agent",
    title: id,
    ...rest,
  };
}

const ended = {
  resolution_reason: "condition_recovered",
  resolved_at: "2026-06-02T11:00:00Z",
  state: "resolved",
};
const list = [
  alert("muted", { operator_state: "muted" }),
  alert("warning-old", { lifecycle: { triggered_at: "2026-06-02T08:00:00Z" } }),
  alert("acknowledged", { operator_state: "acknowledged", severity: "critical" }),
  alert("no-data", { lifecycle: { state: "unknown" }, severity: "critical" }),
  alert("critical", {
    lifecycle: { triggered_at: "2026-06-02T07:00:00Z" },
    severity: "critical",
  }),
  alert("warning-new"),
  alert("unreadable", { operator_state: "surprise" }),
  alert("urgent-info", { operator_state: "escalated", severity: "info" }),
  alert("over", { lifecycle: ended }),
];

test("the filters add up and match the number in the sidebar", () => {
  const counts = countAlertViews(list);
  expect(counts).toEqual({
    acknowledged: 1,
    all: 8,
    attention: 4,
    muted: 1,
    no_data: 1,
  });
  expect(counts.attention).toBe(list.filter(isActionableFleetAlert).length);
  // The one alert outside every filter is the unreadable one.
  expect(
    counts.attention + counts.acknowledged + counts.muted + counts.no_data,
  ).toBe(counts.all - 1);
  for (const view of ["acknowledged", "attention", "muted", "no_data", "all"] as const) {
    expect(alertsInView(list, view)).toHaveLength(counts[view]);
  }
  expect(alertsInView(list, "all").map(({ id }) => id)).toContain("unreadable");
  expect(alertsInView(list, "all").map(({ id }) => id)).not.toContain("over");
});

test("what needs a person comes first", () => {
  expect([...list].sort(byImportance).map(({ id }) => id)).toEqual([
    "urgent-info",
    "critical",
    "warning-new",
    "warning-old",
    "unreadable",
    "no-data",
    "acknowledged",
    "muted",
    "over",
  ]);
});

test("Home gets only alerts that need attention, in the same order", () => {
  const lines = alertsNeedingAttention([
    ...list,
    alert("offline", {
      evidence: { source: { status: "offline" } },
      lifecycle: {
        last_confirmed_at: "2026-06-02T12:05:00Z",
        triggered_at: "2026-06-02T12:00:00Z",
      },
      severity: "critical",
      title: "Agent is not online",
    }),
  ]);
  expect(lines.map(({ id, title, tone, urgent }) => [id, title, tone, urgent])).toEqual([
    ["urgent-info", "urgent-info", "info", true],
    ["offline", "Server offline", "bad", false],
    ["critical", "critical", "bad", false],
    ["warning-new", "warning-new", "warn", false],
    ["warning-old", "warning-old", "warn", false],
  ]);
  expect(lines[1]).toMatchObject({
    clientId: "edge-1",
    startedAt: "2026-06-02T12:00:00Z",
  });
});

test("a later list replaces the same alert instead of repeating it", () => {
  const merged = mergeAlerts(
    [alert("one", { title: "from the event feed" }), alert("two")],
    [alert("one", { title: "from the snapshot" })],
  );
  expect(merged.map(({ id, title }) => [id, title])).toEqual([
    ["one", "from the snapshot"],
    ["two", "two"],
  ]);
});

test("each action counts only the alerts it can change", () => {
  const event = alert("event", { record_kind: "event" });
  const chosen = [...list, event];
  const ids = (action: Parameters<typeof alertsFor>[0]) =>
    alertsFor(action, chosen).map(({ id }) => id);
  expect(ids("acknowledge")).not.toContain("acknowledged");
  expect(ids("acknowledge")).toContain("muted");
  expect(ids("clear")).toEqual(["muted", "acknowledged", "urgent-info"]);
  expect(ids("escalate")).not.toContain("urgent-info");
  expect(ids("mute")).toContain("muted");
  // Only one-time problems that are still open can be closed by hand.
  expect(ids("close")).toEqual(["event"]);
  for (const action of ["acknowledge", "clear", "close", "escalate", "mute"] as const) {
    expect(ids(action)).not.toContain("over");
    expect(ids(action)).not.toContain("unreadable");
  }
});

test("the change request is the same as before the redesign", () => {
  const rows = [
    alert("a", { state_revision: 3 }),
    alert("b", { state_revision: undefined }),
  ];
  expect(alertChangeRequest("acknowledge", rows)).toEqual({
    action: "acknowledge",
    confirmed: true,
    items: [
      { alert_id: "a", expected_revision: 3 },
      { alert_id: "b", expected_revision: 0 },
    ],
    muted_for_secs: null,
    reason: "panel acknowledgement",
  });
  expect(
    alertChangeRequest("mute", rows.slice(0, 1), { mutedForSecs: 14_400 }),
  ).toMatchObject({ muted_for_secs: 14_400, reason: "panel mute" });
  expect(
    alertChangeRequest("mute", rows, { mutedForSecs: 3_600, note: " disk swap " }),
  ).toMatchObject({ muted_for_secs: 3_600, reason: "disk swap" });
  expect(alertChangeRequest("escalate", rows)).toMatchObject({
    muted_for_secs: null,
    reason: "panel escalation",
  });
  expect(alertChangeRequest("clear", rows)).toMatchObject({
    muted_for_secs: null,
    reason: "panel triage reset to open",
  });
  expect(closeRequest([alert("e", { lifecycle: { trigger_generation: 7 } })], " done ")).toEqual({
    confirmed: true,
    items: [{ alert_id: "e", expected_trigger_generation: 7 }],
    reason: "done",
  });
});

test("undo refers to the change that was just made, and only when it is exact", () => {
  expect(canUndoChange([alert("a"), alert("b")])).toBe(true);
  expect(canUndoChange([alert("a"), alert("b", { operator_state: "muted" })])).toBe(
    false,
  );
  const state = {
    actor_id: null,
    created_at: "",
    escalation_level: 0,
    muted_until_unix: null,
    reason: null,
    state: "acknowledged",
    updated_at: "",
  };
  expect(undoRequest([{ ...state, alert_id: "a", revision: 4 }])).toEqual({
    action: "clear",
    confirmed: true,
    items: [{ alert_id: "a", expected_revision: 4 }],
    muted_for_secs: null,
    reason: "panel triage reset to open",
  });
});

test("an open form closes when an alert is no longer what was chosen", () => {
  const before = alert("a", { record_kind: "event" });
  const same = [structuredClone(before)];
  expect(stillAsChosen([before], same, "change")).toBe(true);
  expect(stillAsChosen([before], same, "close")).toBe(true);
  const changes: Array<Parameters<typeof alert>[1]> = [
    { operator_state: "acknowledged", record_kind: "event" },
    { record_kind: "event", state_revision: 1 },
    { lifecycle: { trigger_generation: 2 }, record_kind: "event" },
    { lifecycle: { state: "triggered" }, record_kind: "event" },
    { operator_state: "surprise", record_kind: "event" },
  ];
  for (const change of changes) {
    expect(stillAsChosen([before], [alert("a", change)], "change")).toBe(false);
  }
  expect(stillAsChosen([before], [], "change")).toBe(false);
  // Closing does not depend on who acknowledged it meanwhile.
  expect(stillAsChosen([before], [alert("a", changes[0])], "close")).toBe(true);
  expect(stillAsChosen([before], [alert("a", changes[2])], "close")).toBe(false);
  expect(
    stillAsChosen(
      [before],
      [
        alert("a", {
          lifecycle: { ...ended, resolution_reason: "policy_time_elapsed" },
          record_kind: "event",
        }),
      ],
      "close",
    ),
  ).toBe(false);
});

test("texts the console sends by itself are not shown as a person's note", () => {
  expect(alertNote(alert("a", { state_reason: "panel mute" }))).toBeNull();
  expect(alertNote(alert("a", { state_reason: " disk swap " }))).toBe("disk swap");
  expect(alertNote(alert("a"))).toBeNull();
});

test("mute accepts one minute to 90 days", () => {
  expect(muteProblem(59)).not.toBeNull();
  expect(muteProblem(60)).toBeNull();
  expect(muteProblem(90 * 86_400)).toBeNull();
  expect(muteProblem(90 * 86_400 + 1)).not.toBeNull();
  expect(muteProblem(null)).not.toBeNull();
});
