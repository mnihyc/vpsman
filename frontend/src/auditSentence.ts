import { JOB_COMMAND_TYPE_BY_OPERATION_TYPE } from "./generated/protocolContracts";
import { jobTypeLabel } from "./jobLabels";
import { historyKind } from "./panels/activity/historyKinds";
import type { AuditLogRecord } from "./types";
import {
  auditClientIds,
  auditList,
  auditNumber,
  auditText,
  auditTexts,
  auditValue,
  readableCode,
} from "./auditMetadata";
import { isJsonObject } from "./utils";

/** Turns the ids in the log into names people know. Null: nothing knows it. */
export type AuditNames = {
  /** By the target of an entry, such as "tunnel_plan:664a…". */
  object: (target: string) => string | null;
  person: (operatorId: string) => string | null;
  server: (clientId: string) => string;
  sessionOwner: (sessionId: string) => string | null;
};

const IDS_ONLY: AuditNames = {
  object: () => null,
  person: () => null,
  server: (clientId) => clientId,
  sessionOwner: () => null,
};

/**
 * What one entry of the activity log says, as a sentence without the person:
 * "Revoked the key of edge-01". An entry this console does not know is shown
 * by its own name.
 */
export function auditSentence(
  audit: AuditLogRecord,
  names: AuditNames = IDS_ONLY,
): string {
  const known = SENTENCES[audit.action];
  if (typeof known === "function") return known(audit, names);
  if (known) return fill(known, audit, names);
  return `${readableCode(audit.action)}${unknownTarget(audit, names)}`;
}

/** "edge-01", "edge-01 and core-02", "104 servers". Null: none recorded. */
export function auditServers(
  audit: AuditLogRecord,
  names: AuditNames = IDS_ONLY,
): string | null {
  return serverList(
    auditClientIds(audit),
    auditNumber(audit, "target_count"),
    names,
  );
}

export function serverList(
  clientIds: readonly string[],
  count: number | null,
  names: AuditNames,
): string | null {
  const total = Math.max(clientIds.length, count ?? 0);
  if (total === 0) return null;
  if (total === 1 && clientIds.length === 1) return names.server(clientIds[0]);
  if (total === 2 && clientIds.length === 2) {
    return `${names.server(clientIds[0])} and ${names.server(clientIds[1])}`;
  }
  return `${total} ${total === 1 ? "server" : "servers"}`;
}

type Sentence = string | ((audit: AuditLogRecord, names: AuditNames) => string);

/**
 * {name} is the object's own name, {server} the servers it is about and
 * {operator} the account that was changed.
 */
const SENTENCES: Record<string, Sentence> = {
  "agent.alias_updated": (audit, names) => {
    const before = auditText(audit, "old_display_name");
    const after = auditText(audit, "new_display_name");
    return before && after
      ? `Renamed ${before} to ${after}`
      : fill("Renamed {server}", audit, names);
  },
  "agent.deleted": "Deleted the server {server}",
  "agent.status_disconnected": "{server} lost its connection",
  "agent.status_offline": "{server} went offline",
  "agent.status_online": "{server} came online",
  "agent.status_revoked": "{server} was locked out",
  "agent.suspended": "Suspended {server}",
  "agent.unsuspended": "Lifted the suspension of {server}",
  "agent_identity.upserted": (audit, names) =>
    fill(
      auditFlag(audit, "replace_existing_key")
        ? "Assigned a new key to {server}"
        : "Added the server {server}",
      audit,
      names,
    ),
  "agent_update.activation_completed": "Agent update finished on {server}",
  "agent_update.activation_failed": "Agent update failed on {server}",
  "agent_update.heartbeat_observed": "Updated agent reported from {server}",
  "agent_update.release_recorded": (audit) => {
    const version = auditTexts(audit, ["version", "name"]);
    return version
      ? `Registered the agent release ${version}`
      : "Registered an agent release";
  },
  "agent_update.rollback_completed": "Agent rolled back on {server}",
  "agent_update.rollback_failed": "Agent rollback failed on {server}",
  "backup.artifact_metadata_recorded": "Stored a backup of {server}",
  "backup.execution_canceled": "Backup of {server} was stopped",
  "backup.execution_failed": "Backup of {server} failed",
  "backup.rejected_authorization_required": "Backup of {server} was refused",
  "backup.requested_metadata_only": "Requested a backup of {server}",
  "backup_policy.retention_actor_authority_revoked":
    "Stopped cleaning up old backups, because the owner lost the permission",
  "backup_policy.retention_pruned": (audit) => {
    const result = auditText(audit,"result");
    if (auditValue(audit,"dry_run") === true || result === "previewed") return "Previewed backup cleanup";
    if (result === "partial") return "Backup cleanup needs attention";
    if (result === "queued") return "Queued old backups for cleanup";
    if (auditValue(audit,"metadata_only") === true || auditValue(audit,"metadata_only_requested") === true) return "Removed old backup records";
    // Before the separate completion event, workers reported their scan
    // before object removal. Do not invent a successful deletion.
    if (auditValue(audit,"object_delete_requested") === true && !auditNumber(audit,"pruned_rows")) return "Requested cleanup of old backups";
    return "Ran backup cleanup";
  },
  "backup_policy.artifact_removed":"Removed an old backup of {server}",
  "backup_policy.upserted": "Saved the backup plan {name}",
  "client_key.revoked": "Revoked the key of {server}",
  "command_template.deleted": "Deleted the saved command {name}",
  "command_template.upserted": "Saved the command {name}",
  "configuration_preset.created": "Created the preset {name}",
  "configuration_preset.deleted": "Deleted the preset {name}",
  "configuration_preset.updated": "Changed the preset {name}",
  "configuration_source_override.applied": "Assigned a preset to {server}",
  "fleet.alert_notification_channel_deleted": "Deleted the destination {name}",
  "fleet.alert_notification_channel_upserted": "Saved the destination {name}",
  "fleet.alert_notification_deliveries_processed": "Sent waiting notifications",
  "fleet.alert_notification_deliveries_pruned": "Removed old notifications",
  "fleet.alert_notification_deliveries_worker_processed":
    "Sent waiting notifications",
  "fleet.alert_notifications_dispatched": "Queued alert notifications",
  "fleet.alert_policy_deleted": "Deleted the alert rule {name}",
  "fleet.alert_policy_evidence_skipped":
    "An alert rule left out a measurement",
  "fleet.alert_policy_upserted": "Saved the alert rule {name}",
  "fleet.alert_state_updated": (audit) =>
    ALERT_ACTIONS[auditText(audit, "batch_action") ?? ""] ??
    "Changed the state of an alert",
  "fleet.vps_rules_updated": (audit, names) => {
    const count = auditNumber(audit, "matched_vps_count");
    return count === null
      ? "Changed traffic and billing rules"
      : `Changed traffic and billing rules of ${serverList([], count, names) ?? "no servers"}`;
  },
  "fleet_alert.lifecycle_resolved": "Resolved an alert",
  "history_retention.policy_updated": (audit) =>
    `Changed the retention of ${historyName(audit)}`,
  "history_retention.pruned": (audit) => `Cleaned up ${historyName(audit)}`,
  "job.approval_approved": "Approved a job",
  "job.approval_rejected": "Rejected a job",
  "job.approval_requested": "Asked for approval of a job",
  "job.cancel_requested": "Stopped a job",
  "job.dispatch_requested": (audit, names) =>
    jobSentence(requestedJobType(audit), auditServers(audit, names)),
  "job.failed": "Tried to start a job on {server}",
  "job.output_conflict_ignored": "Ignored a second answer from {server}",
  "job.rejected": "Tried to start a job on {server}",
  "job.rollout_paused": "Paused a staged job",
  "job.rollout_resumed": "Continued a staged job",
  "job.skipped": "Tried to start a job without a server",
  "job.target_result": "Job result from {server}",
  "migration.linked_metadata_only": (audit, names) =>
    `Recorded that ${serverAt(audit, "target_client_id", names)} replaces ${serverAt(audit, "source_client_id", names)}`,
  "monitoring_share.created": "Shared the page {name}",
  "monitoring_share.definition_updated": "Changed the shared page {name}",
  "monitoring_share.extended": (audit, names) =>
    `Extended ${several(audit, names, "share_ids", SHARED_PAGES)}`,
  "monitoring_share.revoked": (audit, names) =>
    `Stopped sharing ${several(audit, names, "share_ids", PAGES)}`,
  "monitoring_share.targets_bulk_updated":
    "Updated the servers of shared pages",
  "monitoring_share.url_recovered": "Copied the link of the shared page {name}",
  "monitoring_share.visitor_opened": "Opened the shared page {name}",
  "network.ospf_jobs_staged": "Applied the routing cost of the tunnel {name}",
  "network.port_forward_rule_bulk_deleted": "Deleted port forwardings",
  "network.port_forward_rule_bulk_disabled": "Turned off port forwardings",
  "network.port_forward_rule_bulk_enabled": "Turned on port forwardings",
  "network.port_forward_rule_bulk_reapplied": "Applied port forwardings again",
  "network.port_forward_rule_created": "Created the port forwarding {name}",
  "network.port_forward_rule_deleted": "Deleted the port forwarding {name}",
  "network.port_forward_rule_forgotten":
    "Gave up on removing the port forwarding {name}",
  "network.port_forward_rule_updated": "Changed the port forwarding {name}",
  "network.tunnel_connection_assessed": "Rated the tunnel {name}",
  "network.tunnel_plan_created": "Created the tunnel {name}",
  "network.tunnel_plan_credentials_rotated": "Changed the keys of the tunnel {name}",
  "network.tunnel_plan_deleted": "Deleted the tunnel {name}",
  "network.tunnel_plan_disabled": "Turned off the tunnel {name}",
  "network.tunnel_plan_enabled": "Turned on the tunnel {name}",
  "network.tunnel_plan_evidence_cleared": (audit, names) =>
    `Cleared the measurements of ${several(audit, names, "plan_ids", TUNNELS)}`,
  "network.tunnel_plan_updated": "Changed the tunnel {name}",
  "network_adapter_definition.created": "Created the adapter {name}",
  "network_adapter_definition.deleted": "Deleted the adapter {name}",
  "network_adapter_definition.metadata_updated": "Renamed the adapter {name}",
  "network_adapter_definition.updated": "Changed the adapter {name}",
  "operator.created": "Added {operator} to the team",
  "operator.deleted": "Deleted the account {operator}",
  "operator.disabled": "Disabled the account {operator}",
  "operator.enabled": "Enabled the account {operator}",
  "operator.password_reset": "Reset the password of {operator}",
  "operator.preferences.updated": "Changed their preferences",
  "operator.totp_cleared": "Reset the two-step sign-in of {operator}",
  "operator.updated": "Changed the access of {operator}",
  "operator_auth.lockout_created": (audit) => {
    const what = auditText(audit, "scope_key");
    return `Blocked sign-ins${what ? ` for ${what}` : ""}, too many attempts`;
  },
  "operator_auth.login_failure": (audit) => `Failed sign-in${attemptedName(audit)}`,
  "operator_auth.login_success": "Signed in",
  "operator_auth.login_throttled": (audit) =>
    `Refused sign-in${attemptedName(audit)}, too many attempts`,
  "operator_session.logged_out": "Signed out",
  "operator_session.revoked": (audit, names) => {
    const session =
      auditText(audit, "revoked_operator_session_id") ?? targetId(audit.target);
    const owner = session && names.sessionOwner(session);
    return owner ? `Ended a session of ${owner}` : "Ended a session";
  },
  "operator_totp.disabled": "Turned off two-step sign-in",
  "operator_totp.enabled": "Turned on two-step sign-in",
  "operator_totp.setup": "Started to set up two-step sign-in",
  "ping_target.bulk_deleted": (audit, names) =>
    `Deleted ${several(audit, names, "target_ids", PING_TARGETS)}`,
  "ping_target.bulk_disabled": (audit, names) =>
    `Turned off ${several(audit, names, "target_ids", PING_TARGETS)}`,
  "ping_target.bulk_enabled": (audit, names) =>
    `Turned on ${several(audit, names, "target_ids", PING_TARGETS)}`,
  "ping_target.created": "Created the ping target {name}",
  "ping_target.deleted": "Deleted the ping target {name}",
  "ping_target.display_updated": "Changed how the ping target {name} is shown",
  "ping_target.primary_updated": "Changed the main ping target",
  "ping_target.targets_bulk_updated": "Updated the servers of ping targets",
  "ping_target.updated": "Changed the ping target {name}",
  "privilege.unlock": "Unlocked sensitive actions",
  "restore.planned_metadata_only": (audit, names) => {
    const source = auditText(audit, "source_client_id");
    const elsewhere =
      source !== null && source !== auditText(audit, "target_client_id");
    return `Prepared a restore${elsewhere ? ` of ${names.server(source)}` : ""} to ${serverAt(audit, "target_client_id", names)}`;
  },
  "restore.rejected_authorization_required": "Restore to {server} was refused",
  "runtime_config.client_override_replaced": "Changed the settings of {server}",
  "runtime_config.client_override_reset": "Reset the settings of {server}",
  "runtime_config_patch_generator.deleted": "Deleted the settings template {name}",
  "runtime_config_patch_generator.saved": "Saved the settings template {name}",
  "schedule.created": "Created the schedule {name}",
  "schedule.deferred": "Postponed the schedule {name}",
  "schedule.deleted": "Deleted the schedule {name}",
  "schedule.disabled": "Turned off the schedule {name}",
  "schedule.disabled_actor_authority_revoked":
    "Turned off the schedule {name}, because its owner lost the permission",
  "schedule.due_failed": "The schedule {name} could not start its job",
  "schedule.due_materialized": (audit, names) =>
    jobSentence(requestedJobType(audit), auditServers(audit, names)),
  "schedule.due_no_targets": "The schedule {name} had no server to run on",
  "schedule.enabled": "Turned on the schedule {name}",
  "schedule.event_actor_revoked":
    "The schedule {name} did not run, because its owner lost the permission",
  "schedule.event_config_failed": "The schedule {name} could not start its job",
  "schedule.event_definition_invalid":
    "Turned off the schedule {name}, because its settings are not valid",
  "schedule.event_dependency_failed":
    "The schedule {name} did not run, because its job for the alert had failed",
  "schedule.event_dispatched": "The schedule {name} started its job",
  "schedule.event_failed": "The schedule {name} could not start its job",
  "schedule.event_receipt_created": "An alert set off the schedule {name}",
  "schedule.targets_updated": "Updated the servers of the schedule {name}",
  "schedule.updated": "Changed the schedule {name}",
  "suite_config.update_failed": "Changing the control plane settings failed",
  "suite_config.update_requested": "Requested new control plane settings",
  "suite_config.updated": "Changed the control plane settings",
  "terminal.close": "Closed a terminal on {server}",
  "terminal.input": "Typed in a terminal on {server}",
  "terminal.open": "Opened a terminal on {server}",
  "terminal.resize": "Resized a terminal on {server}",
  "webhook.events_pruned": "Removed old webhook events",
  "webhook.rule_deliveries_processed": "Sent waiting webhooks",
  "webhook.rule_deliveries_pruned": "Removed old webhook deliveries",
  "webhook.rule_deliveries_queued": "Queued webhooks",
  "webhook.rule_deliveries_worker_processed": "Sent waiting webhooks",
  "webhook.rule_delivery_permanently_failed":
    "Gave up on a delivery of the webhook {name}",
  "webhook.rule_upserted": "Saved the webhook {name}",
  "webhook_rule.deleted": "Deleted the webhook {name}",
};

const ALERT_ACTIONS: Record<string, string> = {
  acknowledge: "Acknowledged an alert",
  clear: "Reopened an alert",
  escalate: "Escalated an alert",
  mute: "Muted an alert",
};

/** What the job of a request does. Null: the entry does not say. */
export function requestedJobType(audit: AuditLogRecord): string | null {
  const type = auditText(audit, "command_type");
  if (type) return type;
  // A replaced server is recorded together with a job, always its restore.
  if (auditText(audit, "migration_link_id")) return "restore";
  const types: Record<string, string> = JOB_COMMAND_TYPE_BY_OPERATION_TYPE;
  const operation = auditText(audit, "operation_type");
  return operation && (types[operation] ?? operation);
}

/** "Speed test on edge-01 and core-02". */
export function jobSentence(
  type: string | null,
  servers: string | null,
): string {
  return `${type ? jobTypeLabel(type) : "Job"}${servers ? ` on ${servers}` : ""}`;
}

type Noun = { kind: string; many: string; one: string };

const PAGES: Noun = { kind: "monitoring_share", many: "pages", one: "page" };
const SHARED_PAGES: Noun = {
  kind: "monitoring_share",
  many: "shared pages",
  one: "shared page",
};
const PING_TARGETS: Noun = {
  kind: "ping_target",
  many: "ping targets",
  one: "ping target",
};
const TUNNELS: Noun = { kind: "tunnel_plan", many: "tunnels", one: "tunnel" };

/** "the tunnel tokyo-paris", "3 tunnels": what one entry did to several. */
function several(
  audit: AuditLogRecord,
  names: AuditNames,
  key: string,
  { kind, many, one }: Noun,
): string {
  const ids = auditList(audit, key);
  if (ids.length > 1) return `${ids.length} ${many}`;
  const name = ids.length === 1 ? names.object(`${kind}:${ids[0]}`) : null;
  return name ? `the ${one} ${name}` : `a ${one}`;
}

function fill(
  template: string,
  audit: AuditLogRecord,
  names: AuditNames,
): string {
  const name = objectName(audit, names);
  const named =
    name === null
      ? // Without a name, "the schedule {name}" reads better as "a schedule".
        template.replace(/\b[Tt]he ([a-z -]+?) \{name\}/, (match, kind) => {
          const article = /^[aeiou]/.test(kind) ? "an" : "a";
          return `${match.startsWith("T") ? article.replace(/^a/, "A") : article} ${kind}`;
        })
      : template;
  const words: Record<string, string> = {
    name: name ?? "",
    operator: changedOperator(audit, names),
    server: auditServers(audit, names) ?? "a server",
  };
  // In one pass, because a name may itself contain braces or a "$&".
  return named.replace(/\{(\w+)\}/g, (_, key: string) => words[key]).trim();
}

/** The name of its object, as the entry itself records it. */
export function recordedName(audit: AuditLogRecord): string | null {
  const own = auditTexts(audit, [
    "name",
    "schedule_name",
    "rule_name",
    "plan_name",
  ]);
  if (own) return own;
  // Some keep the whole object, or what it was before and after.
  for (const key of ["policy", "after"]) {
    const part = auditValue(audit, key) ?? null;
    if (isJsonObject(part) && typeof part.name === "string") {
      return part.name.trim() || null;
    }
  }
  return null;
}

function objectName(audit: AuditLogRecord, names: AuditNames): string | null {
  const known = recordedName(audit) ?? names.object(audit.target);
  if (known) return known;
  const id = targetId(audit.target);
  if (id === "bulk") return null;
  return id && /^[0-9a-f]{8}-/i.test(id) ? id.slice(0, 8) : id;
}

function changedOperator(audit: AuditLogRecord, names: AuditNames): string {
  const id = targetId(audit.target);
  return (
    auditText(audit, "target_operator_username") ??
    (id && (names.person(id) ?? id.slice(0, 8))) ??
    "an operator"
  );
}

/** One of the servers of an entry that is about two. */
function serverAt(
  audit: AuditLogRecord,
  key: string,
  names: AuditNames,
): string {
  const id = auditText(audit, key);
  return id ? names.server(id) : "a server";
}

/** The part after the kind, e.g. of "schedule:5151…"; null for "vps_rules". */
function targetId(target: string): string | null {
  const separator = target.indexOf(":");
  return separator > 0 ? target.slice(separator + 1).trim() || null : null;
}

function attemptedName(audit: AuditLogRecord): string {
  const name = auditText(audit, "attempted_username");
  if (!name) return "";
  return name === "<empty>" ? " without a username" : ` as ${name}`;
}

function historyName(audit: AuditLogRecord): string {
  const domain = auditText(audit, "domain") ?? targetId(audit.target);
  return domain ? historyKind(domain).phrase : "stored history";
}

function auditFlag(audit: AuditLogRecord, key: string): boolean {
  return auditText(audit, key) === "true";
}

/** An entry this console has no sentence for still says what it is about. */
function unknownTarget(audit: AuditLogRecord, names: AuditNames): string {
  const servers = auditServers(audit, names);
  if (servers) return `, ${servers}`;
  const name = auditText(audit, "name");
  return name ? `, ${name}` : "";
}
