import { ApiResponseError } from "../../api";
import { errorText } from "../../errorText";

/** The part of a form a refused request is about. */
export type ErrorField =
  | "address"
  | "condition"
  | "message"
  | "name"
  | "secret"
  | "servers";

type KnownError = {
  field?: ErrorField;
  /** Adds what the control plane found, such as the position of a mistake. */
  withDetail?: boolean;
  text: string;
};

const ALERT_CHANGED =
  "Someone changed this alert a moment ago, so nothing was done. The list is up to date again, please retry";
const ALERT_OVER =
  "This alert has ended or started again meanwhile, so nothing was done";
const LIST_CHANGED =
  "One of these was changed meanwhile, so nothing was done. Check the list and try again";
const MESSAGES_CHANGED =
  "The messages changed while you were reading them. Check them again";
const LOG_CHANGED = "The log changed meanwhile. Check again before deleting";
const NOT_CHANGED =
  "The control plane could not do this, so nothing was changed. Try again";
const NAME_TAKEN: KnownError = {
  field: "name",
  text: "This name is already used",
};
const CHECKS_CHANGED: KnownError = {
  text: "Someone else changed the checks of this rule. Open it again",
};
/** What the control plane says about an address, in the words of the form. */
const FOUND: Record<string, string> = {
  "webhook target host is reserved or non-public": "it is not public",
  "webhook target must use https; local http requires explicit development opt-in":
    "it must start with https://",
};
const ADDRESS_REFUSED: KnownError = {
  field: "address",
  text: "This address cannot be used",
  withDetail: true,
};

const KNOWN: Record<string, KnownError> = {
  fleet_alert_already_resolved: { text: ALERT_OVER },
  fleet_alert_condition_not_operator_resolvable: {
    text: "This problem clears by itself. Acknowledge or mute it instead",
  },
  fleet_alert_not_found: { text: "This alert no longer exists" },
  fleet_alert_notification_channel_bulk_review_stale: { text: LIST_CHANGED },
  fleet_alert_notification_channel_bulk_snapshot_stale: { text: LIST_CHANGED },
  fleet_alert_notification_channel_bulk_state_stale: { text: LIST_CHANGED },
  fleet_alert_notification_channel_delete_review_stale: { text: LIST_CHANGED },
  fleet_alert_notification_channel_mutation_failed: { text: NOT_CHANGED },
  fleet_alert_notification_channel_name_conflict: NAME_TAKEN,
  fleet_alert_notification_channel_not_found: {
    text: "This destination no longer exists",
  },
  fleet_alert_notification_dispatch_channel_limit_exceeded: {
    text: "Too many destinations are on. Turn some off and send again",
  },
  fleet_alert_notification_dispatch_preview_hash_mismatch: {
    text: MESSAGES_CHANGED,
  },
  fleet_alert_notification_process_preview_hash_mismatch: {
    text: MESSAGES_CHANGED,
  },
  fleet_alert_notification_target_invalid: ADDRESS_REFUSED,
  fleet_alert_policy_bulk_review_stale: { text: LIST_CHANGED },
  fleet_alert_policy_bulk_snapshot_stale: { text: LIST_CHANGED },
  fleet_alert_policy_bulk_state_stale: { text: LIST_CHANGED },
  fleet_alert_policy_condition_invalid: {
    field: "condition",
    text: "This condition cannot be used",
    withDetail: true,
  },
  fleet_alert_policy_delete_review_stale: { text: LIST_CHANGED },
  fleet_alert_policy_mutation_failed: {
    text: "The rule change could not be confirmed. Refresh the list before trying again",
  },
  fleet_alert_policy_name_conflict: NAME_TAKEN,
  fleet_alert_policy_not_found: { text: "This rule no longer exists" },
  fleet_alert_policy_preview_hash_mismatch: {
    text: "The rule now covers other servers than a moment ago. Check it again, then save",
  },
  fleet_alert_policy_rule_id_conflict: CHECKS_CHANGED,
  fleet_alert_policy_rule_identity_conflict: CHECKS_CHANGED,
  fleet_alert_policy_selector_invalid: {
    field: "servers",
    text: "These servers cannot be selected",
    withDetail: true,
  },
  fleet_alert_policy_traffic_selector_invalid: {
    text: "These interfaces cannot be used. Choose them again",
  },
  fleet_alert_policy_traffic_selector_requires_traffic_metric: {
    text: "Interfaces can only be chosen for traffic",
  },
  fleet_alert_resolution_snapshot_stale: { text: ALERT_OVER },
  fleet_alert_state_snapshot_stale: { text: ALERT_CHANGED },
  vps_rule_selector_scope_required: {
    field: "servers",
    text: "Choosing servers by traffic or billing settings needs the permission “Configuration”",
  },
  webhook_delivery_rotation_changed_during_confirmation: { text: LOG_CHANGED },
  webhook_delivery_rotation_confirmation_stale: { text: LOG_CHANGED },
  webhook_delivery_rotation_preview_hash_mismatch: { text: LOG_CHANGED },
  webhook_rule_bulk_review_stale: { text: LIST_CHANGED },
  webhook_rule_bulk_snapshot_stale: { text: LIST_CHANGED },
  webhook_rule_bulk_state_stale: { text: LIST_CHANGED },
  webhook_rule_delete_review_stale: { text: LIST_CHANGED },
  webhook_rule_delivery_preview_hash_mismatch: { text: MESSAGES_CHANGED },
  webhook_rule_dispatch_preview_hash_mismatch: { text: MESSAGES_CHANGED },
  webhook_rule_expression_invalid: {
    field: "condition",
    text: "This condition cannot be used",
    withDetail: true,
  },
  webhook_rule_name_conflict: NAME_TAKEN,
  webhook_rule_not_found: { text: "This webhook no longer exists" },
  webhook_rule_output_event_required: {
    field: "message",
    text: "Job output in the message can only be tested with a real job event",
  },
  webhook_rule_preview_event_not_found: {
    text: "This event is no longer stored. Choose another one",
  },
  webhook_rule_process_preview_hash_mismatch: { text: MESSAGES_CHANGED },
  webhook_rule_signing_secret_invalid: {
    field: "secret",
    text: "Use a signing key of at most 1,024 characters",
  },
  webhook_rule_target_invalid: ADDRESS_REFUSED,
  webhook_rule_template_invalid: {
    field: "message",
    text: "The message text has a mistake",
    withDetail: true,
  },
};

/** One plain sentence: what happened and what to do. */
export function alertErrorText(error: unknown): string {
  const known = knownError(error);
  if (!known) return errorText(error);
  const detail = known.withDetail && (error as ApiResponseError).detail?.trim();
  return detail ? `${known.text}: ${FOUND[detail] ?? detail}` : `${known.text}.`;
}

/** The same for a problem that arrives as text, such as "some_code: detail". */
export function alertProblemText(problem: string): string {
  const [, code, detail] = /^([a-z][a-z0-9_]+)(?::\s*(.*))?$/s.exec(problem) ?? [];
  const known = code ? KNOWN[code] : undefined;
  if (known) {
    return known.withDetail && detail ? `${known.text}: ${detail}` : known.text;
  }
  return detail || problem.replace(/_/g, " ");
}

/** Where in the form to show it, when it is about one field. */
export function alertErrorField(error: unknown): ErrorField | null {
  return knownError(error)?.field ?? null;
}

function knownError(error: unknown): KnownError | null {
  if (!(error instanceof ApiResponseError)) return null;
  // Some codes carry a value: "webhook_rule_not_found:<id>".
  return KNOWN[error.code] ?? KNOWN[error.code.split(":")[0]] ?? null;
}
