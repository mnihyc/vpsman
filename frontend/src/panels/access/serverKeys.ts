import { ApiResponseError } from "../../api";
import { errorText } from "../../errorText";
import type { AgentView, LifecycleOutcomeRecord } from "../../types";
import type { KeyLifecycleClientView } from "../../typesAccess";

export function isKeyHex(value: string): boolean {
  return /^[0-9a-fA-F]{64}$/.test(value.trim());
}

export function serverIdProblem(value: string): string | null {
  const id = value.trim();
  if (!id) return "Enter a server ID.";
  if (id.length > 120) return "Use at most 120 characters.";
  if (!/^[A-Za-z0-9._:-]+$/.test(id)) {
    return "Use letters, digits and . _ : - only.";
  }
  return null;
}

/** A server is locked out by its state or because its current key was retired. */
export function accessRevoked(
  client: Pick<KeyLifecycleClientView, "current_key_revoked" | "status">,
): boolean {
  return (
    client.current_key_revoked ||
    client.status.trim().toLowerCase() === "revoked"
  );
}

/** Why a key was retired, as entered or in words for the built-in reasons. */
export function retireReasonLabel(value: string | null | undefined): string {
  return readableReason(value, "Revoked by an operator");
}

/** Why a connection between an agent and the gateway ended. */
export function connectionEndLabel(value: string | null | undefined): string {
  return readableReason(value, "Not recorded");
}

const REASONS: Record<string, string> = {
  client_key_replaced: "Replaced by a new key",
  client_key_revoked: "The key was revoked",
  replaced_by_new_session: "Replaced by a newer connection",
  vps_deleted: "The server was deleted",
};

function readableReason(
  value: string | null | undefined,
  missing: string,
): string {
  const reason = value?.trim();
  if (!reason) return missing;
  return (
    REASONS[reason] ??
    reason
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .replace(/^./, (first) => first.toUpperCase())
  );
}

export type FollowUpProblem = { detail: string | null; text: string };

/**
 * The change itself is saved at this point. These are the steps after it that
 * did not work, in words, with what the control plane reported.
 */
export function followUpProblems(
  outcomes: LifecycleOutcomeRecord[],
): FollowUpProblem[] {
  return outcomes
    .filter((outcome) => outcome.status !== "completed")
    .map((outcome) => ({
      detail: outcome.error?.trim() || null,
      text: FOLLOW_UP_TEXT[outcome.operation] ?? "A step after it did not finish.",
    }));
}

const FOLLOW_UP_TEXT: Record<string, string> = {
  gateway_session_disconnect:
    "The gateway did not close the old connection, so it may stay open for a while. Check the gateway log.",
  job_terminal_reconciliation:
    "Jobs that were running on this server may still look unfinished. Check them under Jobs.",
};

/**
 * True once the agent has connected with its new key. Replacing a key clears
 * the process id the agent reports, so an old report cannot be mistaken for
 * the new connection.
 */
export function hasConnected(
  server: AgentView | undefined,
  /** Null for a new server, which has not connected before. */
  previousProcess: string | null,
): boolean {
  if (!server || server.status !== "online" || !server.last_seen_at) {
    return false;
  }
  const process = server.process_incarnation_id ?? null;
  return process !== null && process !== previousProcess;
}

/** What went wrong with adding a server or changing its key. */
export function serverKeyErrorText(failure: unknown): string {
  const known =
    failure instanceof ApiResponseError
      ? SERVER_KEY_ERRORS[failure.code]
      : undefined;
  return known ?? errorText(failure);
}

/** The field a rejected value belongs to, so the message can stand there. */
export function rejectedServerField(
  failure: unknown,
): "displayName" | "publicKeyHex" | "serverId" | "tags" | null {
  if (!(failure instanceof ApiResponseError)) return null;
  const { code } = failure;
  if (code.startsWith("client_id_") || code === "agent_identity_deactivated") {
    return "serverId";
  }
  if (code.startsWith("display_name_")) return "displayName";
  if (code.includes("tag")) return "tags";
  if (
    code === "client_public_key_invalid" ||
    code.startsWith("agent_identity_key_")
  ) {
    return "publicKeyHex";
  }
  return null;
}

const SERVER_KEY_ERRORS: Record<string, string> = {
  agent_identity_deactivated:
    "This ID belonged to a server that was deleted and cannot be used again.",
  agent_identity_key_already_registered:
    "Another server already uses this key. Every server needs its own.",
  agent_identity_key_revoked:
    "This key was retired and cannot be used again. Use a new one.",
  agent_identity_key_unchanged:
    "The server already uses this key. Use a new one.",
  client_id_already_registered: "Another server already has this ID.",
  client_id_invalid: "Use letters, digits and . _ : - only.",
  client_not_found_or_no_key: "This server no longer exists. Refresh the list.",
  client_public_key_invalid: "This is not a public key of 64 characters.",
  client_public_key_not_found:
    "This server has no key any more. Refresh the list.",
  display_name_already_exists: "Another server already has this name.",
  display_name_invalid: "Use at most 160 characters.",
  reserved_inner_tag_selector:
    "Tags cannot start with id: or name:, these words have a special meaning.",
  tag_invalid: "One of the tags has a character that is not allowed.",
  tag_too_long: "A tag can have at most 64 characters.",
  too_many_tags: "Use at most 32 tags.",
};
