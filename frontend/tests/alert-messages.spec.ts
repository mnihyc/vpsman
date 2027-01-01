import { expect, test } from "@playwright/test";
import {
  destinationProblems,
  destinationRequest,
  draftFromDestination,
  NEW_DESTINATION,
} from "../src/panels/alerts/destinationDraft";
import {
  alertIdOfEvent,
  cancelWords,
  eventIdOfAlert,
  latestByWebhook,
  messageError,
  messageLog,
  messageLook,
  messageServers,
  messagesInView,
} from "../src/panels/alerts/messages";
import {
  processedResult,
  processPreview,
  processRequest,
  reviewEventId,
  reviewHash,
  sendPreview,
  sendRequest,
  sentResult,
  testSendPreview,
  testSendRequest,
} from "../src/panels/alerts/sendReview";
import {
  addressProblem,
  draftFromWebhook,
  newWebhookDraft,
  webhookPreviewRequest,
  webhookProblems,
  webhookRequest,
  type WebhookDraft,
} from "../src/panels/alerts/webhookDraft";
import {
  asChoices,
  asText,
  choicesOf,
  withTopic,
} from "../src/panels/alerts/webhookSwitches";
import {
  alertTestEvents,
  blankEventKind,
  previewOutcome,
  testEventLabel,
} from "../src/panels/alerts/webhookTest";
import { DEFAULT_WEBHOOK_BODY_TEMPLATE } from "../src/webhookTemplate";
import { ownTextStart, textValues } from "../src/panels/alerts/messageText";
import {
  notificationRoute,
  notificationTab,
  readOnlySheet,
  type NotificationSheet,
} from "../src/panels/alerts/notificationRoute";
import type {
  FleetAlertNotificationChannelRecord,
  FleetAlertNotificationDeliveryRecord,
  FleetAlertRecord,
  WebhookRuleDeliveryRecord,
  WebhookRuleDryRunRecord,
  WebhookRuleRecord,
} from "../src/types";

const ID = "11111111-2222-4333-8444-555555555555";

function sent(over: Partial<WebhookRuleDeliveryRecord>): WebhookRuleDeliveryRecord {
  return {
    actor_id: null,
    attempt_count: 1,
    cooldown_until_unix: 0,
    created_at: "2026-06-02T10:00:00Z",
    dedupe_key: "",
    delivered_at: null,
    error: null,
    event_id: `fleet-alert:${ID}:triggered`,
    event_kind: "alert.triggered",
    id: "w-1",
    last_attempt_at: null,
    matched_vps: [],
    message: "",
    next_attempt_at: null,
    payload: { alert: { title: "Server offline" } },
    rule_id: "hook-1",
    rule_name: "Ops",
    status: "delivered",
    target: "https://hooks.example.net/a",
    ...over,
  };
}
function manual(
  over: Partial<FleetAlertNotificationDeliveryRecord>,
): FleetAlertNotificationDeliveryRecord {
  return {
    actor_id: null,
    alert_category: "backup",
    alert_id: `policy-alert:${ID}`,
    alert_severity: "critical",
    attempt_count: 0,
    channel_id: "channel-1",
    channel_name: "Pager",
    cooldown_until_unix: 0,
    created_at: "2026-06-02T11:00:00Z",
    dedupe_key: "",
    delivered_at: null,
    delivery_kind: "webhook",
    error: null,
    id: "m-1",
    last_attempt_at: null,
    next_attempt_at: null,
    payload: { alert: { detail: "", title: "Backup failed here" } },
    status: "queued",
    target: "https://pager.example.net/",
    ...over,
  };
}

/* The log ------------------------------------------------------------------------ */

/* The text -------------------------------------------------------------------------- */

test("every text and value that is offered can be read by the control plane", () => {
  for (const topic of [
    "alerts",
    "custom",
    "jobs",
    "schedules",
    "servers",
    "timer",
  ] as const) {
    const texts = [
      ownTextStart(topic),
      ...textValues(topic).map(({ text }) => text),
    ];
    for (const text of texts) {
      // It takes these for helpers, even at the start of a longer name.
      expect(text, topic).not.toMatch(/\.(count|first|last|length)[a-z_]/);
      expect(text.split("[if ").length, topic).toBe(
        text.split("[endif]").length,
      );
    }
  }
});

/* Addresses ----------------------------------------------------------------------- */

test("every part and sheet of the page has an address of its own", () => {
  const sheets: NotificationSheet[] = [
    { id: null, kind: "webhook-new" },
    { id: "rule-1", kind: "webhook-new" },
    { id: "a-b", kind: "webhook" },
    { id: "a-b", kind: "webhook-edit" },
    { id: "a-b", kind: "webhook-copy" },
    { id: "a-b", kind: "webhook-test" },
    { kind: "destination-new" },
    { kind: "send" },
    { id: "d", kind: "destination" },
    { id: "d", kind: "destination-edit" },
    { id: "webhook:1", kind: "message" },
  ];
  for (const sheet of sheets) {
    const tab = notificationTab(sheet);
    expect(notificationRoute(tab).sheet, String(tab)).toEqual(sheet);
  }
  for (const part of ["webhooks", "manual", "log"] as const) {
    expect(notificationRoute(notificationTab(part))).toEqual({ part, sheet: null });
  }
  expect(notificationRoute("message-webhook:1").part).toBe("log");
  expect(notificationRoute("destination-d").part).toBe("manual");
  // An address from somewhere else opens the page instead of an empty one.
  expect(notificationRoute("something")).toEqual({ part: "webhooks", sheet: null });
  expect(notificationRoute("webhook-")).toEqual({ part: "webhooks", sheet: null });
});

test("the address of a form shows the thing itself to who may not change it", () => {
  const shown = (tab: string) => readOnlySheet(notificationRoute(tab).sheet);
  for (const tab of ["webhook-1", "webhook-edit-1", "webhook-copy-1", "webhook-test-1"]) {
    expect(shown(tab), tab).toEqual({ id: "1", kind: "webhook" });
  }
  expect(shown("destination-edit-1")).toEqual({ id: "1", kind: "destination" });
  expect(shown("message-manual:1")).toEqual({ id: "manual:1", kind: "message" });
  for (const tab of ["new", "new-rule-1", "new-destination", "send", "log"]) {
    expect(shown(tab), tab).toBeNull();
  }
});

test("both kinds of messages form one log, newest first", () => {
  const log = messageLog(
    [sent({}), sent({ created_at: "2026-06-02T12:00:00Z", id: "w-2" })],
    [manual({})],
  );
  expect(log.map(({ id, via, what }) => [id, via.name, what])).toEqual([
    ["webhook:w-2", "Ops", "Server offline: started"],
    ["manual:m-1", "Pager", "Backup failed here"],
    ["webhook:w-1", "Ops", "Server offline: started"],
  ]);
  expect(log.map(({ alertId }) => alertId)).toEqual(
    Array(3).fill(`policy-alert:${ID}`),
  );
});

test("a preview keeps the order of the control plane and names the server", () => {
  // Previews carry seconds instead of a date, and a new id every time.
  const preview = (id: string, client_id: string | null) =>
    manual({
      created_at: "1798487842",
      id,
      payload: { alert: { client_id, detail: "", title: id } },
      status: "matched_dry_run",
    });
  const log = messageLog([], [preview("z", "edge-1"), preview("a", null)]);
  expect(log.map(({ servers, what }) => [what, servers])).toEqual([
    ["z", [{ id: "edge-1" }]],
    ["a", []],
  ]);
});

test("a message names its server, or how many there are", () => {
  const [message] = messageLog([sent({})], []);
  const about = (...ids: string[]) =>
    messageServers(
      { ...message, servers: ids.map((id) => ({ id })) },
      (id) => `name of ${id}`,
    );
  expect(about()).toBe("");
  expect(about("a")).toBe("name of a");
  expect(about("a", "b", "c")).toBe("3 servers");
});

test("what turning a sender off cancels is counted", () => {
  const log = messageLog(
    [
      sent({ id: "a", status: "failed" }),
      sent({ id: "b", status: "in_progress" }),
      sent({ id: "c", status: "permanently_failed" }),
      sent({ id: "d" }),
      sent({ id: "e", rule_id: "hook-2", status: "queued" }),
    ],
    [manual({})],
  );
  expect(cancelWords(log, [{ id: "hook-1" }])).toBe(
    "Cancels 2 messages that have not been delivered yet.",
  );
  expect(cancelWords(log, [{ id: "channel-1" }])).toBe(
    "Cancels 1 message that has not been delivered yet.",
  );
  expect(cancelWords(log, [{ id: "hook-3" }])).toBeNull();
});

test("a message that gave up counts as failed, not as information", () => {
  const log = messageLog(
    [
      sent({ id: "a", status: "failed" }),
      sent({ id: "b", status: "permanently_failed" }),
      sent({ id: "c", status: "canceled_disabled" }),
      sent({ id: "d", status: "in_progress" }),
      sent({ id: "e", status: "queued" }),
      sent({ id: "f" }),
    ],
    [],
  );
  const ids = (view: Parameters<typeof messagesInView>[1]) =>
    messagesInView(log, view).map(({ id }) => id.slice("webhook:".length));
  expect(ids("failed")).toEqual(["a", "b"]);
  expect(ids("waiting")).toEqual(["d", "e"]);
  expect(ids("canceled")).toEqual(["c"]);
  expect(ids("delivered")).toEqual(["f"]);
  expect(ids("all")).toHaveLength(6);
  expect(messageLook("gave_up").tone).toBe("bad");
  expect(messageLook("retrying").tone).toBe("warn");
});

test("messages say what happened in words", () => {
  const what = (event_kind: string, payload: WebhookRuleDeliveryRecord["payload"]) =>
    messageLog([sent({ event_id: "x", event_kind, payload })], [])[0].what;
  expect(what("alert.resolved", { alert: { title: "Low memory" } })).toBe(
    "Low memory: cleared",
  );
  expect(
    what("job.status", { job: { status: "agent_timeout", type: "backup" } }),
  ).toBe("Backup: timed out");
  expect(what("vps.status_changed", { event: { to_status: "offline" } })).toBe(
    "Server is offline",
  );
  expect(what("schedule.failed", { schedule: { name: "Nightly" } })).toBe(
    "Nightly: failed",
  );
  expect(what("interval.5min", {})).toBe("Timer");
  expect(what("something.new", {})).toBe("something.new");
});

test("known reasons are translated, answers of the other side are kept", () => {
  expect(messageError("client_suspended")).toBe(
    "The server is suspended, so its alerts are not sent",
  );
  // As the worker stores them: the whole chain of causes in one line.
  for (const [stored, words] of [
    [
      "webhook returned non-success status 502",
      "The receiver answered with an error, HTTP 502",
    ],
    [
      "failed to resolve webhook target host hooks.example.net: failed to lookup address information: Name or service not known",
      "The host hooks.example.net was not found",
    ],
    [
      "webhook target DNS resolution timed out: deadline has elapsed",
      "The host was not found",
    ],
    [
      "webhook delivery timed out: deadline has elapsed",
      "The receiver did not answer in time",
    ],
    [
      "fleet alert notification delivery timed out: deadline has elapsed",
      "The receiver did not answer in time",
    ],
    [
      "webhook request failed: error sending request for url (https://hooks.example.net/a): client error (Connect): tcp connect error: Connection refused (os error 111)",
      "The receiver could not be reached: Connection refused (os error 111)",
    ],
    [
      "webhook target resolved to a non-public address",
      "The address is not public",
    ],
    ["webhook target address is not public", "The address is not public"],
    ["something nobody expected", "something nobody expected"],
  ]) {
    expect(messageError(stored)).toBe(words);
  }
  expect(messageError("  ")).toBeNull();
});

test("an alert and its events are found from each other", () => {
  expect(alertIdOfEvent(`fleet-alert:${ID}:resolved`)).toBe(`policy-alert:${ID}`);
  expect(alertIdOfEvent("job:1:status:failed")).toBeNull();
  expect(eventIdOfAlert(`policy-alert:${ID}`, "triggered")).toBe(
    `fleet-alert:${ID}:triggered`,
  );
  expect(eventIdOfAlert("something-else", "triggered")).toBeNull();
});

test("a webhook row shows its newest message", () => {
  const latest = latestByWebhook([
    sent({ id: "old", status: "failed" }),
    sent({ created_at: "2026-06-03T10:00:00Z", id: "new" }),
  ]);
  expect(latest.get("hook-1")?.state).toBe("delivered");
});

/* Sending ------------------------------------------------------------------------- */

test("only what was reviewed is sent", () => {
  const preview = testSendPreview("hook-1", "alert.triggered", null);
  expect(preview).toEqual({
    confirmed: false,
    dry_run: true,
    event_id: null,
    event_kind: "alert.triggered",
    limit: 50,
    rule_id: "hook-1",
  });
  const rows = [sent({ event_id: "alert.triggered:17", review_preview_hash: "h1" })];
  expect(testSendRequest(preview, rows)).toEqual({
    confirmed: true,
    dry_run: false,
    event_id: "alert.triggered:17",
    event_kind: "alert.triggered",
    limit: 50,
    preview_hash: "h1",
    rule_id: "hook-1",
  });
  expect(testSendRequest({ ...preview, event_id: "chosen" }, rows).event_id).toBe(
    "chosen",
  );
  expect(processRequest(processPreview("failed"), rows)).toEqual({
    confirmed: true,
    dry_run: false,
    limit: 50,
    preview_hash: "h1",
    status: "failed",
  });
});

test("a preview with missing or different hashes cannot be confirmed", () => {
  expect(() => reviewHash([])).toThrow();
  expect(() => reviewHash([{review_preview_hash:"a"},{}])).toThrow();
  expect(() => reviewEventId([{event_id:"alert.triggered:17"},{}])).toThrow();
  expect(() => reviewHash([{ review_preview_hash: null }])).toThrow();
  expect(() =>
    reviewHash([{ review_preview_hash: "a" }, { review_preview_hash: "b" }]),
  ).toThrow();
  expect(() => reviewEventId([{ event_id: "a" }, { event_id: "b" }])).toThrow();
});

test("a send without choices is the same request as before", () => {
  const none = { category: "", clientId: "", includeMuted: false, severity: "" };
  expect(sendPreview(none)).toEqual({ confirmed: false, dry_run: true, limit: 50 });
  expect(
    sendRequest(
      sendPreview({ ...none, clientId: "edge-1", includeMuted: true }),
      [manual({ review_preview_hash: "h" })],
    ),
  ).toEqual({
    client_id: "edge-1",
    confirmed: true,
    dry_run: false,
    include_muted: true,
    limit: 50,
    preview_hash: "h",
  });
});

test("a send that put nothing on its way is not a success", () => {
  expect(sentResult(3, 0).attention).toBe(true);
  expect(sentResult(3, 2)).toEqual({
    attention: false,
    sentence:
      "2 messages are on the way. 1 left out because the same alert was sent there a short while ago.",
  });
  expect(
    processedResult([
      { status: "delivered" },
      { status: "failed" },
      { status: "permanently_failed" },
      { process_outcome: "skipped_current_owner", status: "failed" },
    ]),
  ).toEqual({
    attention: true,
    sentence: "1 message delivered, 2 failed again, 1 changed or already being sent.",
  });
  expect(
    processedResult([{ status: "failed" }, { status: "failed" }]).sentence,
  ).toBe("2 messages failed again.");
  expect(processedResult([]).attention).toBe(true);
});

/* Forms ------------------------------------------------------------------------------ */

const webhook: WebhookRuleRecord = {
  actor_id: null,
  body_template: "",
  cooldown_secs: 30,
  created_at: "",
  enabled: true,
  expression: "alert.triggered&&alert.severity:critical",
  id: "hook-1",
  name: "Ops",
  notes: null,
  signing_secret_set: true,
  target: "https://hooks.example.net/a",
  updated_at: "",
};

test("opening a webhook and saving it sends exactly what is stored", () => {
  expect(webhookRequest(draftFromWebhook(webhook))).toEqual({
    // An empty text makes the control plane write its own short message.
    body_template: "",
    clear_signing_secret: false,
    confirmed: true,
    cooldown_secs: 30,
    enabled: true,
    expression: "alert.triggered&&alert.severity:critical",
    id: "hook-1",
    name: "Ops",
    notes: null,
    signing_secret: null,
    target: "https://hooks.example.net/a",
  });
});

test("a new webhook sends the standard message for all alerts", () => {
  const draft = {
    ...newWebhookDraft(),
    address: " https://hooks.example.net/a ",
    name: " Ops ",
  };
  expect(webhookRequest(draft)).toMatchObject({
    body_template: DEFAULT_WEBHOOK_BODY_TEMPLATE,
    cooldown_secs: 0,
    enabled: true,
    expression: "(alert.triggered || alert.resolved)",
    id: undefined,
    name: "Ops",
    target: "https://hooks.example.net/a",
  });
  expect(webhookProblems(draft, new Set())).toEqual({});
  expect(webhookProblems(draft, new Set(["Ops"])).name).toBeTruthy();
});

test("each kind of event keeps its choices, and all of them the servers", () => {
  const start = newWebhookDraft();
  if (start.filter.topic !== "alerts") throw new Error("starts with alerts");
  const alerts: WebhookDraft = {
    ...start,
    filter: { ...start.filter, clears: false, servers: "tag:edge", severities: ["critical"] },
    limited: true,
  };
  const jobs = withTopic(alerts, "jobs");
  expect(jobs).toMatchObject({
    filter: { servers: "tag:edge", topic: "jobs" },
    limited: true,
  });
  if (jobs.filter.topic !== "jobs") throw new Error("about jobs");
  const nightly: WebhookDraft = {
    ...jobs,
    filter: { ...jobs.filter, results: ["failed"], schedule: "nightly", servers: "tag:db" },
  };
  const back = withTopic(nightly, "alerts");
  expect(back.filter).toEqual({ ...alerts.filter, servers: "tag:db" });
  expect(withTopic(back, "jobs").filter).toEqual(nightly.filter);
  // A schedule means the same for its jobs and for its runs.
  expect(withTopic(nightly, "schedules").filter).toMatchObject({
    schedule: "nightly",
    servers: "tag:db",
  });
});

test("the servers of a webhook wait while any server counts", () => {
  const draft = draftFromWebhook({
    ...webhook,
    expression: "alert.triggered && tag:edge",
  });
  expect(draft).toMatchObject({ filter: { servers: "tag:edge" }, limited: true });
  const any = { ...draft, limited: false };
  expect(webhookRequest(any).expression).toBe("alert.triggered");
  expect(webhookProblems(any, new Set())).toEqual({});
  expect(webhookRequest({ ...any, limited: true }).expression).toBe(
    "alert.triggered && tag:edge",
  );
});

test("a webhook condition goes to text and back without losing anything", () => {
  const draft = draftFromWebhook({
    ...webhook,
    expression: "alert.triggered&&alert.severity:critical && tag:edge",
  });
  const text = asText(draft);
  expect(text.filter).toEqual({
    text: "alert.triggered&&alert.severity:critical && tag:edge",
    topic: "custom",
  });
  expect(asChoices(text)).toMatchObject({ filter: draft.filter, limited: true });
  const more = "alert.triggered && !(policy.name = \"Quota\" || tag:lab)";
  const written = { ...text, filter: { text: more, topic: "custom" } as const };
  expect(choicesOf(written)).toMatchObject({ filter: draft.filter, same: false });
  const choices = asChoices(written);
  expect(choices).toMatchObject({ filter: draft.filter, limited: true });
  expect(asText(choices).filter).toEqual(written.filter);
  // "Something else" is the text that was written, even after other choices.
  const jobs = withTopic(written, "jobs");
  expect(jobs.filter).toMatchObject({ servers: "tag:edge", topic: "jobs" });
  expect(withTopic(withTopic(jobs, "timer"), "custom").filter).toEqual(written.filter);
  // Without one it starts with what the choices say.
  expect(withTopic(newWebhookDraft(), "custom").filter).toEqual({
    text: "(alert.triggered || alert.resolved)",
    topic: "custom",
  });
});

test("a suggested text follows the kind of event, an own one stays", () => {
  const suggested = { ...newWebhookDraft(), template: ownTextStart("alerts") };
  expect(withTopic(suggested, "jobs").template).toBe(ownTextStart("jobs"));
  // The text of the condition is about the same events.
  expect(asText(suggested).template).toBe(ownTextStart("alerts"));
  const own = { ...suggested, template: "{alert.title}!" };
  expect(withTopic(own, "jobs").template).toBe("{alert.title}!");
});

test("the signing key is kept, replaced or removed", () => {
  const draft = draftFromWebhook(webhook);
  const request = (signing: typeof draft.signing) => {
    const { clear_signing_secret, signing_secret } = webhookRequest({
      ...draft,
      signing,
    });
    return [signing_secret, clear_signing_secret];
  };
  expect(request({ action: "keep" })).toEqual([null, false]);
  expect(request({ action: "set", key: " s3cret " })).toEqual(["s3cret", false]);
  expect(request({ action: "remove" })).toEqual([null, true]);
  // A preview never contains the key.
  expect(
    JSON.stringify(
      webhookPreviewRequest(
        { ...draft, signing: { action: "set", key: "s3cret" } },
        "alert.triggered",
        null,
      ),
    ),
  ).not.toContain("s3cret");
});

test("addresses are checked before the control plane refuses them", () => {
  expect(addressProblem("https://hooks.example.net/a?b=c")).toBeNull();
  for (const address of [
    "",
    "hooks.example.net",
    "ftp://hooks.example.net",
    "https://user:pass@hooks.example.net",
    "https://hooks.example.net/#part",
    `https://hooks.example.net/${"x".repeat(600)}`,
  ]) {
    expect(addressProblem(address), address).toBeTruthy();
  }
});

test("a destination keeps its request shape", () => {
  const stored: FleetAlertNotificationChannelRecord = {
    actor_id: null,
    categories: ["backup"],
    configuration_error: null,
    cooldown_secs: 300,
    created_at: "",
    delivery_kind: "webhook",
    enabled: true,
    id: "channel-1",
    min_severity: "warning",
    name: "Pager",
    notes: "night shift",
    operator_states: [],
    scope_kind: "tag",
    scope_value: "edge",
    target: "https://pager.example.net/",
    updated_at: "",
  };
  expect(destinationRequest(draftFromDestination(stored))).toEqual({
    categories: ["backup"],
    confirmed: true,
    cooldown_secs: 300,
    delivery_kind: "webhook",
    enabled: true,
    id: "channel-1",
    min_severity: "warning",
    name: "Pager",
    notes: "night shift",
    operator_states: [],
    scope_kind: "tag",
    scope_value: "edge",
    target: "https://pager.example.net/",
  });
  expect(
    Object.keys(
      destinationProblems({ ...NEW_DESTINATION, scope: "client" }, new Set()),
    ).sort(),
  ).toEqual(["address", "name", "scopeValue"]);
  const named = {
    ...NEW_DESTINATION,
    scope: "tag",
    scopeValues: { client: "edge-1", provider: "", tag: "edge" },
  } as const;
  expect(destinationRequest(named).scope_value).toBe("edge");
  // What the other scopes name waits in the form, but is not sent.
  expect(destinationRequest({ ...named, scope: "client" }).scope_value).toBe("edge-1");
  expect(destinationRequest({ ...named, scope: "global" }).scope_value).toBeNull();
});

/* Testing a webhook ------------------------------------------------------------------- */

function alert(id: string, over: Partial<FleetAlertRecord> = {}): FleetAlertRecord {
  return {
    category: "resource",
    client_id: null,
    detail: "",
    evidence: {},
    id: `policy-alert:${id}`,
    lifecycle: {
      last_confirmed_at: "2026-06-02T10:00:00Z",
      resolution_actor_id: null,
      resolution_note: null,
      resolution_reason: null,
      resolved_at: null,
      state: "persisting",
      trigger_generation: 1,
      triggered_at: "2026-06-02T10:00:00Z",
    },
    operator_state: "open",
    record_kind: "condition",
    severity: "critical",
    title: "Low memory",
    ...over,
  } as FleetAlertRecord;
}

test("a test offers recent alerts this webhook reacts to and has not sent", () => {
  const other = ID.replace(/1/g, "9");
  const over = alert(other, {
    lifecycle: {
      last_confirmed_at: "2026-06-02T11:00:00Z",
      resolution_actor_id: null,
      resolution_note: null,
      resolution_reason: "condition_recovered",
      resolved_at: "2026-06-02T12:00:00Z",
      state: "resolved",
      trigger_generation: 1,
      triggered_at: "2026-06-02T11:00:00Z",
    },
  });
  const events = (
    expression: string,
    deliveries: WebhookRuleDeliveryRecord[] = [],
    kept: ReadonlySet<string> = new Set(),
  ) =>
    alertTestEvents({
      alerts: [
        alert(ID),
        over,
        alert("x", { operator_state: "surprise" }),
        alert(ID.replace(/1/g, "7"), { severity: "info" }),
      ],
      deliveries,
      expression,
      kept,
      servers: new Map(),
      webhookId: "hook-1",
    });
  expect(
    events("alert.severity:critical").map(({ id, kind }) => [id, kind]),
  ).toEqual([
    [`fleet-alert:${other}:resolved`, "alert.resolved"],
    [`fleet-alert:${other}:triggered`, "alert.triggered"],
    [`fleet-alert:${ID}:triggered`, "alert.triggered"],
  ]);
  // The control plane sends one event only once per webhook.
  expect(events("alert.triggered && alert.severity:critical", [sent({})])).toHaveLength(1);
  expect(
    events("alert.triggered && alert.severity:critical", [
      sent({ rule_id: "another" }),
    ]),
  ).toHaveLength(2);
  // The one that was just sent stays chosen while its result is shown.
  expect(
    events(
      "alert.triggered && alert.severity:critical",
      [sent({})],
      new Set([sent({}).event_id]),
    ),
  ).toHaveLength(2);
  expect(
    testEventLabel(events("alert.resolved")[0], (id) => id),
  ).toBe("Low memory, cleared");
});

test("a preview explains why nothing would be sent", () => {
  const preview = (over: Partial<WebhookRuleDryRunRecord>): WebhookRuleDryRunRecord => ({
    delivery: null,
    matched_vps: [],
    payload_context: {},
    rendered_message: "",
    validation_errors: [],
    ...over,
  });
  const blank = { id: null, kind: "alert.triggered" };
  const real = { id: `fleet-alert:${ID}:triggered`, kind: "alert.triggered" };
  expect(previewOutcome(preview({}), blank)).toMatchObject({ matched: false });
  expect(previewOutcome(preview({}), blank).reason).toContain("blank event");
  expect(previewOutcome(preview({}), real).reason).toContain("no longer stored");
  expect(
    previewOutcome(
      preview({ delivery: sent({}), payload_context: { alert: { id: "1" } } }),
      real,
    ),
  ).toEqual({ matched: true, reason: null });
  // The control plane quietly falls back to a blank event.
  expect(previewOutcome(preview({ delivery: sent({}) }), real)).toMatchObject({
    matched: true,
    reason: "That event is no longer stored, so this shows a blank one.",
  });
  expect(blankEventKind({ every: "5min", servers: "", topic: "timer" })).toBe(
    "interval.5min",
  );
});
