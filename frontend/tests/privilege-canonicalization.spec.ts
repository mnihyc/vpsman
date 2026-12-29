import { expect, test } from "@playwright/test";
import { createHash, createHmac } from "node:crypto";
import { PRIVILEGE_OPERATION_GOLDEN_VECTORS } from "../src/generated/protocolContracts";
import {
  alertEventArgvTemplateHashHex,
  agentIdentityPayloadHashHex,
  buildPrivilegeAssertion,
  buildPrivilegeForJobOperation,
  canonicalJobPrivilegeIntent,
  canonicalDbPrivilegeIntent,
  canonicalOperationJson,
  canonicalSchedulePrivilegeIntent,
  operationPayloadHashHex,
  parseCommandArgv,
  rolloutPolicyHashHex,
  textPayloadHashHex,
  type PrivilegeAssertion,
  type SchedulePrivilegeIntentInput,
} from "../src/privilege";
import type { JobOperation } from "../src/types";

function assertionHexForIntent(
  intent: string,
  assertion: PrivilegeAssertion,
  superKeyHex: string,
): string {
  const timestamps = Buffer.alloc(16);
  timestamps.writeBigUInt64BE(BigInt(assertion.issued_unix), 0);
  timestamps.writeBigUInt64BE(BigInt(assertion.expires_unix), 8);
  return createHmac("sha256", Buffer.from(superKeyHex, "hex"))
    .update("vpsman-gateway-privilege-assertion-v1")
    .update(createHash("sha256").update(intent).digest("hex"))
    .update(Buffer.from(assertion.nonce_hex, "hex"))
    .update(timestamps)
    .digest("hex");
}

test("event schedule create and update assertions bind API template bytes and optional timeout", async () => {
  const superKeyHex = "11".repeat(32);
  const eventExpression = '(alert.triggered || alert.resolved) && policy_rule.id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3" # Default rule: Traffic cycle above 80% (may subject to change)';
  const templates = [
    null,
    ["/bin/sh", "-eu", "-c", '# quota management\n/usr/local/bin/quota-limit "$1"\n', "--", "{event.kind}"],
  ];
  for (const action of ["schedule.create", "schedule.update"]) {
    for (const template of templates) {
      for (const maxTimeoutSecs of [undefined, null, 120]) {
        for (const maxFailures of [-1, 0, 3]) {
          const templateHash = createHash("sha256")
            .update(JSON.stringify(template ?? ["/bin/true"]))
            .digest("hex");
          const input: SchedulePrivilegeIntentInput = {
            action,
            scheduleId: action === "schedule.update" ? "schedule-id" : null,
            definitionRevision: action === "schedule.update" ? 2 : null,
            name: " Traffic quota automation ",
            commandType: "shell",
            operationPayloadHash: await alertEventArgvTemplateHashHex(template),
            selectorExpression: " tag:quota ",
            resolvedTargets: ["client-7", "client-6", "client-5", "client-4", "client-3", "client-2", "client-1"],
            triggerKind: "event",
            runOn: "triggered_only",
            cronExpr: null,
            timezone: null,
            eventExpression,
            enabled: true,
            catchUpPolicy: null,
            catchUpLimit: null,
            retryDelaySecs: null,
            maxFailures,
            maxTimeoutSecs,
            deferredUntil: null,
            deleted: false,
          };
          // Independently reconstruct the Rust API intent, including its exact
          // field order. Neither the helper nor preview data supplies this hash.
          const apiIntent = {
            version: 3,
            action,
            schedule_id: input.scheduleId,
            definition_revision: input.definitionRevision,
            name: "Traffic quota automation",
            command_type: "shell",
            operation_payload_hash: templateHash,
            selector_expression: "tag:quota",
            resolved_targets: [...input.resolvedTargets].sort(),
            trigger_kind: "event",
            run_on: "triggered_only",
            cron_expr: null,
            timezone: null,
            event_expression: eventExpression,
            enabled: true,
            catch_up_policy: null,
            catch_up_limit: null,
            retry_delay_secs: null,
            max_failures: maxFailures,
            ...(maxTimeoutSecs == null ? {} : { max_timeout_secs: maxTimeoutSecs }),
            deferred_until: null,
            deleted: false,
          };
          const intent = canonicalSchedulePrivilegeIntent(input);
          expect(intent).toBe(JSON.stringify(apiIntent));
          expect(input.operationPayloadHash).toBe(templateHash);
          const assertion = await buildPrivilegeAssertion({
            intent,
            privilegeMaterial: { superKeyHex },
          });
          expect(assertion.assertion_hex).toBe(
            assertionHexForIntent(JSON.stringify(apiIntent), assertion, superKeyHex),
          );

          const wrappedOperationHash = await operationPayloadHashHex({
            type: "shell", argv: template ?? ["/bin/true"], pty: false,
          });
          for (const mutation of [
            { command_type: "shell_argv" },
            { operation_payload_hash: wrappedOperationHash },
            { event_expression: "alert.triggered" },
            { run_on: "all_at_once" },
            { resolved_targets: ["client-1"] },
            { max_timeout_secs: 121 },
            { max_failures: maxFailures + 1 },
          ]) {
            expect(assertion.assertion_hex).not.toBe(
              assertionHexForIntent(JSON.stringify({ ...apiIntent, ...mutation }), assertion, superKeyHex),
            );
          }
        }
      }
    }
  }
});

test("default event argv hashes like an explicit no-op while cron hashing stays an operation", async () => {
  const defaultHash = await alertEventArgvTemplateHashHex(null);
  expect(await alertEventArgvTemplateHashHex(undefined)).toBe(defaultHash);
  expect(await alertEventArgvTemplateHashHex(["/bin/true"])).toBe(defaultHash);
  const operation: JobOperation = { type: "shell", argv: ["/bin/true"], pty: false };
  const cronHash = await operationPayloadHashHex(operation);
  expect(cronHash).toBe(createHash("sha256").update(canonicalOperationJson(operation)).digest("hex"));
  expect(cronHash).not.toBe(defaultHash);
});

test("frontend operation canonicalization matches Rust-generated golden vectors", () => {
  const commandTypes = new Set(PRIVILEGE_OPERATION_GOLDEN_VECTORS.map((vector) => vector.command_type));
  expect(commandTypes).toEqual(
    new Set([
      "shell_argv",
      "shell_script",
      "terminal_open",
      "config_read",
      "agent_update",
      "agent_update_activate",
      "agent_update_rollback",
      "agent_update_check",
      "agent_stop",
      "agent_restart",
      "file_pull",
      "file_push",
      "file_push_chunked",
      "file_transfer_start",
      "file_transfer_chunk",
      "file_transfer_commit",
      "file_transfer_abort",
      "file_transfer_download_start",
      "file_transfer_download_chunk",
      "file_stat",
      "file_list_dir",
      "file_read_text_false",
      "file_read_text_true",
      "file_write_text",
      "file_mkdir",
      "file_rename",
      "file_delete",
      "file_chmod_false",
      "file_chmod_true",
      "file_chown",
      "file_copy_false",
      "file_copy_true",
      "file_download_false",
      "file_download_true",
      "file_archive_tar_false",
      "file_archive_tar_true",
      "user_sessions",
      "process_list",
      "storage_inventory",
      "process_start",
      "process_stop",
      "process_restart",
      "process_status",
      "process_logs",
      "backup",
      "restore",
      "restore_rollback",
      "network_status",
      "network_interfaces",
      "network_probe",
      "network_speed_test",
      "network_traffic_import_vnstat",
      "network_routing_status",
      "network_routing_apply",
      "package_update_plan",
      "package_update_apply",
      "package_update_batch",
      "service_inventory",
      "service_action",
      "service_logs",
    ]),
  );

  for (const vector of PRIVILEGE_OPERATION_GOLDEN_VECTORS) {
    const operation = JSON.parse(vector.input_json) as JobOperation;
    expect(canonicalOperationJson(operation), vector.command_type).toBe(vector.canonical_json);
  }
});

test("OSPF network actions sign Rust operation bytes without changing the dispatch payload", async () => {
  const superKeyHex = "11".repeat(32);
  for (const vector of PRIVILEGE_OPERATION_GOLDEN_VECTORS) {
    const operation = JSON.parse(vector.input_json) as JobOperation;
    if (!("plan" in operation) || !operation.plan.ospf) continue;
    // Browser JSON sends -0 as 0. The signature must bind the received value.
    if (operation.plan.ospf.planned_packet_loss_ratio === 0) {
      operation.plan.ospf.planned_packet_loss_ratio = -0;
    }
    const outboundJson = JSON.stringify(operation);
    const built = await buildPrivilegeForJobOperation({
      clientIds: ["left-a", "right-b"],
      commandType: vector.command_type,
      operation,
      privilegeMaterial: { superKeyHex },
      selectorExpression: "*",
      maxTimeoutSecs: 30,
    });
    const expectedHash = createHash("sha256").update(vector.canonical_json).digest("hex");
    expect(built.payloadHashHex, vector.command_type).toBe(expectedHash);
    expect(JSON.stringify(operation)).toBe(outboundJson);
    expect(canonicalOperationJson(JSON.parse(outboundJson))).toBe(vector.canonical_json);

    const intent = canonicalJobPrivilegeIntent({
      selectorExpression: "*",
      commandType: vector.command_type,
      operationPayloadHash: expectedHash,
      resolvedTargets: ["left-a", "right-b"],
      maxTimeoutSecs: 30,
      forceUnprivileged: false,
      privileged: true,
    });
    const assertion = built.privilegeAssertion;
    const timestamps = Buffer.alloc(16);
    timestamps.writeBigUInt64BE(BigInt(assertion.issued_unix), 0);
    timestamps.writeBigUInt64BE(BigInt(assertion.expires_unix), 8);
    const expectedAssertion = createHmac("sha256", Buffer.from(superKeyHex, "hex"))
      .update("vpsman-gateway-privilege-assertion-v1")
      .update(createHash("sha256").update(intent).digest("hex"))
      .update(Buffer.from(assertion.nonce_hex, "hex"))
      .update(timestamps)
      .digest("hex");
    expect(assertion.assertion_hex, vector.command_type).toBe(expectedAssertion);
  }
});

test("command argv parsing preserves shell-style quote boundaries", () => {
  const shellCommand = String.raw`/bin/sh -c 'printf "fresh-round-ok\nfresh-round-second\n"'`;
  expect(parseCommandArgv(shellCommand)).toEqual([
    "/bin/sh",
    "-c",
    String.raw`printf "fresh-round-ok\nfresh-round-second\n"`,
  ]);
  expect(
    parseCommandArgv(
      String.raw`/bin/printf '' "" alpha\ beta "gamma\ndelta" 'epsilon\nzeta'`,
    ),
  ).toEqual([
    "/bin/printf",
    "",
    "",
    "alpha beta",
    String.raw`gamma\ndelta`,
    String.raw`epsilon\nzeta`,
  ]);
  expect(parseCommandArgv(String.raw`/bin/printf "a\"b" c\\d`)).toEqual([
    "/bin/printf",
    'a"b',
    String.raw`c\d`,
  ]);
  expect(() => parseCommandArgv("/bin/echo trailing\\")).toThrow(
    "Trailing escape in command argv",
  );
  expect(() => parseCommandArgv("/bin/echo 'unterminated")).toThrow(
    "Unterminated quoted argument",
  );
});

test("canonical privilege payload omits skipped optional fields", () => {
  const terminalOpen: JobOperation = {
    type: "terminal_open",
    session_id: "61616161-2222-4333-8444-555555555555",
    argv: ["/bin/sh", "-l"],
    cwd: null,
    cols: 120,
    rows: 30,
    idle_timeout_secs: 1800,
    flow_window_bytes: 65536,
  };
  expect(canonicalOperationJson(terminalOpen)).toBe(
    '{"type":"terminal_open","session_id":"61616161-2222-4333-8444-555555555555","argv":["/bin/sh","-l"],"user_policy":"fail","cols":120,"rows":30,"idle_timeout_secs":1800,"flow_window_bytes":65536}',
  );

  const filePush: JobOperation = {
    type: "file_push",
    path: "/tmp/upload.txt",
    mode: 0o640,
    size_bytes: 4,
    sha256_hex: "00".repeat(32),
    data_base64: "dGVzdA==",
    existing_policy: "skip",
    ownership_policy: "fail",
  };
  expect(canonicalOperationJson(filePush)).toBe(
    '{"type":"file_push","path":"/tmp/upload.txt","mode":416,"size_bytes":4,"sha256_hex":"0000000000000000000000000000000000000000000000000000000000000000","data_base64":"dGVzdA=="}',
  );

  const transferStart: JobOperation = {
    type: "file_transfer_start",
    session_id: "61616161-2222-4333-8444-555555555555",
    path: "/tmp/upload.bin",
    mode: 0o640,
    size_bytes: 4,
    sha256_hex: "11".repeat(32),
    chunk_size_bytes: 65536,
    rate_limit_kbps: 0,
    existing_policy: "skip",
    resume_token_hash: "22".repeat(32),
  };
  expect(canonicalOperationJson(transferStart)).toBe(
    '{"type":"file_transfer_start","session_id":"61616161-2222-4333-8444-555555555555","path":"/tmp/upload.bin","mode":416,"size_bytes":4,"sha256_hex":"1111111111111111111111111111111111111111111111111111111111111111","chunk_size_bytes":65536,"rate_limit_kbps":0,"resume_token_hash":"2222222222222222222222222222222222222222222222222222222222222222"}',
  );
  expect(canonicalOperationJson({ ...transferStart, existing_policy: "replace" })).toBe(
    '{"type":"file_transfer_start","session_id":"61616161-2222-4333-8444-555555555555","path":"/tmp/upload.bin","mode":416,"size_bytes":4,"sha256_hex":"1111111111111111111111111111111111111111111111111111111111111111","chunk_size_bytes":65536,"rate_limit_kbps":0,"existing_policy":"replace","resume_token_hash":"2222222222222222222222222222222222222222222222222222222222222222"}',
  );
});

test("canonical restore payload keeps non-skipped null archive fields", () => {
  const restore: JobOperation = {
    type: "restore",
    source_backup_request_id: "11111111-2222-4333-8444-555555555555",
    archive_transfer_session_id: "22222222-3333-4444-8555-666666666666",
    paths: ["/etc/app.conf"],
    include_config: false,
    destination_root: null,
    archive_path: "/var/lib/vpsman/restores/app.tar",
    archive_size_bytes: null,
    archive_sha256_hex: null,
    dry_run: false,
    post_restore_argv: [],
  };
  expect(canonicalOperationJson(restore)).toBe(
    '{"type":"restore","source_backup_request_id":"11111111-2222-4333-8444-555555555555","archive_transfer_session_id":"22222222-3333-4444-8555-666666666666","paths":["/etc/app.conf"],"include_config":false,"destination_root":null,"archive_path":"/var/lib/vpsman/restores/app.tar","archive_size_bytes":null,"archive_sha256_hex":null}',
  );
});

test("DB privilege intent binds suite config payload hash", async () => {
  const payloadHash = await textPayloadHashHex("version = 1\n");

  expect(
    canonicalDbPrivilegeIntent({
      action: "suite_config.update",
      confirmed: true,
      payloadHash,
      target: "suite_config",
    }),
  ).toBe(
    `{"version":1,"action":"suite_config.update","target":"suite_config","selector_expression":null,"resolved_targets":[],"confirmed":true,"payload_hash":"${payloadHash}"}`,
  );
});

test("agent identity payload hashing matches the Rust canonical shape", async () => {
  const payloadHash = await agentIdentityPayloadHashHex({
    clientId: " v-16 ",
    displayName: " Edge 16 ",
    publicKeyHex: "11".repeat(32),
    replaceExistingKey: false,
    tags: [" edge ", "bgp", "edge"],
  });

  expect(payloadHash).toBe(
    "fe02d0d023921dead3370b45a0c9e256464173ce30d4c6ee9d7ccc173f9a078c",
  );
});

test("generated privilege assertions carry a request-bound timestamp", async () => {
  const beforeUnix = Math.floor(Date.now() / 1000);
  const built = await buildPrivilegeForJobOperation({
    clientIds: ["agent-sfo-01"],
    commandType: "shell_argv",
    operation: { type: "shell", argv: ["/bin/true"], pty: false },
    privilegeMaterial: {
      superPassword: "local-super-password",
      superSaltHex: "01020304",
    },
    selectorExpression: "id:agent-sfo-01",
    maxTimeoutSecs: 30,
  });
  const afterUnix = Math.floor(Date.now() / 1000);
  const assertion = built.privilegeAssertion;

  expect(assertion.issued_unix).toBeGreaterThanOrEqual(beforeUnix);
  expect(assertion.issued_unix).toBeLessThanOrEqual(afterUnix);
  expect(assertion.expires_unix).toBe(assertion.issued_unix + 300);
  expect(assertion.nonce_hex).toMatch(/^[0-9a-f]{32}$/);
  expect(assertion.assertion_hex).toMatch(/^[0-9a-f]{64}$/);
});

test("staged rollout policy is canonical and bound into the job intent", async () => {
  const rolloutHash = await rolloutPolicyHashHex({
    canary_client_ids: ["client-a"],
    batch_size: 5,
    max_failures: 1,
    pause_after_canary: true,
    batch_delay_secs: 30,
  });
  expect(rolloutHash).toBe(
    "a43f9af81dbbf9e2f497e5155b140f8a7067ff47507df01215261195b30879ab",
  );
  expect(
    canonicalJobPrivilegeIntent({
      selectorExpression: " tag:prod ",
      commandType: "shell_argv",
      operationPayloadHash: "ab".repeat(32),
      rolloutPolicyHash: rolloutHash,
      resolvedTargets: ["client-b", "client-a"],
      maxTimeoutSecs: 30,
      forceUnprivileged: false,
      privileged: true,
    }),
  ).toBe(
    `{"version":1,"action":"job.dispatch","selector_expression":"tag:prod","command_type":"shell_argv","operation_payload_hash":"${"ab".repeat(32)}","rollout_policy_hash":"${rolloutHash}","resolved_targets":["client-a","client-b"],"max_timeout_secs":30,"force_unprivileged":false,"privileged":true}`,
  );
});
