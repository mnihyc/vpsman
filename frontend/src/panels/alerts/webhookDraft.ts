import { parseSearchExpression } from "../../searchExpression";
import { searchProblem } from "../../searchProblem";
import type {
  WebhookRuleDryRunRequest,
  WebhookRuleRecord,
  WebhookRuleRequest,
} from "../../types";
import { DEFAULT_WEBHOOK_BODY_TEMPLATE } from "../../webhookTemplate";
import {
  defaultWebhookFilter,
  readWebhookFilter,
  webhookFilterText,
  type WebhookFilter,
} from "./webhookFilter";
import type { WebhookAside } from "./webhookSwitches";

/** A webhook while someone edits it. */
export type WebhookDraft = {
  address: string;
  /** What a switch took out of use, for when it is switched back. Never sent. */
  aside: WebhookAside;
  enabled: boolean;
  filter: WebhookFilter;
  id: string | null;
  /** Only events about the servers of the filter, which otherwise wait. */
  limited: boolean;
  /** Null: no lower limit between two messages. */
  minimumInterval: number | null;
  name: string;
  notes: string;
  /** The text the filter was read from, kept while its meaning stays. */
  storedExpression: string | null;
  signing: Signing;
  template: string;
};

/** A stored signing key is never shown; it can be kept, replaced or removed. */
export type Signing =
  | { action: "keep" }
  | { action: "remove" }
  | { action: "set"; key: string };

export function newWebhookDraft(filter?: WebhookFilter): WebhookDraft {
  return {
    address: "",
    aside: {},
    enabled: true,
    filter: filter ?? defaultWebhookFilter("alerts"),
    id: null,
    limited: false,
    minimumInterval: 0,
    name: "",
    notes: "",
    signing: { action: "keep" },
    storedExpression: null,
    template: DEFAULT_WEBHOOK_BODY_TEMPLATE,
  };
}

export function draftFromWebhook(webhook: WebhookRuleRecord): WebhookDraft {
  const filter = readWebhookFilter(webhook.expression);
  return {
    address: webhook.target,
    aside: {},
    enabled: webhook.enabled,
    filter,
    id: webhook.id,
    limited: filter.topic !== "custom" && filter.servers !== "",
    minimumInterval: webhook.cooldown_secs,
    name: webhook.name,
    notes: webhook.notes ?? "",
    signing: { action: "keep" },
    storedExpression: webhook.expression,
    template: webhook.body_template,
  };
}

/** A copy to start a new webhook from. A signing key is never copied. */
export function duplicateWebhook(
  webhook: WebhookRuleRecord,
  name: string,
): WebhookDraft {
  return { ...draftFromWebhook(webhook), enabled: false, id: null, name };
}

export function draftExpression({
  filter,
  limited,
  storedExpression,
}: WebhookDraft): string {
  const applied =
    limited || filter.topic === "custom" ? filter : { ...filter, servers: "" };
  return webhookFilterText(applied, storedExpression).trim();
}

export function webhookRequest(draft: WebhookDraft): WebhookRuleRequest {
  return {
    id: draft.id ?? undefined,
    name: draft.name.trim(),
    enabled: draft.enabled,
    expression: draftExpression(draft),
    target: draft.address.trim(),
    body_template: draft.template,
    signing_secret:
      draft.signing.action === "set" ? draft.signing.key.trim() || null : null,
    clear_signing_secret: draft.signing.action === "remove",
    cooldown_secs: draft.minimumInterval,
    notes: draft.notes.trim() || null,
    confirmed: true,
  };
}

/** The preview of a draft or of a saved webhook. It sends nothing. */
export function webhookPreviewRequest(
  draft: WebhookDraft,
  eventKind: string,
  eventId: string | null,
): WebhookRuleDryRunRequest {
  return {
    name: draft.name.trim(),
    enabled: draft.enabled,
    expression: draftExpression(draft),
    target: draft.address.trim(),
    body_template: draft.template,
    cooldown_secs: draft.minimumInterval,
    notes: draft.notes.trim() || null,
    event_kind: eventKind.trim(),
    event_id: eventId?.trim() || null,
  };
}

/* Problems --------------------------------------------------------------------- */

export type WebhookProblems = Partial<
  Record<
    "address" | "key" | "minimumInterval" | "name" | "notes" | "template" | "when",
    string
  >
>;

const MAX_NAME = 128;
const MAX_ADDRESS = 512;
const MAX_KEY = 1_024;
const MAX_NOTES = 1_024;
const MAX_TEMPLATE = 4_096;
const MAX_INTERVAL = 2_592_000;

export function webhookProblems(
  draft: WebhookDraft,
  otherNames: ReadonlySet<string>,
): WebhookProblems {
  const problems: WebhookProblems = {};
  const put = (field: keyof WebhookProblems, problem: string | null) => {
    if (problem) problems[field] = problem;
  };
  put("name", labelProblem(draft.name, otherNames));
  put("when", filterProblem(draft));
  put("address", addressProblem(draft.address));
  if (draft.signing.action === "set") {
    put(
      "key",
      !draft.signing.key.trim()
        ? "Enter the new signing key"
        : tooLong(draft.signing.key.trim(), MAX_KEY),
    );
  }
  put("template", tooLong(draft.template, MAX_TEMPLATE));
  put("notes", tooLong(draft.notes.trim(), MAX_NOTES));
  put("minimumInterval", intervalProblem(draft.minimumInterval));
  return problems;
}

function filterProblem({ filter, limited }: WebhookDraft): string | null {
  switch (filter.topic) {
    case "alerts":
      if (!filter.starts && !filter.clears) {
        return "Choose when an alert is sent";
      }
      break;
    case "servers":
      if (filter.becomes.length === 0) return "Choose at least one change";
      break;
    case "schedules":
      if (filter.events.length === 0) return "Choose at least one event";
      break;
    case "custom":
      return expressionProblem(filter.text);
    default:
  }
  if (!limited) return null;
  return filter.servers.trim()
    ? expressionProblem(filter.servers)
    : "Choose the servers, or switch back to any server";
}

function expressionProblem(text: string): string | null {
  if (!text.trim()) return "Enter a condition";
  return (
    tooLong(text.trim(), 4_096) ?? searchProblem(parseSearchExpression(text).error)
  );
}

export function labelProblem(
  name: string,
  otherNames: ReadonlySet<string>,
): string | null {
  const label = name.trim();
  if (!label) return "Enter a name";
  return (
    tooLong(label, MAX_NAME) ??
    (otherNames.has(label) ? "This name is already used" : null)
  );
}

/**
 * The control plane only calls public https addresses. A console that runs
 * against a development setup may also use http on the same machine.
 */
export function addressProblem(address: string): string | null {
  const value = address.trim();
  if (!value) return "Enter the address messages are sent to";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "Enter a complete address, such as https://hooks.example.net/alerts";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return "The address must start with https://";
  }
  if (url.username || url.password) {
    return "Leave user name and password out of the address";
  }
  if (value.includes("#")) return "Leave out the part after #";
  return tooLong(value, MAX_ADDRESS);
}

export function intervalProblem(seconds: number | null): string | null {
  return seconds === null ||
    (Number.isInteger(seconds) && seconds >= 0 && seconds <= MAX_INTERVAL)
    ? null
    : "Enter a time up to 30 days";
}

export function tooLong(text: string, max: number): string | null {
  return new TextEncoder().encode(text).length > max
    ? `Use at most ${max.toLocaleString("en")} characters`
    : null;
}

/** "hooks.example.net" for lists; the full address is in the details. */
export function addressHost(address: string): string {
  try {
    return new URL(address).host;
  } catch {
    return address;
  }
}
