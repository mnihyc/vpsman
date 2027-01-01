/**
 * Webhooks, manual sends and the message log share one address, with a sheet
 * for each thing on them. It has one free segment, so that names both:
 * "…/webhook-<id>" is the sheet of a webhook over the list of webhooks.
 */
export type NotificationPart = "log" | "manual" | "webhooks";

export type NotificationSheet =
  | { kind: "destination" | "message" | "webhook"; id: string }
  | { kind: "destination-edit" | "webhook-copy" | "webhook-edit" | "webhook-test"; id: string }
  | { kind: "destination-new" | "send" }
  /** A new webhook, for the alerts of one rule when `id` is set. */
  | { kind: "webhook-new"; id: string | null };

export type NotificationRoute = {
  part: NotificationPart;
  sheet: NotificationSheet | null;
};

/** Longer prefixes first: "webhook-edit-1" is not the webhook "edit-1". */
const SHEETS_WITH_ID = [
  ["destination-edit-", "manual", "destination-edit"],
  ["destination-", "manual", "destination"],
  ["message-", "log", "message"],
  ["new-rule-", "webhooks", "webhook-new"],
  ["webhook-copy-", "webhooks", "webhook-copy"],
  ["webhook-edit-", "webhooks", "webhook-edit"],
  ["webhook-test-", "webhooks", "webhook-test"],
  ["webhook-", "webhooks", "webhook"],
] as const;

export function notificationRoute(tab: string | null): NotificationRoute {
  switch (tab) {
    case null:
      return { part: "webhooks", sheet: null };
    case "log":
    case "manual":
      return { part: tab, sheet: null };
    case "new":
      return { part: "webhooks", sheet: { id: null, kind: "webhook-new" } };
    case "new-destination":
      return { part: "manual", sheet: { kind: "destination-new" } };
    case "send":
      return { part: "manual", sheet: { kind: "send" } };
    default:
  }
  for (const [prefix, part, kind] of SHEETS_WITH_ID) {
    if (tab.startsWith(prefix) && tab.length > prefix.length) {
      return { part, sheet: { id: tab.slice(prefix.length), kind } };
    }
  }
  return { part: "webhooks", sheet: null };
}

/** What an address shows to someone who may look but not change anything. */
export function readOnlySheet(
  sheet: NotificationSheet | null,
): NotificationSheet | null {
  switch (sheet?.kind) {
    case "destination-edit":
      return { id: sheet.id, kind: "destination" };
    case "webhook-copy":
    case "webhook-edit":
    case "webhook-test":
      return { id: sheet.id, kind: "webhook" };
    case "destination-new":
    case "send":
    case "webhook-new":
      return null;
    default:
      return sheet;
  }
}

/** The tab of a part, or of a sheet on it. Null: the page itself. */
export function notificationTab(
  target: NotificationPart | NotificationSheet,
): string | null {
  if (typeof target === "string") return target === "webhooks" ? null : target;
  switch (target.kind) {
    case "destination-new":
      return "new-destination";
    case "send":
      return "send";
    case "webhook-new":
      return target.id === null ? "new" : `new-rule-${target.id}`;
    default:
      return `${target.kind}-${target.id}`;
  }
}
