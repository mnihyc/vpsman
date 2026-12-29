import type { AuditLogRecord, JsonValue } from "./types";
import { isJsonObject } from "./utils";

/**
 * Reads single facts of an activity log entry. Only the entry's own fields
 * count: a value nested somewhere deeper may belong to something else, so it
 * is never picked up from there.
 */

export function auditValue(
  audit: Pick<AuditLogRecord, "metadata">,
  key: string,
): JsonValue | undefined {
  const { metadata } = audit;
  if (!isJsonObject(metadata)) return undefined;
  if (key in metadata) return metadata[key];
  // Older monitoring entries keep their facts one level down.
  if (
    metadata.component === "monitoring-controller" &&
    isJsonObject(metadata.details) &&
    key in metadata.details
  ) {
    return metadata.details[key];
  }
  return undefined;
}

/** A text, or a yes/no written as text. */
export function auditText(
  audit: Pick<AuditLogRecord, "metadata">,
  key: string,
): string | null {
  const value = auditValue(audit, key);
  if (typeof value === "boolean") return String(value);
  return typeof value === "string" ? value.trim() || null : null;
}

/** The first of several names for the same fact that is recorded. */
export function auditTexts(
  audit: Pick<AuditLogRecord, "metadata">,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const text = auditText(audit, key);
    if (text) return text;
  }
  return null;
}

export function auditNumber(
  audit: Pick<AuditLogRecord, "metadata">,
  key: string,
): number | null {
  const value = auditValue(audit, key);
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

export function auditList(
  audit: Pick<AuditLogRecord, "metadata">,
  key: string,
): string[] {
  const value = auditValue(audit, key);
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) =>
    typeof entry === "string" && entry.trim() ? [entry.trim()] : [],
  );
}

/** Every server an entry names, from its target and its own fields. */
export function auditClientIds(audit: AuditLogRecord): string[] {
  const ids = new Set<string>();
  if (audit.target.startsWith("client:")) {
    const id = audit.target.slice("client:".length).trim();
    if (id) ids.add(id);
  }
  for (const key of [
    "client_id",
    "left_client_id",
    "peer_client_id",
    "right_client_id",
    "source_client_id",
    "target_client_id",
  ]) {
    const value = auditValue(audit, key);
    if (typeof value === "string" && value.trim()) ids.add(value.trim());
  }
  for (const key of [
    "client_ids",
    "target_client_ids",
    // A schedule that ran, and one that was set off by an alert.
    "materialized_targets",
    "effective_target_client_ids",
  ]) {
    for (const id of auditList(audit, key)) ids.add(id);
  }
  return [...ids];
}

const ACRONYMS = new Set([
  "api",
  "cpu",
  "id",
  "ip",
  "ospf",
  "ssh",
  "tls",
  "uuid",
]);

/** "suite_config.update_failed" to "Suite config update failed". */
export function readableCode(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[._:/-]+|\s+/)
    .filter(Boolean)
    .map((part, index) => {
      const lower = part.toLowerCase();
      if (ACRONYMS.has(lower)) return lower.toUpperCase();
      return index === 0
        ? `${part.charAt(0).toUpperCase()}${part.slice(1).toLowerCase()}`
        : lower;
    })
    .join(" ");
}
