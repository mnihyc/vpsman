import type {
  FleetAlertNotificationDeliveryRecord,
  FleetAlertNotificationDispatchRequest,
  FleetAlertNotificationProcessRequest,
  WebhookRuleDeliveryRecord,
  WebhookRuleDispatchRequest,
  WebhookRuleProcessRequest,
} from "../../types";

/**
 * Sending to an outside address always happens in two steps: a preview that
 * sends nothing, then the same request with the hash of what was shown. These
 * functions build both, so that nothing else can be sent than was reviewed.
 */

/** One review covers this many alerts or messages. */
export const SEND_LIMIT = 50;

type Reviewed = { review_preview_hash?: string | null };

/** Every row of one preview carries the same hash; anything else is refused. */
export function reviewHash(rows: readonly Reviewed[]): string {
  const hashes = new Set(
    rows.map((row) => row.review_preview_hash?.trim()).filter(Boolean),
  );
  const [hash] = hashes;
  if (hashes.size !== 1 || !hash) {
    throw new Error("The preview is incomplete. Check again.");
  }
  return hash;
}

/** The control plane names an event that has no id yet; confirm that one. */
export function reviewEventId(
  rows: ReadonlyArray<{ event_id?: string | null }>,
): string {
  const ids = new Set(rows.map((row) => row.event_id?.trim()).filter(Boolean));
  const [id] = ids;
  if (ids.size !== 1 || !id) {
    throw new Error("The preview is incomplete. Check again.");
  }
  return id;
}

/* Test message of one webhook ----------------------------------------------------- */

export function testSendPreview(
  webhookId: string,
  eventKind: string,
  eventId: string | null,
): WebhookRuleDispatchRequest {
  return {
    rule_id: webhookId,
    event_kind: eventKind.trim(),
    event_id: eventId?.trim() || null,
    limit: SEND_LIMIT,
    dry_run: true,
    confirmed: false,
  };
}

export function testSendRequest(
  preview: WebhookRuleDispatchRequest,
  rows: readonly WebhookRuleDeliveryRecord[],
): WebhookRuleDispatchRequest {
  return {
    ...preview,
    event_id: preview.event_id || reviewEventId(rows),
    dry_run: false,
    confirmed: true,
    preview_hash: reviewHash(rows),
  };
}

/* Alerts to destinations -------------------------------------------------------------- */

export type SendChoice = {
  category: string;
  clientId: string;
  includeMuted: boolean;
  severity: string;
};

/** Only what was chosen is sent along; no choice means every current alert. */
export function sendPreview(
  choice: SendChoice,
): FleetAlertNotificationDispatchRequest {
  return {
    limit: SEND_LIMIT,
    ...(choice.clientId ? { client_id: choice.clientId } : {}),
    ...(choice.severity ? { severity: choice.severity } : {}),
    ...(choice.category ? { category: choice.category } : {}),
    ...(choice.includeMuted ? { include_muted: true } : {}),
    dry_run: true,
    confirmed: false,
  };
}

export function sendRequest(
  preview: FleetAlertNotificationDispatchRequest,
  rows: readonly FleetAlertNotificationDeliveryRecord[],
): FleetAlertNotificationDispatchRequest {
  return {
    ...preview,
    dry_run: false,
    confirmed: true,
    preview_hash: reviewHash(rows),
  };
}

/* Waiting and failed messages ------------------------------------------------------------ */

type ProcessRequest = FleetAlertNotificationProcessRequest &
  WebhookRuleProcessRequest;

export function processPreview(status: "failed" | "queued"): ProcessRequest {
  return { limit: SEND_LIMIT, status, dry_run: true, confirmed: false };
}

export function processRequest(
  preview: ProcessRequest,
  rows: readonly Reviewed[],
): ProcessRequest {
  return {
    ...preview,
    dry_run: false,
    confirmed: true,
    preview_hash: reviewHash(rows),
  };
}

/* What came of it ----------------------------------------------------------------------------- */

export type SendResult = {
  /** Nothing was sent, or something still needs a look. */
  attention: boolean;
  sentence: string;
};

/** Alerts that went to a destination a short while ago are left out silently. */
export function sentResult(reviewed: number, sent: number): SendResult {
  const skipped = reviewed - sent;
  if (sent === 0) {
    return {
      attention: true,
      sentence:
        "Nothing was sent. These alerts already went to these destinations a short while ago.",
    };
  }
  return {
    attention: false,
    sentence:
      skipped > 0
        ? `${messages(sent)} on the way. ${skipped} left out because the same alert was sent there a short while ago.`
        : `${messages(sent)} on the way.`,
  };
}

export function processedResult(
  rows: ReadonlyArray<{ process_outcome?: string | null; status: string }>,
): SendResult {
  const count = (matches: (row: (typeof rows)[number]) => boolean) =>
    rows.filter(matches).length;
  const busy = count((row) => row.process_outcome === "skipped_current_owner");
  const own = rows.filter((row) => row.process_outcome !== "skipped_current_owner");
  const of = (...states: string[]) =>
    own.filter((row) => states.includes(row.status)).length;
  const failed = of("failed", "permanently_failed");
  const canceled = of("canceled_disabled");
  const parts = (
    [
      [of("delivered"), "delivered"],
      [failed, "failed again"],
      [canceled, "canceled"],
      [busy, "already being sent"],
    ] as const
  )
    .filter(([number]) => number > 0)
    .map(([number, what], index) =>
      index === 0
        ? `${number} ${number === 1 ? "message" : "messages"} ${what}`
        : `${number} ${what}`,
    );
  return {
    attention: failed > 0 || rows.length === 0,
    sentence:
      parts.length > 0 ? `${parts.join(", ")}.` : "There was nothing to send.",
  };
}

function messages(count: number): string {
  return count === 1 ? "1 message is" : `${count} messages are`;
}
