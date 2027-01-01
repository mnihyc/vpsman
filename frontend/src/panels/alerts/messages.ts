import { jobStatusLook, jobTypeLabel } from "../../jobLabels";
import { jsonObject } from "../../jsonObject";
import type {
  FleetAlertNotificationDeliveryRecord,
  FleetAlertRecord,
  WebhookRuleDeliveryRecord,
} from "../../types";
import type { Tone } from "../../ui/display";
import { timestampMillis } from "../../utils";
import { alertSummary, text } from "./alertSummary";

/**
 * One log for everything that was sent: by webhooks on their own, and to
 * destinations when an operator pressed Send.
 */
export type Message = {
  /** The alert it is about, as the lists of alerts know it. */
  alertId: string | null;
  attempts: number;
  createdAt: string;
  deliveredAt: string | null;
  error: string | null;
  /** Unique in the merged log. */
  id: string;
  kind: "manual" | "webhook";
  lastAttemptAt: string | null;
  nextAttemptAt: string | null;
  /** Exactly what is stored with it. */
  payload: unknown;
  /** Servers it is about, when it names any. */
  servers: ReadonlyArray<{ id: string }>;
  state: MessageState;
  target: string;
  /** The webhook or destination it was sent by. */
  via: { id: string; name: string };
  webhook: WebhookRuleDeliveryRecord | null;
  what: string;
};

export type MessageState =
  | "canceled"
  | "delivered"
  | "gave_up"
  | "preview"
  | "retrying"
  | "sending"
  | "unknown"
  | "waiting";

const STATES: Record<string, MessageState> = {
  canceled_disabled: "canceled",
  delivered: "delivered",
  delivery_dry_run: "preview",
  failed: "retrying",
  in_progress: "sending",
  matched_dry_run: "preview",
  permanently_failed: "gave_up",
  queued: "waiting",
};

export type MessageLook = { active?: boolean; label: string; tone: Tone };

const LOOKS: Record<MessageState, MessageLook> = {
  canceled: { label: "Canceled", tone: "off" },
  delivered: { label: "Delivered", tone: "ok" },
  gave_up: { label: "Gave up", tone: "bad" },
  preview: { label: "Preview", tone: "info" },
  retrying: { label: "Failed, will retry", tone: "warn" },
  sending: { active: true, label: "Sending", tone: "info" },
  waiting: { active: true, label: "Waiting", tone: "info" },
  unknown: { label: "Unknown", tone: "off" },
};

/** Never offer to send a message merely because the state is unfamiliar. */
export function messageState(stored: string): MessageState {
  return STATES[stored] ?? "unknown";
}

export function messageLook(state: MessageState): MessageLook {
  return LOOKS[state];
}

export function webhookMessage(row: WebhookRuleDeliveryRecord): Message {
  const alert = row.event_kind.startsWith("alert.")
    ? jsonObject(jsonObject(row.payload)?.alert)
    : null;
  return {
    alertId:
      text(alert?.public_id) || text(alert?.id) || alertIdOfEvent(row.event_id),
    attempts: row.attempt_count,
    createdAt: row.created_at,
    deliveredAt: row.delivered_at,
    error: row.error,
    id: `webhook:${row.id}`,
    kind: "webhook",
    lastAttemptAt: row.last_attempt_at,
    nextAttemptAt: row.next_attempt_at,
    payload: row.payload,
    servers: row.matched_vps,
    state: messageState(row.status),
    target: row.target,
    via: { id: row.rule_id, name: row.rule_name },
    webhook: row,
    what: eventWords(row.event_kind, row.payload),
  };
}

export function manualMessage(
  row: FleetAlertNotificationDeliveryRecord,
): Message {
  const alert = jsonObject(jsonObject(row.payload)?.alert);
  const server = text(alert?.client_id);
  return {
    alertId: row.alert_id,
    attempts: row.attempt_count,
    createdAt: row.created_at,
    deliveredAt: row.delivered_at,
    error: row.error,
    id: `manual:${row.id}`,
    kind: "manual",
    lastAttemptAt: row.last_attempt_at,
    nextAttemptAt: row.next_attempt_at,
    payload: row.payload,
    servers: server ? [{ id: server }] : [],
    state: messageState(row.status),
    target: row.target,
    via: { id: row.channel_id, name: row.channel_name },
    webhook: null,
    what: text(alert?.title)
      ? alertSummary(alert as unknown as FleetAlertRecord).title
      : "Alert",
  };
}

/** Both kinds together, newest first; of the same moment as they were stored. */
export function messageLog(
  webhooks: readonly WebhookRuleDeliveryRecord[],
  manual: readonly FleetAlertNotificationDeliveryRecord[],
): Message[] {
  return [...webhooks.map(webhookMessage), ...manual.map(manualMessage)].sort(
    (left, right) =>
      timestampMillis(right.createdAt) - timestampMillis(left.createdAt),
  );
}

/** "edge-1", or "3 servers" when it is about several of them. */
export function messageServers(
  { servers }: Message,
  name: (id: string) => string,
): string {
  if (servers.length === 0) return "";
  return servers.length === 1
    ? name(servers[0].id)
    : `${servers.length} servers`;
}

/* Filters ------------------------------------------------------------------------- */

export type MessageView =
  | "all"
  | "canceled"
  | "delivered"
  | "failed"
  | "waiting";

const VIEW_STATES: Record<
  Exclude<MessageView, "all">,
  readonly MessageState[]
> = {
  canceled: ["canceled"],
  delivered: ["delivered"],
  failed: ["gave_up", "retrying"],
  waiting: ["sending", "waiting"],
};

export function messagesInView(
  messages: readonly Message[],
  view: MessageView,
): Message[] {
  return view === "all"
    ? [...messages]
    : messages.filter(({ state }) => VIEW_STATES[view].includes(state));
}

const ON_THE_WAY: readonly MessageState[] = ["retrying", "sending", "waiting"];

/**
 * What is lost when these webhooks or destinations are turned off or deleted:
 * the worker cancels their messages at the next turn. Null when there are none.
 */
export function cancelWords(
  messages: readonly Message[],
  senders: ReadonlyArray<{ id: string }>,
): string | null {
  const ids = new Set(senders.map(({ id }) => id));
  const count = messages.filter(
    ({ state, via }) => ids.has(via.id) && ON_THE_WAY.includes(state),
  ).length;
  if (count === 0) return null;
  return count === 1
    ? "Cancels 1 message that has not been delivered yet."
    : `Cancels ${count} messages that have not been delivered yet.`;
}

/** The states the control plane stores for the messages of a view. */
export function storedStates(view: Exclude<MessageView, "all">): string[] {
  return Object.entries(STATES)
    .filter(([, state]) => VIEW_STATES[view].includes(state))
    .map(([stored]) => stored);
}

/** The newest message of each webhook, for "Delivered 3 min ago" in its row. */
export function latestByWebhook(
  deliveries: readonly WebhookRuleDeliveryRecord[],
): Map<string, Message> {
  const latest = new Map<string, Message>();
  for (const message of messageLog(deliveries, [])) {
    if (!latest.has(message.via.id)) latest.set(message.via.id, message);
  }
  return latest;
}

/* What it was about ------------------------------------------------------------------ */

function eventWords(kind: string, payload: unknown): string {
  const data = jsonObject(payload);
  switch (kind) {
    case "alert.triggered":
    case "alert.resolved": {
      const title = text(jsonObject(data?.alert)?.title) || "Alert";
      return `${title}: ${kind === "alert.triggered" ? "started" : "cleared"}`;
    }
    case "job.created":
    case "job.status":
    case "job.target.status": {
      const job = jsonObject(data?.job);
      const name = text(job?.type) ? jobTypeLabel(text(job?.type)) : "Job";
      return kind === "job.created"
        ? `${name}: created`
        : `${name}: ${jobStatusLook(text(job?.status)).label.toLowerCase()}`;
    }
    case "vps.status_changed": {
      const to = text(jsonObject(data?.event)?.to_status);
      return to ? `Server is ${to}` : "Server state changed";
    }
    case "vps.tag_changed":
      return "Tags changed";
    case "schedule.due":
    case "schedule.failed":
    case "schedule.job_finished": {
      const name = text(jsonObject(data?.schedule)?.name) || "Schedule";
      const what = { due: "started", failed: "failed", job_finished: "ended" };
      return `${name}: ${what[kind.slice("schedule.".length) as keyof typeof what]}`;
    }
    case "server.on_start":
      return "Control plane started";
    default:
      return kind.startsWith("interval.")
        ? "Timer"
        : kind.startsWith("telemetry.")
          ? "New measurements"
          : kind;
  }
}

const ALERT_EVENT = /^fleet-alert:([0-9a-f-]{36}):(?:triggered|resolved)$/i;
const ALERT_ID_PREFIX = "policy-alert:";

/** The alert an event belongs to: they share one id with different wrapping. */
export function alertIdOfEvent(eventId: string): string | null {
  const match = ALERT_EVENT.exec(eventId);
  return match ? `${ALERT_ID_PREFIX}${match[1]}` : null;
}

export function eventIdOfAlert(
  alertId: string,
  edge: "resolved" | "triggered",
): string | null {
  return alertId.startsWith(ALERT_ID_PREFIX)
    ? `fleet-alert:${alertId.slice(ALERT_ID_PREFIX.length)}:${edge}`
    : null;
}

/* Why it was not delivered --------------------------------------------------------------- */

const REASONS: Record<string, string> = {
  actor_authority_revoked:
    "The operator who set this up is no longer allowed to send",
  client_alert_scope_invalid: "The alert no longer belongs to one server",
  client_suspended: "The server is suspended, so its alerts are not sent",
  "fleet alert notification channel disabled":
    "The destination was turned off or deleted",
  "fleet alert resolved or client suspended":
    "The alert ended or its server was suspended before it was sent",
  "webhook rule disabled": "The webhook was turned off or deleted",
};

/** How a delivery fails, as the worker writes it: the first part that fits counts. */
const FAILURES: ReadonlyArray<[RegExp, string]> = [
  [
    /^webhook returned non-success status (\d+)$/,
    "The receiver answered with an error, HTTP $1",
  ],
  [
    /^failed to resolve webhook target host ([^\s:]+).*$/s,
    "The host $1 was not found",
  ],
  [/^webhook target DNS resolution.*$/s, "The host was not found"],
  [
    /^(?:webhook|fleet alert notification) delivery timed out.*$/s,
    "The receiver did not answer in time",
  ],
  [
    /^webhook request failed: error sending request for url \(.*?\): (?:client error \(\w+\): )?(?:tcp connect error: )?(.+)$/s,
    "The receiver could not be reached: $1",
  ],
  [
    /^webhook target .*(?:non-public|not public).*$/s,
    "The address is not public",
  ],
];

/** The stored error in words; what is not known stays as it is. */
export function messageError(error: string | null): string | null {
  const reason = error?.trim();
  if (!reason) return null;
  const known = FAILURES.find(([pattern]) => pattern.test(reason));
  return known ? reason.replace(...known) : (REASONS[reason] ?? reason);
}
