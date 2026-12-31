import type { JsonValue, SuiteConfigValidationRecord } from "../../types";
import { absolutePathProblem } from "../config/agentSettings";
import type { SettingSpec } from "../config/settingValues";

/**
 * Every value of the control plane's own file. The API answers any mistake with
 * one general code, so names, ranges and defaults live here. They mirror
 * `crates/common/src/config/suite_config.rs` and the services' own defaults.
 */
export type ControlPlaneService = "API" | "gateway" | "worker";

export type ControlPlaneSetting = SettingSpec & {
  /** Set by the bundled container, so the value in the file has no effect there. */
  environment?: string;
  /** The services that read it do not start without it. */
  required?: true;
  /** Services that read the value only when they start. */
  restart?: readonly ControlPlaneService[];
};

export type ControlPlaneGroup = {
  id: string;
  settings: readonly ControlPlaneSetting[];
  title: string;
};

const KIB = 1024;
const MIB = 1024 ** 2;
const GIB = 1024 ** 3;
const HOUR = 3_600;
const DAY = 24 * HOUR;

const API = ["API"] as const;
const GATEWAY = ["gateway"] as const;
const WORKER = ["worker"] as const;
const API_AND_GATEWAY = ["API", "gateway"] as const;
const API_AND_WORKER = ["API", "worker"] as const;

export const CONTROL_PLANE_GROUPS: readonly ControlPlaneGroup[] = [
  {
    id: "sign-in",
    settings: [
      {
        defaultValue: 8,
        help: "Counted across all addresses.",
        key: "api.operator_auth_username_failed_attempt_limit",
        keywords: "login password brute force lockout",
        kind: "number",
        max: 1000,
        min: 1,
        name: "Failed sign-ins per account",
      },
      {
        defaultValue: 8,
        help: "Counted across all accounts.",
        key: "api.operator_auth_ip_failed_attempt_limit",
        keywords: "login ip brute force lockout",
        kind: "number",
        max: 1000,
        min: 1,
        name: "Failed sign-ins per address",
      },
      {
        defaultValue: 900,
        key: "api.operator_auth_failed_attempt_window_secs",
        keywords: "login window",
        kind: "duration",
        max: 30 * DAY,
        min: 60,
        name: "Count failed sign-ins within",
      },
      {
        defaultValue: 900,
        key: "api.operator_auth_lockout_secs",
        keywords: "login lockout",
        kind: "duration",
        max: 30 * DAY,
        min: 60,
        name: "Lock sign-in for",
      },
      {
        check: networkProblem,
        help: "Reverse proxies whose forwarded address is trusted. Without them all sign-ins seem to come from the proxy.",
        key: "api.trusted_proxy_cidrs",
        keywords: "x-forwarded-for nginx reverse proxy cidr",
        kind: "list",
        max: 64,
        name: "Trusted proxy networks",
      },
    ],
    title: "Sign-in protection",
  },
  {
    id: "jobs",
    settings: [
      {
        defaultValue: 64,
        help: "How many servers are worked on at the same moment, over all jobs.",
        key: "capacity.dispatcher_in_flight",
        keywords: "dispatcher concurrency parallel limit",
        kind: "number",
        max: 512,
        min: 1,
        name: "Servers worked on at once",
        unit: "servers",
      },
      {
        defaultValue: 128,
        key: "capacity.dispatcher_batch",
        keywords: "dispatcher batch queue",
        kind: "number",
        max: 500,
        min: 1,
        name: "Servers taken from the queue per round",
        unit: "servers",
      },
      {
        defaultValue: HOUR,
        help: "Nobody can start a job with a longer time limit.",
        key: "timeout.max_job_timeout_secs",
        keywords: "timeout deadline",
        kind: "duration",
        max: 7 * DAY,
        min: 1,
        name: "Longest job",
      },
      {
        defaultValue: HOUR,
        help: "Cannot be longer than the longest job.",
        key: "worker.schedule_job_max_timeout_secs",
        keywords: "timeout schedule deadline",
        kind: "duration",
        max: 7 * DAY,
        min: 1,
        name: "Longest scheduled job",
      },
      {
        defaultValue: 30,
        key: "timeout.dispatch_ack_secs",
        keywords: "timeout acknowledge dispatch",
        kind: "duration",
        max: HOUR,
        min: 1,
        name: "A server must accept a job within",
      },
      {
        defaultValue: 30,
        help: "Added to a job's time limit before it counts as lost.",
        key: "timeout.control_deadline_grace_secs",
        keywords: "timeout grace deadline",
        kind: "duration",
        max: HOUR,
        min: 0,
        name: "Extra time for results",
      },
      {
        defaultValue: 32 * KIB,
        help: "Larger output is stored as a file and loaded when somebody opens it.",
        key: "api.job_output_artifact_min_bytes",
        keywords: "artifact output threshold",
        kind: "size",
        min: 0,
        name: "Store job output as a file from",
      },
      {
        defaultValue: 128 * MIB,
        key: "api.artifact_max_bytes",
        keywords: "artifact upload limit",
        kind: "size",
        max: 4 * GIB,
        min: MIB,
        name: "Largest stored file",
      },
    ],
    title: "Jobs and results",
  },
  {
    id: "connections",
    settings: [
      {
        defaultValue: 300,
        key: "worker.agent_offline_timeout_secs",
        keywords: "offline heartbeat",
        kind: "duration",
        max: DAY,
        min: 1,
        name: "A silent server counts as offline after",
      },
      {
        defaultValue: 60,
        help: "A server that comes back within this time is not reported as offline.",
        key: "gateway.reconnect_grace_secs",
        keywords: "reconnect grace session",
        kind: "duration",
        max: HOUR,
        min: 0,
        name: "Wait for a server to reconnect",
      },
      {
        defaultValue: 8,
        key: "capacity.gateway_telemetry_in_flight",
        keywords: "telemetry admission metrics concurrency",
        kind: "number",
        max: 512,
        min: 1,
        name: "Metric reports sent to the API at once",
        restart: GATEWAY,
        unit: "reports",
      },
      {
        defaultValue: 15,
        key: "timeout.event_post_secs",
        keywords: "timeout event gateway api",
        kind: "duration",
        max: HOUR,
        min: 1,
        name: "The API must take an event within",
      },
      {
        defaultValue: 10,
        key: "timeout.internal_http_connect_secs",
        keywords: "timeout internal http",
        kind: "duration",
        max: 300,
        min: 1,
        name: "Internal requests: connect within",
        restart: API,
      },
      {
        defaultValue: 10,
        key: "timeout.internal_http_write_secs",
        keywords: "timeout internal http",
        kind: "duration",
        max: 300,
        min: 1,
        name: "Internal requests: send within",
        restart: API,
      },
      {
        defaultValue: 15,
        key: "timeout.internal_http_read_secs",
        keywords: "timeout internal http",
        kind: "duration",
        max: HOUR,
        min: 1,
        name: "Internal requests: answer within",
      },
    ],
    title: "Connections and time limits",
  },
  {
    id: "worker",
    settings: [
      {
        defaultValue: 30,
        help: "How often the worker looks for schedules, offline servers and clean-up work.",
        key: "worker.tick_secs",
        keywords: "tick interval loop",
        kind: "duration",
        max: HOUR,
        min: 1,
        name: "Worker round every",
      },
      {
        defaultValue: false,
        help: "For tests and one-time runs. In normal use the worker must keep running.",
        key: "worker.once",
        kind: "switch",
        name: "Stop the worker after one round",
        restart: WORKER,
      },
      {
        defaultValue: false,
        help: "Removes backups that a plan no longer keeps.",
        key: "worker.backup_policy_prune_enabled",
        keywords: "prune retention clean-up",
        kind: "switch",
        name: "Delete expired backups",
      },
      {
        defaultValue: false,
        key: "worker.backup_policy_prune_dry_run",
        keywords: "prune dry run test",
        kind: "switch",
        name: "Only log which backups would be deleted",
      },
      {
        defaultValue: false,
        key: "worker.backup_policy_prune_include_disabled",
        keywords: "prune disabled plans",
        kind: "switch",
        name: "Include plans that are turned off",
      },
      {
        defaultValue: false,
        key: "worker.backup_policy_prune_delete_objects",
        keywords: "prune delete files objects",
        kind: "switch",
        name: "Delete the stored backup files too",
      },
      {
        defaultValue: 50,
        key: "worker.backup_policy_prune_limit",
        keywords: "prune batch",
        kind: "number",
        min: 1,
        name: "Backup plans checked per round",
        unit: "plans",
      },
    ],
    title: "Worker and backup clean-up",
  },
  {
    id: "notifications",
    settings: [
      {
        defaultValue: 25,
        key: "worker.notification_delivery_limit",
        keywords: "alert telegram email batch",
        kind: "number",
        min: 1,
        name: "Alert messages sent per round",
        unit: "messages",
      },
      {
        defaultValue: 5,
        key: "worker.notification_webhook_timeout_secs",
        keywords: "alert timeout",
        kind: "duration",
        min: 1,
        name: "Time limit for one alert message",
      },
      {
        defaultValue: 90,
        key: "worker.notification_retention_days",
        keywords: "alert history retention",
        kind: "number",
        min: 1,
        name: "Keep the alert message history for",
        unit: "days",
      },
      {
        defaultValue: 1000,
        key: "worker.notification_retention_prune_limit",
        keywords: "alert history prune batch",
        kind: "number",
        min: 1,
        name: "Old alert messages deleted per round",
        unit: "messages",
      },
      {
        defaultValue: 25,
        key: "worker.webhook_rule_delivery_limit",
        keywords: "webhook event batch",
        kind: "number",
        min: 1,
        name: "Webhook calls per round",
        unit: "calls",
      },
      {
        defaultValue: 100,
        key: "worker.webhook_rule_materialize_limit",
        keywords: "webhook event batch",
        kind: "number",
        min: 1,
        name: "Events checked for webhooks per round",
        unit: "events",
      },
      {
        defaultValue: 5,
        key: "worker.webhook_rule_timeout_secs",
        keywords: "webhook timeout",
        kind: "duration",
        min: 1,
        name: "Time limit for one webhook call",
      },
      {
        defaultValue: 90,
        key: "worker.webhook_rule_retention_days",
        keywords: "webhook history retention",
        kind: "number",
        min: 1,
        name: "Keep the webhook history for",
        unit: "days",
      },
      {
        defaultValue: 1000,
        key: "worker.webhook_rule_retention_prune_limit",
        keywords: "webhook history prune batch",
        kind: "number",
        min: 1,
        name: "Old webhook calls deleted per round",
        unit: "calls",
      },
    ],
    title: "Alert messages and webhooks",
  },
  {
    id: "agents",
    settings: [
      {
        defaultValue: false,
        help: "Update jobs from the console only accept agent builds that are registered.",
        key: "api.require_registered_agent_updates",
        keywords: "release registry update",
        kind: "switch",
        name: "Only registered agent builds, from the console",
      },
      {
        defaultValue: false,
        help: "The same rule for updates that schedules start.",
        key: "worker.require_registered_agent_updates",
        keywords: "release registry update schedule",
        kind: "switch",
        name: "Only registered agent builds, from schedules",
      },
      {
        check: ipv4PoolProblem,
        help: "New tunnels take free addresses from here. Without a pool every address is entered by hand.",
        key: "network.tunnel_ipv4_allocation_pool_cidr",
        keywords: "tunnel address pool cidr",
        kind: "text",
        name: "IPv4 addresses for tunnels",
      },
      {
        check: ipv6PoolProblem,
        key: "network.tunnel_ipv6_allocation_pool_cidr",
        keywords: "tunnel address pool cidr",
        kind: "text",
        name: "IPv6 addresses for tunnels",
      },
    ],
    title: "Agent updates and tunnels",
  },
  {
    id: "buffer",
    settings: [
      {
        defaultValue: GIB,
        help: "The gateway keeps events here while the API does not answer.",
        key: "gateway.spool_ram_max_bytes",
        keywords: "spool memory queue",
        kind: "size",
        max: 16 * GIB,
        min: MIB,
        name: "Event buffer in memory",
        restart: GATEWAY,
      },
      {
        defaultValue: 4 * GIB,
        key: "gateway.spool_disk_max_bytes",
        keywords: "spool disk queue",
        kind: "size",
        max: 1024 * GIB,
        min: MIB,
        name: "Event buffer on disk",
        restart: GATEWAY,
      },
      {
        defaultValue: "./runtime/gateway-spool",
        key: "gateway.spool_dir",
        keywords: "spool folder path",
        kind: "text",
        name: "Folder of the event buffer",
        restart: GATEWAY,
      },
      {
        defaultValue: DAY,
        key: "gateway.command_output_event_ttl_secs",
        keywords: "spool output ttl",
        kind: "duration",
        max: 30 * DAY,
        min: 300,
        name: "Keep undelivered job output for",
      },
      {
        defaultValue: 30,
        key: "gateway.spool_shutdown_flush_secs",
        keywords: "spool shutdown flush",
        kind: "duration",
        max: HOUR,
        min: 1,
        name: "Time to save the buffer at shutdown",
        restart: GATEWAY,
      },
    ],
    title: "Gateway buffer",
  },
  {
    id: "addresses",
    settings: [
      {
        check: apiListenProblem,
        defaultValue: "127.0.0.1:8080",
        environment: "VPSMAN_API_BIND",
        key: "api.bind",
        keywords: "listen port address",
        kind: "text",
        name: "The API listens on",
        restart: API,
      },
      {
        check: gatewayListenProblem,
        defaultValue: "127.0.0.1:9443",
        environment: "VPSMAN_GATEWAY_BIND",
        help: "Servers connect to this address.",
        key: "gateway.bind",
        keywords: "listen port address agents",
        kind: "text",
        name: "The gateway listens on",
        restart: GATEWAY,
      },
      {
        check: gatewayControlProblem,
        defaultValue: "unix:./runtime/gateway-control.sock",
        key: "api.gateway_control_url",
        keywords: "socket control",
        kind: "text",
        name: "The API reaches the gateway at",
        restart: API,
      },
      {
        check: controlListenProblem,
        defaultValue: "unix:./runtime/gateway-control.sock",
        help: "Keep it private. The API controls the gateway through it.",
        key: "gateway.control_bind",
        keywords: "socket control",
        kind: "text",
        name: "The gateway takes orders at",
        restart: GATEWAY,
      },
      {
        check: apiAddressProblem,
        key: "gateway.api_url",
        keywords: "api address",
        kind: "text",
        name: "The gateway reaches the API at",
        required: true,
        restart: GATEWAY,
      },
      {
        defaultValue: "local-dev-gateway",
        help: "Shown in connection lists and logs.",
        key: "gateway.gateway_id",
        keywords: "identity",
        kind: "text",
        name: "Name of the gateway",
        restart: GATEWAY,
      },
      {
        check: publicKeyProblem,
        help: "Turns away every server that uses another key. Leave it empty for more than one server.",
        key: "gateway.expect_client_public_key_hex",
        keywords: "public key identity",
        kind: "text",
        name: "Accept only this server key",
        restart: GATEWAY,
      },
    ],
    title: "Addresses",
  },
  {
    id: "storage",
    settings: [
      {
        environment: "VPSMAN_POSTGRES_URL",
        key: "database.postgres_url",
        keywords: "postgres connection",
        kind: "text",
        name: "Database address",
        required: true,
        restart: API_AND_WORKER,
        secret: true,
      },
      {
        defaultValue: "migrations",
        key: "database.migrations_dir",
        keywords: "postgres folder path",
        kind: "text",
        name: "Folder with database updates",
        restart: API_AND_WORKER,
      },
      {
        defaultValue: 32,
        help: "The API opens four more for background work. The database must allow all of them.",
        key: "capacity.api_db_pool",
        keywords: "postgres pool",
        kind: "number",
        max: 256,
        min: 1,
        name: "Database connections of the API",
        restart: API,
        unit: "connections",
      },
      {
        defaultValue: 8,
        help: "The worker opens two more for clean-up.",
        key: "capacity.worker_db_pool",
        keywords: "postgres pool",
        kind: "number",
        max: 256,
        min: 1,
        name: "Database connections of the worker",
        restart: WORKER,
        unit: "connections",
      },
      {
        check: absolutePathProblem,
        help: "Backups and stored files are kept here. Clear it to use the object storage below. Files that are already here are not moved.",
        key: "storage.backup_object_store_dir",
        keywords: "backup folder path",
        kind: "text",
        name: "Folder for backups",
        restart: API_AND_WORKER,
      },
      {
        check: objectStorageProblem,
        help: "An S3-compatible storage for backups and stored files. It is used only while the folder for backups is empty.",
        key: "storage.object_endpoint",
        keywords: "s3 minio endpoint",
        kind: "text",
        name: "Object storage address",
        restart: API_AND_WORKER,
      },
      {
        check: bucketProblem,
        key: "storage.object_bucket",
        keywords: "s3 minio bucket",
        kind: "text",
        name: "Object storage bucket",
        restart: API_AND_WORKER,
      },
      {
        defaultValue: "us-east-1",
        key: "storage.object_region",
        keywords: "s3 minio region",
        kind: "text",
        name: "Object storage region",
        restart: API_AND_WORKER,
      },
      {
        defaultValue: false,
        key: "storage.object_create_bucket",
        keywords: "s3 minio bucket",
        kind: "switch",
        name: "Create the bucket if it is missing",
        restart: API_AND_WORKER,
      },
    ],
    title: "Database and storage",
  },
  {
    id: "secrets",
    settings: [
      {
        check: absolutePathProblem,
        help: "The API and the gateway recognize each other by it.",
        key: "secrets.internal_token_file",
        keywords: "token",
        kind: "text",
        name: "Internal token",
        required: true,
        restart: API_AND_GATEWAY,
      },
      {
        check: absolutePathProblem,
        help: "Servers check the gateway's identity against it.",
        key: "secrets.gateway_private_key_file",
        keywords: "noise private key",
        kind: "text",
        name: "Private key of the gateway",
        required: true,
        restart: GATEWAY,
      },
      {
        check: absolutePathProblem,
        help: "Checks the signature of actions that need an unlocked console.",
        key: "secrets.privilege_verifier_key_file",
        keywords: "privilege unlock verifier key",
        kind: "text",
        name: "Key that checks unlocked actions",
        required: true,
        restart: GATEWAY,
      },
      {
        check: absolutePathProblem,
        key: "secrets.object_access_key_file",
        keywords: "s3 minio access key",
        kind: "text",
        name: "Object storage access key",
        restart: API_AND_WORKER,
      },
      {
        check: absolutePathProblem,
        key: "secrets.object_secret_key_file",
        keywords: "s3 minio secret key",
        kind: "text",
        name: "Object storage secret key",
        restart: API_AND_WORKER,
      },
    ],
    title: "Secret files",
  },
];

export const CONTROL_PLANE_SETTINGS: readonly ControlPlaneSetting[] =
  CONTROL_PLANE_GROUPS.flatMap((group) => group.settings);

const SETTING_BY_KEY = new Map(
  CONTROL_PLANE_SETTINGS.map((spec) => [spec.key, spec]),
);

export function controlPlaneSetting(
  key: string,
): ControlPlaneSetting | undefined {
  return SETTING_BY_KEY.get(key);
}

/** Installed files may still name it, so it is accepted. Nothing reads it. */
export const UNUSED_KEY = "worker.backup_policy_prune_object_store_dir";

/** Names the control plane does not know. It saves no file that has one. */
export function unknownControlPlaneKeys(keys: readonly string[]): string[] {
  return keys.filter(
    (key) =>
      key !== "version" && key !== UNUSED_KEY && !SETTING_BY_KEY.has(key),
  );
}

const FOLDER = "storage.backup_object_store_dir";
const OBJECT_STORAGE = [
  "storage.object_endpoint",
  "storage.object_bucket",
  "secrets.object_access_key_file",
  "secrets.object_secret_key_file",
];

/** What is wrong with values that depend on each other. */
export function controlPlaneCombinedProblems(
  valueOf: (key: string) => JsonValue | undefined,
  /** Settings that the API takes from its environment, by name. */
  environment: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const problems: Record<string, string> = {};
  const longest = valueOf("timeout.max_job_timeout_secs") ?? HOUR;
  const scheduled = valueOf("worker.schedule_job_max_timeout_secs");
  if (
    typeof longest === "number" &&
    typeof scheduled === "number" &&
    scheduled > longest
  ) {
    problems["worker.schedule_job_max_timeout_secs"] =
      "Cannot be longer than the longest job.";
  }
  // Without a folder the API and the worker start only with all four or none.
  const isSet = (key: string) => Boolean(environment[key] || valueOf(key));
  const count = OBJECT_STORAGE.filter(isSet).length;
  if (!isSet(FOLDER) && count > 0 && count < OBJECT_STORAGE.length) {
    for (const key of [FOLDER, ...OBJECT_STORAGE]) {
      problems[key] =
        "Object storage needs its address, bucket, access key and secret key.";
    }
  }
  return problems;
}

/** Services to restart before the change takes effect; empty when none. */
export function restartNeeded(
  key: string,
  validation: Pick<SuiteConfigValidationRecord, "restart_required_fields"> | null,
): readonly ControlPlaneService[] {
  const spec = SETTING_BY_KEY.get(key);
  if (!validation) return spec?.restart ?? [];
  const needed = validation.restart_required_fields.some((pattern) =>
    matchesPattern(key, pattern),
  );
  if (!needed) return [];
  return spec?.restart ?? ["API", "gateway", "worker"];
}

function matchesPattern(key: string, pattern: string): boolean {
  if (!pattern.includes("*")) return key === pattern;
  const [prefix, suffix = ""] = pattern.split("*");
  return key.startsWith(prefix) && key.endsWith(suffix);
}

/** "the API and the gateway" */
export function serviceNames(services: Iterable<ControlPlaneService>): string {
  const names = [...new Set(services)].map((service) => `the ${service}`);
  return names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/* Checks --------------------------------------------------------------------------- */

// Addresses are checked like the service does that reads them when it starts.

/** The API needs an IP address; the gateway takes a host name, too. */
function apiListenProblem(value: string): string | null {
  const host = hostWithPort(value) ?? "";
  const inBrackets = /^\[(.+)\]$/.exec(host)?.[1];
  return (inBrackets ? ipFamily(inBrackets) === 6 : ipFamily(host) === 4)
    ? null
    : "Enter an IP address and a port, for example 127.0.0.1:8080.";
}

function gatewayListenProblem(value: string): string | null {
  return hostWithPort(value) === null
    ? "Enter an address and a port, for example 127.0.0.1:9443."
    : null;
}

function controlListenProblem(value: string): string | null {
  return isSocket(value) || hostWithPort(value) !== null
    ? null
    : "Enter unix: and a path, or an address such as 127.0.0.1:9444.";
}

function gatewayControlProblem(value: string): string | null {
  return isSocket(value) || isHttpWithPort(value)
    ? null
    : "Enter unix: and a path, or an address such as http://127.0.0.1:9444.";
}

function apiAddressProblem(value: string): string | null {
  return isHttpWithPort(value)
    ? null
    : "Enter an address such as http://api:8080.";
}

function objectStorageProblem(value: string): string | null {
  const match =
    /^(https?):\/\/(\[[^\]\s]+\]|[^\s/:?#@]+)(?::(\d{1,5}))?(?:\/[^\s?#]*)?$/.exec(
      value,
    );
  if (!match || !isPort(match[3] ?? "443")) {
    return "Enter an address such as https://s3.example.com.";
  }
  const [, scheme, host] = match;
  return scheme === "https" ||
    /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/i.test(host)
    ? null
    : "Use https://. Only localhost may be reached with http://.";
}

function bucketProblem(value: string): string | null {
  return /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(value)
    ? null
    : "Use 3 to 63 lowercase letters, digits or hyphens.";
}

const isSocket = (value: string) => /^unix:(?!\/\/$)\S+$/.test(value);

const isHttpWithPort = (value: string) =>
  hostWithPort(/^http:\/\/([^/]+)(\/\S*)?$/.exec(value)?.[1] ?? "") !== null;

const isPort = (value: string) => Number(value) >= 1 && Number(value) <= 65535;

/** The host of "host:port", or null when one of them is missing. */
function hostWithPort(value: string): string | null {
  const match = /^([^\s/]+):(\d{1,5})$/.exec(value);
  return match && isPort(match[2]) ? match[1] : null;
}

function publicKeyProblem(value: string): string | null {
  return /^[0-9a-f]{64}$/i.test(value)
    ? null
    : "A key has 64 characters, 0 to 9 and a to f.";
}

function networkProblem(value: string): string | null {
  return networkFamily(value) ? null : "Enter a network such as 10.0.0.0/8.";
}

function ipv4PoolProblem(value: string): string | null {
  const network = networkFamily(value);
  if (network?.family !== 4) return "Enter an IPv4 network such as 10.200.0.0/16.";
  return network.prefix <= 31 ? null : "The network needs at least two addresses.";
}

function ipv6PoolProblem(value: string): string | null {
  const network = networkFamily(value);
  if (network?.family !== 6) return "Enter an IPv6 network such as fd00:200::/64.";
  return network.prefix <= 127 ? null : "The network needs at least two addresses.";
}

function networkFamily(
  value: string,
): { family: 4 | 6; prefix: number } | null {
  const match = /^([^/\s]+)\/(\d{1,3})$/.exec(value.trim());
  const family = match && ipFamily(match[1]);
  if (!family) return null;
  const prefix = Number(match[2]);
  return prefix <= (family === 4 ? 32 : 128) ? { family, prefix } : null;
}

function ipFamily(address: string): 4 | 6 | null {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(address)) {
    return address.split(".").every((part) => Number(part) <= 255) ? 4 : null;
  }
  return isIpv6(address) ? 6 : null;
}

function isIpv6(value: string): boolean {
  if (!value.includes(":")) return false;
  try {
    // The URL parser knows every spelling of an IPv6 address.
    new URL(`http://[${value}]/`);
    return true;
  } catch {
    return false;
  }
}
