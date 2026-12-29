import {
  formatPortRange,
  mappingsToExpressions,
  pairPortExpressions,
  parsePortExpression,
} from "../../../portForwarding";
import {
  buildPool,
  literalIpFamily,
  newPool,
  newUpstream,
  poolDraftFromSaved,
  poolOptions,
  type PoolDraft,
} from "../../../portForwardPools";
import type {
  PortForwardAddressFamily,
  PortForwardMode,
  PortForwardPool,
  PortForwardProtocol,
  PortForwardRuleInput,
  PortForwardRuleListItem,
  PortForwardRuleRecord,
} from "../../../types";

/** A forwarding rule while it is being written. */
export type ForwardDraft = {
  adapterDefinitionId: string;
  addressFamily: PortForwardAddressFamily;
  clientId: string;
  incoming: string;
  mappingPolicy: "mapped" | "pool";
  masquerade: boolean;
  mode: PortForwardMode;
  name: string;
  pool: PoolDraft;
  protocol: PortForwardProtocol;
  /** Ports at the destination. */
  target: string;
  targetHostname: string | null;
  /** What was typed: an address or a name. */
  targetInput: string;
  /** The address the rule uses. Empty until a name has been looked up. */
  targetIp: string;
};

export function newForwardDraft(clientId = ""): ForwardDraft {
  return {
    adapterDefinitionId: "",
    addressFamily: "ipv4",
    clientId,
    incoming: "",
    mappingPolicy: "mapped",
    masquerade: true,
    mode: "dnat",
    name: "",
    pool: newPool(),
    protocol: "tcp",
    target: "",
    targetHostname: null,
    targetInput: "",
    targetIp: "",
  };
}

export function draftOfRule(rule: PortForwardRuleRecord): ForwardDraft {
  const ports = mappingsToExpressions(rule.mappings);
  return {
    adapterDefinitionId: rule.adapter_definition_id ?? "",
    addressFamily: rule.address_family ?? "ipv4",
    clientId: rule.client_id,
    incoming: rule.pool
      ? rule.pool.incoming.map(formatPortRange).join(",")
      : ports.incoming,
    mappingPolicy: rule.pool ? "pool" : "mapped",
    masquerade: rule.masquerade,
    mode: rule.mode,
    name: rule.name,
    pool: rule.pool ? poolDraftFromSaved(rule.pool) : newPool(),
    protocol: rule.protocol,
    target: ports.target,
    targetHostname: rule.target_hostname ?? null,
    targetInput: rule.target_hostname ?? rule.target_ip ?? "",
    targetIp: rule.target_ip ?? "",
  };
}

/* Where the traffic goes ----------------------------------------------------- */

export type ForwardDestination = "address" | "addresses" | "local" | "script";

export function destinationOf(draft: ForwardDraft): ForwardDestination {
  if (draft.mode === "redirect") return "local";
  if (draft.mode === "custom_adapter") return "script";
  return draft.mappingPolicy === "pool" ? "addresses" : "address";
}

/** Changes the destination. What was filled in for the others is kept. */
export function toDestination(
  draft: ForwardDraft,
  destination: ForwardDestination,
): Partial<ForwardDraft> {
  switch (destination) {
    case "local":
      return { mode: "redirect" };
    case "script":
      return { mode: "custom_adapter" };
    case "addresses":
      return { ...toPolicy(draft, "pool"), mode: "dnat" };
    default:
      return { ...toPolicy(draft, "mapped"), mode: "dnat" };
  }
}

/** One address or several. A list that is still empty starts with the one. */
export function toPolicy(
  draft: ForwardDraft,
  mappingPolicy: ForwardDraft["mappingPolicy"],
): Partial<ForwardDraft> {
  let { pool } = draft;
  if (
    mappingPolicy === "pool" &&
    pool.upstreams.every((row) => !row.address && !row.ports) &&
    draft.targetIp
  ) {
    try {
      const ports = [...new Set(draft.target.split(","))].flatMap((item) =>
        parsePortExpression(item),
      );
      pool = {
        ...pool,
        upstreams: ports.map((range) =>
          newUpstream({
            address: draft.targetIp,
            hostname: draft.targetHostname,
            ports: formatPortRange(range),
          }),
        ),
      };
    } catch {
      // The ports are not complete yet, so the list stays empty.
    }
  }
  return { mappingPolicy, pool };
}

export function usesPool(draft: ForwardDraft): boolean {
  return draft.mode !== "redirect" && draft.mappingPolicy === "pool";
}

/** A new address, or a name that still has to be looked up. */
export function toTarget(value: string): Partial<ForwardDraft> {
  return {
    targetHostname: null,
    targetInput: value,
    targetIp: literalIpFamily(value) ? value.trim() : "",
  };
}

/* Checks --------------------------------------------------------------------- */

export type ForwardField =
  | "adapterDefinitionId"
  | "clientId"
  | "incoming"
  | "name"
  | "pool"
  | "target"
  | "targetInput";

export type ForwardProblem = { field: ForwardField; message: string };

export const MAX_RULE_NAME_BYTES = 128;

export function forwardProblems(draft: ForwardDraft): ForwardProblem[] {
  const problems: ForwardProblem[] = [];
  const report = (field: ForwardField, message: string) =>
    problems.push({ field, message });
  const attempt = (field: ForwardField, run: () => unknown) => {
    try {
      run();
      return true;
    } catch (error) {
      report(field, (error as Error).message);
      return false;
    }
  };
  if (!draft.clientId) report("clientId", "Choose a server");
  const incoming = attempt("incoming", () =>
    parsePortExpression(draft.incoming),
  );
  if (draft.mode === "custom_adapter" && !draft.adapterDefinitionId) {
    report("adapterDefinitionId", "Choose a script");
  }
  const options = poolOptions(draft.mode, draft.protocol);
  if (usesPool(draft) && options) {
    if (incoming) {
      attempt("pool", () => buildPool(draft.incoming, draft.pool, options));
    }
  } else {
    const address = addressProblem(draft);
    if (address) report("targetInput", address);
    if (attempt("target", () => parsePortExpression(draft.target)) && incoming) {
      attempt("target", () => pairPortExpressions(draft.incoming, draft.target));
    }
  }
  if (!draft.name.trim()) {
    report("name", "Give the rule a name");
  } else if (byteLength(draft.name.trim()) > MAX_RULE_NAME_BYTES) {
    report("name", `This name is too long, use ${MAX_RULE_NAME_BYTES} letters or fewer`);
  }
  return problems;
}

/** A script may decide the target itself, everything else needs an address. */
function addressProblem(draft: ForwardDraft): string | null {
  if (draft.mode === "redirect" || draft.targetIp) return null;
  if (!draft.targetInput.trim()) {
    return draft.mode === "custom_adapter" ? null : "Enter an address or a name";
  }
  return "Look the name up and choose one of its addresses";
}

/* Request -------------------------------------------------------------------- */

/** Exactly what is saved. Throws when the draft is not complete. */
export function buildForwardRequest(
  draft: ForwardDraft,
  {
    confirmed,
    enabled,
    hadPool,
  }: {
    confirmed: boolean;
    enabled: boolean;
    /** The saved rule has a list that a single address now replaces. */
    hadPool: boolean;
  },
): PortForwardRuleInput {
  const options = poolOptions(draft.mode, draft.protocol);
  const pool: PortForwardPool | undefined =
    usesPool(draft) && options
      ? buildPool(draft.incoming, draft.pool, options)
      : undefined;
  const mappings = pool
    ? []
    : pairPortExpressions(draft.incoming, draft.target);
  const direct = !pool && draft.mode !== "redirect";
  return {
    mode: draft.mode,
    address_family: draft.mode === "redirect" ? draft.addressFamily : null,
    adapter_definition_id:
      draft.mode === "custom_adapter" ? draft.adapterDefinitionId : null,
    confirmed,
    enabled,
    mappings,
    ...(pool ? { pool } : hadPool ? { pool: null } : {}),
    masquerade: draft.mode === "dnat" && draft.masquerade,
    name: draft.name.trim(),
    protocol: draft.protocol,
    target_hostname: direct ? draft.targetHostname : null,
    target_ip: direct ? draft.targetIp || null : null,
  };
}

/* Names ---------------------------------------------------------------------- */

/** "tcp-443", or "tcp-443-2" when this server already has one. */
export function suggestedRuleName(
  draft: Pick<ForwardDraft, "clientId" | "incoming" | "protocol">,
  rules: readonly PortForwardRuleListItem[],
): string {
  let first: string;
  try {
    first = formatPortRange(parsePortExpression(draft.incoming)[0]);
  } catch {
    return "";
  }
  const base = `${draft.protocol === "both" ? "port" : draft.protocol}-${first}`;
  const taken = namesOn(draft.clientId, rules);
  if (!taken.has(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    if (!taken.has(`${base}-${suffix}`)) return `${base}-${suffix}`;
  }
}

export function duplicateName(
  rule: PortForwardRuleRecord,
  rules: readonly PortForwardRuleListItem[],
): string {
  const taken = namesOn(rule.client_id, rules);
  for (let suffix = 1; ; suffix += 1) {
    const candidate = fitted(rule.name, suffix === 1 ? " copy" : ` copy ${suffix}`);
    if (!taken.has(candidate)) return candidate;
  }
}

function namesOn(
  clientId: string,
  rules: readonly PortForwardRuleListItem[],
): ReadonlySet<string> {
  return new Set(
    rules
      .filter((rule) => rule.client_id === clientId)
      .map((rule) => rule.name),
  );
}

function fitted(name: string, suffix: string): string {
  const letters = Array.from(name.trim());
  while (
    letters.length > 0 &&
    byteLength(`${letters.join("")}${suffix}`) > MAX_RULE_NAME_BYTES
  ) {
    letters.pop();
  }
  return `${letters.join("")}${suffix}`;
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/* Rules in the list ------------------------------------------------------------ */

export type DamagedRule = Extract<
  PortForwardRuleListItem,
  { configuration_error: string }
>;

export function isDamaged(rule: PortForwardRuleListItem): rule is DamagedRule {
  return "configuration_error" in rule;
}

/** Saved but never turned on: no server knows about it, so it goes at once. */
export function neverApplied(rule: PortForwardRuleRecord): boolean {
  return !rule.enabled && rule.revision === 1 && !rule.deleted_at;
}
