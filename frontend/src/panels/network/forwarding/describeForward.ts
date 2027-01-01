import { formatPortMappings } from "../../../portForwarding";
import {
  literalIpFamily,
  normalizedIp,
  POOL_STRATEGIES,
} from "../../../portForwardPools";
import {
  familyLabel,
  hostPort,
  portList,
  portWords,
  protocolLabel,
} from "../../../portForwardStatus";
import type {
  PortForwardMapping,
  PortForwardPool,
  PortForwardRuleInput,
  PortForwardRuleRecord,
  PortForwardUpstream,
} from "../../../types";
import type { SettingLine } from "../describeTunnel";

/** What a rule does, in words, for the review, the list of changes and the sheet. */

export type DescribedRule = Pick<
  PortForwardRuleRecord,
  | "adapter_definition_id"
  | "address_family"
  | "mappings"
  | "masquerade"
  | "mode"
  | "name"
  | "pool"
  | "protocol"
  | "target_hostname"
  | "target_ip"
> & { client_id: string };

export function describedRequest(
  request: PortForwardRuleInput,
  clientId: string,
): DescribedRule {
  return {
    adapter_definition_id: request.adapter_definition_id ?? null,
    // The control plane derives the family of an address rule from its target.
    address_family:
      request.address_family ??
      (request.mode === "dnat"
        ? literalIpFamily(
            request.pool?.upstreams[0]?.target_ip ?? request.target_ip ?? "",
          )
        : null),
    client_id: clientId,
    mappings: request.mappings,
    masquerade: request.masquerade,
    mode: request.mode ?? "dnat",
    name: request.name,
    pool: request.pool ?? null,
    protocol: request.protocol,
    target_hostname: request.target_hostname,
    target_ip: request.target_ip,
  };
}

export function forwardLines(
  rule: DescribedRule,
  names: { adapter: (id: string) => string; server: (id: string) => string },
): SettingLine[] {
  const { pool } = rule;
  const line = (
    id: string,
    label: string,
    value: string | null | undefined | false,
  ): SettingLine[] => (value ? [{ id, label, value }] : []);
  return [
    ...line("name", "Name", rule.name),
    ...line("server", "Server", names.server(rule.client_id)),
    ...line("incoming", "Comes in", comesIn(rule)),
    ...line("target", "Goes to", goesTo(rule)),
    ...line("domain", "Looked up from", rule.target_hostname),
    ...line(
      "mapping",
      "Ports",
      !pool && !oneTargetPort(rule.mappings) && formatPortMappings(rule.mappings),
    ),
    ...line(
      "script",
      "Script",
      rule.mode === "custom_adapter" &&
        (rule.adapter_definition_id
          ? names.adapter(rule.adapter_definition_id)
          : "Deleted adapter"),
    ),
    ...(pool
      ? [
          ...line("strategy", "Spread by", POOL_STRATEGIES[pool.strategy].label),
          ...line("connections", "Connections", connectionText(pool)),
        ]
      : []),
    ...line("return", "Replies", repliesText(rule)),
  ];
}

/** "TCP 80, 443 on all IPv4 addresses" */
function comesIn(rule: DescribedRule): string {
  const ports = `${protocolLabel(rule.protocol)} ${portList(
    rule.pool
      ? rule.pool.incoming
      : rule.mappings.map((mapping) => mapping.incoming),
  )}`;
  return rule.mode === "custom_adapter"
    ? ports
    : `${ports} on every ${rule.address_family === "both" ? "address" : `${familyLabel(rule.address_family)} address`}`;
}

function goesTo(rule: DescribedRule): string {
  if (rule.pool) {
    return rule.pool.upstreams.map(upstreamText).join("\n");
  }
  const single = oneTargetPort(rule.mappings);
  const ports = single
    ? [rule.mappings[0].target]
    : rule.mappings.map((mapping) => mapping.target);
  if (rule.mode === "redirect") {
    return `This server, ${portWords(ports)}`;
  }
  return rule.target_ip
    ? hostPort(rule.target_ip, ports)
    : `Decided by the script, ${portWords(ports)}`;
}

function oneTargetPort(mappings: readonly PortForwardMapping[]): boolean {
  return mappings.every(
    ({ target }) =>
      target.start === target.end && target.start === mappings[0].target.start,
  );
}

/** "10.0.0.5:8443, weight 2, backup" */
function upstreamText(row: PortForwardUpstream): string {
  return [
    hostPort(row.target_ip, [row.ports]),
    row.target_hostname && `from ${row.target_hostname}`,
    row.weight !== 1 && `weight ${row.weight}`,
    row.role === "backup" && "backup",
    !row.enabled && "off",
    exclusionText(row),
  ]
    .filter(Boolean)
    .join(", ");
}

/** What happens to a target that does not answer. Null: the script decides. */
export function exclusionText(row: PortForwardUpstream): string | null {
  const policy = row.failure_policy;
  if (!policy) return null;
  if (policy.mode === "off") return "never left out";
  return `left out for ${policy.retry_after_secs} s after ${policy.threshold} ${policy.threshold === 1 ? "failure" : "failures"}`;
}

function connectionText(pool: PortForwardPool): string | null {
  const retry = pool.retry_policy;
  return (
    [
      pool.connect_timeout_secs !== undefined &&
        `give up connecting after ${pool.connect_timeout_secs} s`,
      retry?.mode === "off" && "no second attempt",
      retry?.mode === "connect_failure" &&
        [
          "try another address when connecting fails",
          retry.max_attempts !== undefined &&
            `up to ${retry.max_attempts} attempts`,
          retry.retry_budget_secs !== undefined &&
            `within ${retry.retry_budget_secs} s`,
        ]
          .filter(Boolean)
          .join(", "),
    ]
      .filter(Boolean)
      .join("; ") || null
  );
}

export function repliesText(
  rule: Pick<PortForwardRuleRecord, "masquerade" | "mode">,
): string {
  if (rule.mode === "custom_adapter") return "Decided by the script";
  if (rule.mode === "redirect") return "The service sees the client's address";
  return rule.masquerade
    ? "Through this server, the target sees this server's address"
    : "The target sees the client's address and must reply through this server";
}

/** Whose address the target sees, short enough for a table. */
export function shortReplies(
  rule: Pick<PortForwardRuleRecord, "masquerade" | "mode">,
): string {
  if (rule.mode === "custom_adapter") return "By the script";
  return rule.mode === "dnat" && rule.masquerade
    ? "Through this server"
    : "Client's address kept";
}

/** Unknown until the server has reported once; a script never counts them. */
export function connectionCount(rule: PortForwardRuleRecord): string | null {
  return rule.mode === "custom_adapter" ||
    !rule.runtime_observed_unix ||
    rule.nat_matches === null
    ? null
    : rule.nat_matches.toLocaleString();
}

/** Names behind the addresses of a rule. */
export function lookedUpNames(rule: PortForwardRuleRecord): string[] {
  return rule.pool
    ? [
        ...new Set(
          rule.pool.upstreams.flatMap((row) => row.target_hostname ?? []),
        ),
      ]
    : rule.target_hostname
      ? [rule.target_hostname]
      : [];
}

/* Addresses that came from the same name ---------------------------------------- */

export function plainHostname(hostname: string): string {
  return hostname.trim().replace(/\.$/, "").toLowerCase();
}

/** A name owns the addresses it was looked up to. It is not a target itself. */
export function groupedByName<T extends { id: string }>(
  rows: readonly T[],
  hostnameOf: (row: T) => string | null | undefined,
): Array<{ hostname: string | null; key: string; rows: T[] }> {
  const groups = new Map<
    string,
    { hostname: string | null; key: string; rows: T[] }
  >();
  for (const row of rows) {
    const hostname = plainHostname(hostnameOf(row) ?? "") || null;
    const key = hostname ? `name:${hostname}` : `row:${row.id}`;
    const group = groups.get(key) ?? { hostname, key, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function distinctAddresses(addresses: readonly string[]): number {
  return new Set(addresses.map(normalizedIp)).size;
}
