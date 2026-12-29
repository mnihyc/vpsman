import type { FileTransferOwnership, JobOperation, JobRolloutPolicy } from "./types";
import { clampJobMaxTimeoutSecs } from "./jobMaxTimeout";
import { FILE_BROWSER_ARCHIVE_LIMIT_BYTES } from "./fileBrowser";
import {
  DB_PRIVILEGE_INTENT_FIELDS,
  JOB_PRIVILEGE_INTENT_FIELDS,
  SCHEDULE_PRIVILEGE_INTENT_FIELDS,
} from "./generated/protocolContracts";

const encoder = new TextEncoder();
const SUPER_KEY_DOMAIN = "vpsman-super-key-v1";
const PRIVILEGE_ASSERTION_DOMAIN = "vpsman-gateway-privilege-assertion-v1";

export type EnteredPrivilegeMaterial = {
  superPassword: string;
  superSaltHex: string;
};

export type DerivedPrivilegeMaterial = {
  superKeyHex: string;
};

export type PrivilegeMaterial =
  | EnteredPrivilegeMaterial
  | DerivedPrivilegeMaterial;

export type BuiltJobPrivilege = {
  payloadHashHex: string;
  privilegeAssertion: PrivilegeAssertion;
};

export type PrivilegeAssertion = {
  nonce_hex: string;
  issued_unix: number;
  expires_unix: number;
  assertion_hex: string;
};

export type JobPrivilegeIntentInput = {
  selectorExpression: string;
  commandType: string;
  operationPayloadHash: string;
  rolloutPolicyHash?: string | null;
  resolvedTargets: string[];
  maxTimeoutSecs: number;
  forceUnprivileged: boolean;
  privileged: boolean;
};

export type SchedulePrivilegeIntentInput = {
  action: string;
  scheduleId?: string | null;
  definitionRevision?: number | null;
  name: string;
  commandType: string;
  operationPayloadHash: string;
  selectorExpression: string;
  resolvedTargets: string[];
  triggerKind: "cron" | "event";
  runOn: "triggered_only" | "all_at_once";
  cronExpr: string | null;
  timezone: string | null;
  eventExpression: string | null;
  enabled: boolean;
  catchUpPolicy: string | null;
  catchUpLimit: number | null;
  retryDelaySecs: number | null;
  maxFailures: number;
  maxTimeoutSecs?: number | null;
  deferredUntil?: string | null;
  deleted: boolean;
};

export type DbPrivilegeIntentInput = {
  action: string;
  target: string;
  selectorExpression?: string | null;
  resolvedTargets?: string[];
  confirmed: boolean;
  payloadHash?: string | null;
};

export type OperatorDbPayloadInput = {
  action: string;
  target: string;
  username?: string | null;
  role?: string | null;
  scopes?: string[];
  sessionRefreshTtlSecs?: number | null;
  status?: string | null;
  adminRiskAcknowledged: boolean;
};

export function parseCommandArgv(input: string): string[] {
  const argv: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaping = false;
  let tokenStarted = false;

  for (const char of input) {
    if (quote === "'") {
      if (char === "'") {
        quote = null;
      } else {
        current += char;
      }
      continue;
    }
    if (escaping) {
      if (char === "\n") {
        escaping = false;
        continue;
      }
      if (quote === '"' && !["$", "`", '"', "\\"].includes(char)) {
        current += `\\${char}`;
      } else {
        current += char;
      }
      tokenStarted = true;
      escaping = false;
      continue;
    }
    if (char === "\\") {
      escaping = true;
      continue;
    }
    if (quote === '"') {
      if (char === '"') {
        quote = null;
      } else {
        current += char;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      tokenStarted = true;
      continue;
    }
    if (/\s/.test(char)) {
      if (tokenStarted) {
        argv.push(current);
        current = "";
        tokenStarted = false;
      }
      continue;
    }
    current += char;
    tokenStarted = true;
  }

  if (escaping) {
    throw new Error("Trailing escape in command argv");
  }
  if (quote) {
    throw new Error("Unterminated quoted argument");
  }
  if (tokenStarted) {
    argv.push(current);
  }
  return argv;
}

export async function buildPrivilegeForJobOperation({
  clientIds,
  commandType,
  forceUnprivileged = false,
  operation,
  privileged = true,
  privilegeMaterial,
  selectorExpression,
  maxTimeoutSecs,
  rollout,
  ttlSecs = 300,
}: {
  clientIds: string[];
  commandType: string;
  forceUnprivileged?: boolean;
  operation: JobOperation;
  privileged?: boolean;
  privilegeMaterial: PrivilegeMaterial;
  selectorExpression: string;
  maxTimeoutSecs: number;
  rollout?: JobRolloutPolicy | null;
  ttlSecs?: number;
}): Promise<BuiltJobPrivilege> {
  if (clientIds.length === 0) {
    throw new Error("No resolved clients");
  }

  const payloadHashHex = await operationPayloadHashHex(operation);
  return buildPrivilegeForJobPayloadHash({
    clientIds,
    commandType,
    forceUnprivileged,
    payloadHashHex,
    privileged,
    privilegeMaterial,
    selectorExpression,
    maxTimeoutSecs,
    rollout,
    ttlSecs,
  });
}

export async function buildPrivilegeForJobPayloadHash({
  clientIds,
  commandType,
  forceUnprivileged = false,
  payloadHashHex,
  privileged = true,
  privilegeMaterial,
  selectorExpression,
  maxTimeoutSecs,
  rollout,
  ttlSecs = 300,
}: {
  clientIds: string[];
  commandType: string;
  forceUnprivileged?: boolean;
  payloadHashHex: string;
  privileged?: boolean;
  privilegeMaterial: PrivilegeMaterial;
  selectorExpression: string;
  maxTimeoutSecs: number;
  rollout?: JobRolloutPolicy | null;
  ttlSecs?: number;
}): Promise<BuiltJobPrivilege> {
  if (clientIds.length === 0) {
    throw new Error("No resolved clients");
  }
  const normalizedPayloadHashHex = normalizeSha256Hex(payloadHashHex);
  const intent = canonicalJobPrivilegeIntent({
    commandType,
    forceUnprivileged,
    operationPayloadHash: normalizedPayloadHashHex,
    privileged,
    resolvedTargets: clientIds,
    rolloutPolicyHash: await rolloutPolicyHashHex(rollout),
    selectorExpression,
    maxTimeoutSecs,
  });
  const privilegeAssertion = await buildPrivilegeAssertion({
    intent,
    privilegeMaterial,
    ttlSecs,
  });
  return {
    payloadHashHex: normalizedPayloadHashHex,
    privilegeAssertion,
  };
}

export async function deriveSuperKeyHex(
  superPassword: string,
  superSaltHex: string,
): Promise<string> {
  if (!superPassword) {
    throw new Error("Super password is required");
  }
  const salt = hexToBytes(superSaltHex);
  const keyMaterial = concatBytes([
    encoder.encode(SUPER_KEY_DOMAIN),
    u64Bytes(salt.length),
    salt,
    encoder.encode(superPassword),
  ]);
  const keyBytes = new Uint8Array(
    await cryptoProvider().subtle.digest("SHA-256", bufferSource(keyMaterial)),
  );
  return bytesToHex(keyBytes);
}

export async function derivePrivilegeMaterial(
  material: PrivilegeMaterial,
): Promise<DerivedPrivilegeMaterial> {
  if ("superKeyHex" in material) {
    return { superKeyHex: normalizeSha256Hex(material.superKeyHex) };
  }
  return {
    superKeyHex: await deriveSuperKeyHex(
      material.superPassword,
      material.superSaltHex,
    ),
  };
}

export async function operationPayloadHashHex(
  operation: JobOperation,
): Promise<string> {
  return sha256Hex(operationPayloadBytes(operation));
}

export async function alertEventArgvTemplateHashHex(
  template: readonly string[] | null | undefined,
): Promise<string> {
  // Match alert_event_argv_template_hash: authorize the stored template argv,
  // not a shell operation wrapper or a preview rendered for one lifecycle edge.
  return sha256Hex(encoder.encode(JSON.stringify(template ?? ["/bin/true"])));
}

export async function rolloutPolicyHashHex(
  rollout: JobRolloutPolicy | null | undefined,
): Promise<string | null> {
  if (!rollout) return null;
  const payload = ordered([
    ["canary_client_ids", [...rollout.canary_client_ids]],
    ["batch_size", rollout.batch_size],
    ["max_failures", rollout.max_failures],
    ["pause_after_canary", rollout.pause_after_canary],
    ["batch_delay_secs", rollout.batch_delay_secs],
  ]);
  return sha256Hex(encoder.encode(JSON.stringify(payload)));
}

export async function textPayloadHashHex(text: string): Promise<string> {
  return sha256Hex(encoder.encode(text));
}

export async function operatorDbPayloadHashHex(
  input: OperatorDbPayloadInput,
): Promise<string> {
  const payload = ordered([
    ["version", 1],
    ["action", input.action],
    ["target", input.target],
    ["username", input.username ? input.username.trim() : null],
    ["role", input.role ? input.role.trim() : null],
    [
      "scopes",
      Array.from(
        new Set(
          [...(input.scopes ?? [])]
            .map((scope) => scope.trim())
            .filter(Boolean),
        ),
      ).sort(),
    ],
    ["session_refresh_ttl_secs", input.sessionRefreshTtlSecs ?? null],
    ["status", input.status ? input.status.trim() : null],
    ["admin_risk_acknowledged", input.adminRiskAcknowledged],
  ]);
  return sha256Hex(encoder.encode(JSON.stringify(payload)));
}

export async function agentIdentityPayloadHashHex(input: {
  clientId: string;
  displayName: string | null;
  publicKeyHex: string;
  replaceExistingKey: boolean;
  tags: string[];
}): Promise<string> {
  const publicKey = hexToBytes(input.publicKeyHex);
  if (publicKey.length !== 32) {
    throw new Error("Agent public key must be 32 bytes");
  }
  const publicKeySha256Hex = await sha256Hex(publicKey);
  const tags = Array.from(
    new Set(input.tags.map((tag) => tag.trim()).filter(Boolean)),
  ).sort();
  const payload = [
    ["version", 1],
    ["client_id", input.clientId.trim()],
    ["public_key_sha256_hex", publicKeySha256Hex],
    ["display_name", input.displayName?.trim() || null],
    ["tags", tags],
    ["replace_existing_key", input.replaceExistingKey],
  ];
  return sha256Hex(encoder.encode(JSON.stringify(payload)));
}

export async function buildPrivilegeAssertion({
  intent,
  privilegeMaterial,
  ttlSecs = 300,
}: {
  intent: string;
  privilegeMaterial: PrivilegeMaterial;
  ttlSecs?: number;
}): Promise<PrivilegeAssertion> {
  const superKey = await deriveSuperHmacKey(privilegeMaterial);
  const intentHashHex = await sha256Hex(encoder.encode(intent));
  const issuedUnix = Math.floor(Date.now() / 1000);
  if (
    !Number.isFinite(ttlSecs) ||
    !Number.isInteger(ttlSecs) ||
    ttlSecs < 15 ||
    ttlSecs > 300
  ) {
    throw new Error("Privilege TTL must be between 15 and 300 seconds");
  }
  const expiresUnix = issuedUnix + ttlSecs;
  const nonce = randomBytes(16);
  const payload = concatBytes([
    encoder.encode(PRIVILEGE_ASSERTION_DOMAIN),
    encoder.encode(intentHashHex),
    nonce,
    u64Bytes(issuedUnix),
    u64Bytes(expiresUnix),
  ]);
  const assertionBytes = new Uint8Array(
    await cryptoProvider().subtle.sign("HMAC", superKey, bufferSource(payload)),
  );
  return {
    nonce_hex: bytesToHex(nonce),
    issued_unix: issuedUnix,
    expires_unix: expiresUnix,
    assertion_hex: bytesToHex(assertionBytes),
  };
}

export function canonicalJobPrivilegeIntent(
  input: JobPrivilegeIntentInput,
): string {
  const entries: Array<[string, JsonValue]> = [
    ["version", 1],
    ["action", "job.dispatch"],
    ["selector_expression", input.selectorExpression.trim()],
    ["command_type", input.commandType],
    ["operation_payload_hash", normalizeSha256Hex(input.operationPayloadHash)],
    [
      "rollout_policy_hash",
      input.rolloutPolicyHash
        ? normalizeSha256Hex(input.rolloutPolicyHash)
        : null,
    ],
    ["resolved_targets", [...input.resolvedTargets].sort()],
    ["max_timeout_secs", clampJobMaxTimeoutSecs(input.maxTimeoutSecs)],
    ["force_unprivileged", input.forceUnprivileged],
    ["privileged", input.privileged],
  ];
  assertGeneratedFieldOrder(
    "job privilege",
    entries,
    JOB_PRIVILEGE_INTENT_FIELDS,
  );
  return JSON.stringify(ordered(entries));
}

export function canonicalSchedulePrivilegeIntent(
  input: SchedulePrivilegeIntentInput,
): string {
  const entries: Array<[string, JsonValue | undefined]> = [
    ["version", 3],
    ["action", input.action],
    ["schedule_id", input.scheduleId ?? null],
    ["definition_revision", input.definitionRevision ?? null],
    ["name", input.name.trim()],
    ["command_type", input.commandType],
    ["operation_payload_hash", normalizeSha256Hex(input.operationPayloadHash)],
    ["selector_expression", input.selectorExpression.trim()],
    ["resolved_targets", [...input.resolvedTargets].sort()],
    ["trigger_kind", input.triggerKind],
    ["run_on", input.runOn],
    ["cron_expr", input.cronExpr?.trim() ?? null],
    ["timezone", input.timezone],
    ["event_expression", input.eventExpression?.trim() ?? null],
    ["enabled", input.enabled],
    ["catch_up_policy", input.catchUpPolicy],
    ["catch_up_limit", input.catchUpLimit],
    ["retry_delay_secs", input.retryDelaySecs],
    ["max_failures", input.maxFailures],
    ["max_timeout_secs", input.maxTimeoutSecs ?? undefined],
    ["deferred_until", input.deferredUntil ?? null],
    ["deleted", input.deleted],
  ];
  assertGeneratedFieldOrder(
    "schedule privilege",
    entries,
    SCHEDULE_PRIVILEGE_INTENT_FIELDS,
  );
  return JSON.stringify(ordered(entries));
}

export function canonicalDbPrivilegeIntent(
  input: DbPrivilegeIntentInput,
): string {
  const entries: Array<[string, JsonValue]> = [
    ["version", 1],
    ["action", input.action],
    ["target", input.target],
    [
      "selector_expression",
      input.selectorExpression ? input.selectorExpression.trim() : null,
    ],
    ["resolved_targets", [...(input.resolvedTargets ?? [])].sort()],
    ["confirmed", input.confirmed],
    [
      "payload_hash",
      input.payloadHash ? normalizeSha256Hex(input.payloadHash) : null,
    ],
  ];
  assertGeneratedFieldOrder(
    "db privilege",
    entries,
    DB_PRIVILEGE_INTENT_FIELDS,
  );
  return JSON.stringify(ordered(entries));
}

function operationPayloadBytes(operation: JobOperation): Uint8Array {
  return encoder.encode(canonicalOperationJson(operation));
}

export function canonicalOperationJson(operation: JobOperation): string {
  const canonical = canonicalJobOperation(operation);
  if (!("plan" in operation) || !operation.plan.ospf) {
    return JSON.stringify(canonical);
  }

  // The API serializes these fields as Rust f64, even when their values
  // are whole numbers. Preserve its numeric spelling for the signed bytes;
  // the operation sent to the API and all other fields remain unchanged.
  const ospf = operation.plan.ospf;
  const ospfJson = jsonObjectWithFields(ospf, {
    planned_latency_ms: rustF64Json(ospf.planned_latency_ms),
    planned_packet_loss_ratio: rustF64Json(ospf.planned_packet_loss_ratio),
    preference: rustF64Json(ospf.preference),
    left_cost_offset: rustF64Json(ospf.left_cost_offset),
    right_cost_offset: rustF64Json(ospf.right_cost_offset),
    left_cost_multiplier: rustF64Json(ospf.left_cost_multiplier),
    right_cost_multiplier: rustF64Json(ospf.right_cost_multiplier),
    policy: jsonObjectWithFields(ospf.policy, {
      latency_weight: rustF64Json(ospf.policy.latency_weight),
      loss_weight: rustF64Json(ospf.policy.loss_weight),
      bandwidth_weight: rustF64Json(ospf.policy.bandwidth_weight),
      preference_bias: rustF64Json(ospf.policy.preference_bias),
    }),
  });
  return jsonObjectWithFields(canonical as object, {
    plan: jsonObjectWithFields(operation.plan, { ospf: ospfJson }),
  });
}

function jsonObjectWithFields(value: object, fields: Record<string, string>): string {
  return `{${Object.entries(value)
    .filter(([, item]) => item !== undefined)
    .map(([key, item]) =>
      `${JSON.stringify(key)}:${Object.prototype.hasOwnProperty.call(fields, key) ? fields[key] : JSON.stringify(item)}`,
    )
    .join(",")}}`;
}

function rustF64Json(value: number): string {
  if (!Number.isFinite(value)) return "null";
  // JSON.stringify sends either signed zero as 0, which Rust receives as +0.0.
  if (value === 0) return "0.0";
  // serde_json uses scientific notation outside decimal exponents -5..15.
  // These are encoding boundaries, not limits on the configured OSPF values.
  if (Math.abs(value) < 1e-5 || Math.abs(value) >= 1e16) {
    return value.toExponential();
  }
  return `${value}${Number.isInteger(value) ? ".0" : ""}`;
}

type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

function canonicalJobOperation(operation: JobOperation): JsonValue {
  switch (operation.type) {
    case "shell":
      return ordered([
        ["type", operation.type],
        ["argv", operation.argv],
        ["pty", operation.pty],
      ]);
    case "shell_script":
      return ordered([
        ["type", operation.type],
        ["script", operation.script],
      ]);
    case "terminal_open":
      return ordered([
        ["type", operation.type],
        ["session_id", operation.session_id],
        ["argv", operation.argv],
        ["cwd", optional(operation.cwd)],
        ["user", optional(operation.user)],
        ["user_policy", operation.user_policy ?? "fail"],
        ["cols", operation.cols],
        ["rows", operation.rows],
        ["replay_from_seq", optional(operation.replay_from_seq)],
        ["idle_timeout_secs", operation.idle_timeout_secs ?? 3600],
        ["flow_window_bytes", operation.flow_window_bytes ?? 64 * 1024],
      ]);
    case "file_pull":
      return ordered([
        ["type", operation.type],
        ["path", operation.path],
        ["follow_symlinks", operation.follow_symlinks],
      ]);
    case "file_stat":
      return ordered([
        ["type", operation.type],
        ["path", operation.path],
      ]);
    case "config_read":
      return ordered([["type", operation.type]]);
    case "runtime_config_sync":
      return ordered([
        ["type", operation.type],
        ["desired_version", operation.desired_version],
        ["reason", operation.reason],
        ["config", operation.config],
      ]);
    case "agent_update":
      return ordered([
        ["type", operation.type],
        ["artifact_url", operation.artifact_url],
        ["sha256_hex", operation.sha256_hex],
      ]);
    case "agent_update_activate":
      return ordered([
        ["type", operation.type],
        ["staged_sha256_hex", operation.staged_sha256_hex],
        ["restart_agent", skipFalse(operation.restart_agent)],
      ]);
    case "agent_update_rollback":
      return ordered([
        ["type", operation.type],
        ["rollback_sha256_hex", optional(operation.rollback_sha256_hex)],
      ]);
    case "agent_update_check":
      return ordered([
        ["type", operation.type],
        ["version_url", optional(operation.version_url)],
        ["activate", operation.activate ?? true],
        ["restart_agent", operation.restart_agent ?? true],
      ]);
    case "agent_stop":
    case "agent_restart":
      return ordered([["type", operation.type]]);
    case "file_push":
      return ordered([
        ["type", operation.type],
        ["path", operation.path],
        ["mode", operation.mode],
        ["size_bytes", operation.size_bytes],
        ["sha256_hex", operation.sha256_hex],
        ["data_base64", operation.data_base64],
        ["existing_policy", skipDefault(operation.existing_policy, "skip")],
        ["owner", optional(operation.owner)],
        ["group", optional(operation.group)],
        ["uid", optional(operation.uid)],
        ["gid", optional(operation.gid)],
        ["ownership_policy", skipDefault(operation.ownership_policy, "fail")],
      ]);
    case "file_push_chunked":
      return ordered([
        ["type", operation.type],
        ["path", operation.path],
        ["mode", operation.mode],
        ["size_bytes", operation.size_bytes],
        ["sha256_hex", operation.sha256_hex],
        ["chunks", operation.chunks.map(canonicalFilePushChunk)],
        ["existing_policy", skipDefault(operation.existing_policy, "skip")],
        ["owner", optional(operation.owner)],
        ["group", optional(operation.group)],
        ["uid", optional(operation.uid)],
        ["gid", optional(operation.gid)],
        ["ownership_policy", skipDefault(operation.ownership_policy, "fail")],
      ]);
    case "file_transfer_start":
      return ordered([
        ["type", operation.type],
        ["session_id", operation.session_id],
        ["path", operation.path],
        ["mode", operation.mode],
        ["size_bytes", operation.size_bytes],
        ["sha256_hex", operation.sha256_hex],
        ["chunk_size_bytes", operation.chunk_size_bytes],
        ["rate_limit_kbps", operation.rate_limit_kbps],
        ["existing_policy", skipDefault(operation.existing_policy, "skip")],
        ["ownership", canonicalTransferOwnership(operation.ownership)],
        ["resume_token_hash", operation.resume_token_hash],
      ]);
    case "file_transfer_chunk":
      return ordered([
        ["type", operation.type],
        ["session_id", operation.session_id],
        ["offset", operation.offset],
        ["chunk", canonicalFilePushChunk(operation.chunk)],
        ["resume_token_hash", operation.resume_token_hash],
      ]);
    case "file_transfer_commit":
      return ordered([
        ["type", operation.type],
        ["session_id", operation.session_id],
        ["ownership", canonicalTransferOwnership(operation.ownership)],
        ["resume_token_hash", operation.resume_token_hash],
      ]);
    case "file_transfer_abort":
      return ordered([
        ["type", operation.type],
        ["session_id", operation.session_id],
        ["resume_token_hash", operation.resume_token_hash],
      ]);
    case "file_transfer_download_start":
      return ordered([
        ["type", operation.type],
        ["session_id", operation.session_id],
        ["path", operation.path],
        ["chunk_size_bytes", operation.chunk_size_bytes],
        ["rate_limit_kbps", operation.rate_limit_kbps],
        ["follow_symlinks", operation.follow_symlinks],
        ["resume_token_hash", operation.resume_token_hash],
      ]);
    case "file_transfer_download_chunk":
      return ordered([
        ["type", operation.type],
        ["session_id", operation.session_id],
        ["offset", operation.offset],
        ["max_bytes", operation.max_bytes],
        ["resume_token_hash", operation.resume_token_hash],
      ]);
    case "file_list_dir":
      return ordered([
        ["type", operation.type],
        ["path", operation.path],
        ["offset", operation.offset ?? 0],
        ["limit", operation.limit ?? 250],
        ["show_hidden", operation.show_hidden ?? false],
      ]);
    case "file_read_text":
      return ordered([
        ["type", operation.type],
        ["path", operation.path],
        ["max_bytes", operation.max_bytes ?? 1024 * 1024],
        ["follow_symlinks", skipFalse(operation.follow_symlinks)],
      ]);
    case "file_write_text":
      return ordered([
        ["type", operation.type],
        ["path", operation.path],
        ["mode", operation.mode],
        ["size_bytes", operation.size_bytes],
        ["sha256_hex", operation.sha256_hex],
        ["content_base64", operation.content_base64],
        ["expected_sha256_hex", optional(operation.expected_sha256_hex)],
        ["create", operation.create ?? false],
        ["policy", operation.policy ?? "fail"],
      ]);
    case "file_mkdir":
      return ordered([
        ["type", operation.type],
        ["path", operation.path],
        ["mode", operation.mode],
        ["recursive", operation.recursive ?? false],
        ["policy", operation.policy ?? "fail"],
      ]);
    case "file_rename":
      return ordered([
        ["type", operation.type],
        ["path", operation.path],
        ["new_path", operation.new_path],
        ["overwrite", operation.overwrite ?? false],
        ["policy", operation.policy ?? "fail"],
      ]);
    case "file_delete":
      return ordered([
        ["type", operation.type],
        ["path", operation.path],
        ["recursive", operation.recursive ?? false],
        ["policy", operation.policy ?? "fail"],
      ]);
    case "file_chmod":
      return ordered([
        ["type", operation.type],
        ["path", operation.path],
        ["mode", operation.mode],
        ["recursive", operation.recursive ?? false],
        ["follow_symlinks", skipFalse(operation.follow_symlinks)],
        ["policy", operation.policy ?? "fail"],
      ]);
    case "file_chown":
      return ordered([
        ["type", operation.type],
        ["path", operation.path],
        ["owner", optional(operation.owner)],
        ["group", optional(operation.group)],
        ["uid", optional(operation.uid)],
        ["gid", optional(operation.gid)],
        ["recursive", operation.recursive ?? false],
        ["ownership_policy", skipDefault(operation.ownership_policy, "fail")],
        ["policy", operation.policy ?? "fail"],
      ]);
    case "file_copy":
      return ordered([
        ["type", operation.type],
        ["path", operation.path],
        ["new_path", operation.new_path],
        ["overwrite", operation.overwrite ?? false],
        ["recursive", operation.recursive ?? false],
        ["follow_symlinks", skipFalse(operation.follow_symlinks)],
        ["policy", operation.policy ?? "fail"],
      ]);
    case "file_download":
      return ordered([
        ["type", operation.type],
        ["path", operation.path],
        ["max_bytes", operation.max_bytes ?? FILE_BROWSER_ARCHIVE_LIMIT_BYTES],
        ["follow_symlinks", skipFalse(operation.follow_symlinks)],
      ]);
    case "file_archive_tar":
      return ordered([
        ["type", operation.type],
        ["path", operation.path],
        ["max_bytes", operation.max_bytes ?? FILE_BROWSER_ARCHIVE_LIMIT_BYTES],
        ["follow_symlinks", skipFalse(operation.follow_symlinks)],
      ]);
    case "user_sessions":
      return ordered([["type", operation.type]]);
    case "process_list":
      return ordered([
        ["type", operation.type],
        ["limit", operation.limit],
      ]);
    case "storage_inventory":
      return ordered([
        ["type", operation.type],
        ["include_pseudo_mounts", operation.include_pseudo_mounts],
        ["limit", operation.limit],
      ]);
    case "process_start":
      return ordered([
        ["type", operation.type],
        ["name", operation.name],
        ["argv", operation.argv],
        ["cwd", operation.cwd ?? null],
        ["env", sortedRecord(operation.env)],
        ["policy", canonicalProcessPolicy(operation.policy)],
        ["limits", canonicalProcessLimits(operation.limits)],
      ]);
    case "process_stop":
    case "process_restart":
      return ordered([
        ["type", operation.type],
        ["name", operation.name],
      ]);
    case "process_status":
      return ordered([
        ["type", operation.type],
        ["name", operation.name ?? null],
      ]);
    case "process_logs":
      return ordered([
        ["type", operation.type],
        ["name", operation.name],
        ["max_bytes", operation.max_bytes],
      ]);
    case "service_inventory":
      return ordered([
        ["type", operation.type],
        ["expected_provider", optional(operation.expected_provider)],
        ["limit", operation.limit],
      ]);
    case "service_action":
      return ordered([
        ["type", operation.type],
        ["provider", operation.provider],
        ["service", operation.service],
        ["action", operation.action],
        ["expected_active_state", operation.expected_active_state],
        ["expected_enabled_state", operation.expected_enabled_state],
      ]);
    case "service_logs":
      return ordered([
        ["type", operation.type],
        ["provider", operation.provider],
        ["service", operation.service],
        ["max_lines", operation.max_lines],
      ]);
    case "package_update_plan":
      return ordered([
        ["type", operation.type],
        ["expected_provider", optional(operation.expected_provider)],
        ["refresh_metadata", operation.refresh_metadata],
      ]);
    case "package_update_batch":
      return ordered([
        ["type", operation.type],
        [
          "plans",
          operation.plans.map(({ client_id, provider, plan_hash }) => ({
            client_id,
            provider,
            plan_hash,
          })),
        ],
      ]);
    case "package_update_apply":
      return ordered([
        ["type", operation.type],
        ["provider", operation.provider],
        ["plan_hash", operation.plan_hash],
      ]);
    case "backup":
      return ordered([
        ["type", operation.type],
        ["paths", operation.paths],
        ["include_config", operation.include_config],
        ["follow_symlinks", operation.follow_symlinks],
        ["missing_path_policy", operation.missing_path_policy],
      ]);
    case "restore":
      return ordered([
        ["type", operation.type],
        ["source_backup_request_id", operation.source_backup_request_id],
        ["archive_transfer_session_id", operation.archive_transfer_session_id],
        ["paths", operation.paths],
        ["include_config", operation.include_config],
        ["destination_root", operation.destination_root ?? null],
        ["archive_path", optional(operation.archive_path)],
        ["archive_size_bytes", operation.archive_size_bytes ?? null],
        ["archive_sha256_hex", operation.archive_sha256_hex ?? null],
        ["dry_run", skipFalse(operation.dry_run)],
        [
          "post_restore_argv",
          operation.post_restore_argv?.length
            ? operation.post_restore_argv
            : undefined,
        ],
      ]);
    case "restore_rollback":
      return ordered([
        ["type", operation.type],
        ["source_restore_job_id", operation.source_restore_job_id],
        [
          "restored_files",
          operation.restored_files.map(canonicalRestoreRollbackFile),
        ],
      ]);
    case "network_status":
      return ordered([
        ["type", operation.type],
        ["plan_id", operation.plan_id],
        ["plan", operation.plan as JsonValue],
        ["side", operation.side],
        [
          "runtime_adapter",
          optional(operation.runtime_adapter as JsonValue | null | undefined),
        ],
      ]);
    case "network_interfaces":
      return ordered([["type", operation.type]]);
    case "network_traffic_import_vnstat":
      return ordered([
        ["type", operation.type],
        ["interfaces", operation.interfaces],
        ["start_unix", operation.start_unix],
      ]);
    case "network_probe":
      return ordered([
        ["type", operation.type],
        ["plan_id", operation.plan_id],
        ["plan", operation.plan as JsonValue],
        ["side", operation.side],
        ["count", operation.count],
        ["interval_ms", operation.interval_ms],
      ]);
    case "network_speed_test":
      return ordered([
        ["type", operation.type],
        ["plan_id", operation.plan_id],
        ["plan", operation.plan as JsonValue],
        ["server_side", operation.server_side],
        ["duration_secs", operation.duration_secs],
        ["max_bytes", operation.max_bytes],
        ["rate_limit_kbps", operation.rate_limit_kbps],
        ["port", operation.port],
        ["connect_timeout_ms", operation.connect_timeout_ms],
      ]);
    case "network_routing_status":
      return ordered([
        ["type", operation.type],
        ["plan_id", operation.plan_id],
        ["plan", operation.plan as JsonValue],
        ["side", operation.side],
        ["adapter", operation.adapter as unknown as JsonValue],
      ]);
    case "network_routing_apply":
      return ordered([
        ["type", operation.type],
        ["plan_id", operation.plan_id],
        ["plan", operation.plan as JsonValue],
        ["side", operation.side],
        ["adapter", operation.adapter as unknown as JsonValue],
        ["expected_current_cost", optional(operation.expected_current_cost)],
        ["desired_cost", operation.desired_cost],
      ]);
  }
}

function ordered(entries: Array<[string, JsonValue | undefined]>): JsonValue {
  const value: { [key: string]: JsonValue } = {};
  for (const [key, item] of entries) {
    if (item !== undefined) {
      value[key] = item;
    }
  }
  return value;
}

function assertGeneratedFieldOrder(
  label: string,
  entries: Array<[string, JsonValue | undefined]>,
  expected: readonly string[],
) {
  const actual = entries.map(([key]) => key);
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  ) {
    throw new Error(`${label} contract drift; run npm run generate:contracts`);
  }
}

function optional(value: JsonValue | null | undefined): JsonValue | undefined {
  return value === null || value === undefined ? undefined : value;
}

function skipFalse(value: boolean | undefined): boolean | undefined {
  return value ? true : undefined;
}

function skipDefault<T extends JsonValue>(
  value: T | null | undefined,
  defaultValue: T,
): T | undefined {
  const actual = value ?? defaultValue;
  return actual === defaultValue ? undefined : actual;
}

function canonicalTransferOwnership(value?: FileTransferOwnership): JsonValue | undefined {
  return value && ordered([
    ["owner", optional(value.owner)],
    ["group", optional(value.group)],
    ["policy", skipDefault(value.policy, "fail")],
  ]);
}

function canonicalFilePushChunk(chunk: {
  offset: number;
  size_bytes: number;
  sha256_hex: string;
  data_base64: string;
}): JsonValue {
  return ordered([
    ["offset", chunk.offset],
    ["size_bytes", chunk.size_bytes],
    ["sha256_hex", chunk.sha256_hex],
    ["data_base64", chunk.data_base64],
  ]);
}

function canonicalProcessPolicy(
  policy: Extract<JobOperation, { type: "process_start" }>["policy"],
): JsonValue | undefined {
  const restart = policy?.restart ?? "never";
  const restartMaxRetries = policy?.restart_max_retries ?? 0;
  const restartBackoffSecs = policy?.restart_backoff_secs ?? 5;
  const gracefulStopSecs = policy?.graceful_stop_secs ?? 5;
  if (
    restart === "never" &&
    restartMaxRetries === 0 &&
    restartBackoffSecs === 5 &&
    gracefulStopSecs === 5
  ) {
    return undefined;
  }
  return ordered([
    ["restart", restart],
    ["restart_max_retries", restartMaxRetries],
    ["restart_backoff_secs", restartBackoffSecs],
    ["graceful_stop_secs", gracefulStopSecs],
  ]);
}

function canonicalProcessLimits(
  limits: Extract<JobOperation, { type: "process_start" }>["limits"],
): JsonValue | undefined {
  const value = ordered([
    ["memory_max_bytes", optional(limits?.memory_max_bytes)],
    ["pids_max", optional(limits?.pids_max)],
    ["open_files_max", optional(limits?.open_files_max)],
    ["cpu_shares", optional(limits?.cpu_shares)],
    ["no_new_privileges", skipFalse(limits?.no_new_privileges)],
  ]) as { [key: string]: JsonValue };
  return Object.keys(value).length === 0 ? undefined : value;
}

function canonicalRestoreRollbackFile(
  file: Extract<
    JobOperation,
    { type: "restore_rollback" }
  >["restored_files"][number],
): JsonValue {
  return ordered([
    ["archive_path", file.archive_path],
    ["destination_path", file.destination_path],
    ["rollback_path", file.rollback_path ?? null],
    ["restored_size_bytes", file.restored_size_bytes],
    ["restored_sha256_hex", file.restored_sha256_hex],
  ]);
}

function sortedRecord(record: Record<string, string>): JsonValue {
  return Object.fromEntries(
    Object.entries(record).sort(([left], [right]) =>
      rustAsciiKeyCompare(left, right),
    ),
  );
}

function rustAsciiKeyCompare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

async function deriveSuperHmacKey(
  material: PrivilegeMaterial,
): Promise<CryptoKey> {
  const keyBytes = hexToBytes(
    (await derivePrivilegeMaterial(material)).superKeyHex,
  );
  return cryptoProvider().subtle.importKey(
    "raw",
    bufferSource(keyBytes),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

async function sha256Hex(payload: Uint8Array): Promise<string> {
  const hash = new Uint8Array(
    await cryptoProvider().subtle.digest("SHA-256", bufferSource(payload)),
  );
  return bytesToHex(hash);
}

export function normalizeHex(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (
    normalized.length === 0 ||
    normalized.length % 2 !== 0 ||
    /[^0-9a-f]/.test(normalized)
  ) {
    throw new Error("Invalid hex value");
  }
  return normalized;
}

function normalizeSha256Hex(value: string): string {
  const normalized = normalizeHex(value);
  if (normalized.length !== 64) {
    throw new Error("Payload hash must be a SHA-256 hex value");
  }
  return normalized;
}

function hexToBytes(value: string): Uint8Array {
  const normalized = normalizeHex(value);
  const bytes = new Uint8Array(normalized.length / 2);
  for (let index = 0; index < normalized.length; index += 2) {
    bytes[index / 2] = Number.parseInt(normalized.slice(index, index + 2), 16);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

function randomBytes(length: number): Uint8Array {
  return cryptoProvider().getRandomValues(new Uint8Array(length));
}

function u64Bytes(value: number): Uint8Array {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error("Invalid u64 value");
  }
  const bytes = new Uint8Array(8);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, Math.floor(value / 0x100000000), false);
  view.setUint32(4, value >>> 0, false);
  return bytes;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const totalLength = parts.reduce((total, part) => total + part.length, 0);
  const output = new Uint8Array(totalLength);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

function bufferSource(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

function cryptoProvider(): Crypto {
  if (!globalThis.crypto?.subtle) {
    throw new Error("WebCrypto is unavailable");
  }
  return globalThis.crypto;
}
