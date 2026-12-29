import { formatPortRange, parsePortExpression } from "./portForwarding";
import type {
  PortForwardMode,
  PortForwardPool,
  PortForwardPoolStrategy,
  PortForwardProtocol,
  PortForwardUpstream,
} from "./types";

/** Forwarding to several addresses: the draft, its checks and the request. */

export const POOL_STRATEGIES: Record<
  PortForwardPoolStrategy,
  { hint: string; label: string }
> = {
  consistent_source_ip_hash: {
    hint: "Like source IP hash, but fewer clients move when the list changes.",
    label: "Consistent source IP hash",
  },
  least_connections: {
    hint: "The address with the fewest open connections gets the next one, adjusted by weight.",
    label: "Least connections",
  },
  random: {
    hint: "Every new connection picks one at random, more often one with a higher weight.",
    label: "Random",
  },
  round_robin: {
    hint: "New connections go to the addresses in turn, more often to those with a higher weight.",
    label: "Round-robin",
  },
  source_ip_hash: {
    hint: "A client keeps its address as long as the list stays the same. Clients behind one NAT count as one.",
    label: "Source IP hash",
  },
};

export type UpstreamDraft = {
  address: string;
  enabled: boolean;
  failureMode: "default" | "off" | "temporary";
  hostname: string | null;
  id: string;
  ports: string;
  retryAfter: string;
  role: "backup" | "primary";
  threshold: string;
  weight: string;
  window: string;
};

export type PoolDraft = {
  connectTimeout: string;
  maxAttempts: string;
  retryBudget: string;
  retryMode: "connect_failure" | "default" | "off";
  strategy: PortForwardPoolStrategy;
  upstreams: UpstreamDraft[];
};

export function newUpstream(values: Partial<UpstreamDraft> = {}): UpstreamDraft {
  return {
    address: "",
    enabled: true,
    failureMode: "default",
    hostname: null,
    id: crypto.randomUUID(),
    ports: "",
    retryAfter: "10",
    role: "primary",
    threshold: "1",
    weight: "1",
    window: "10",
    ...values,
  };
}

export function newPool(): PoolDraft {
  return {
    connectTimeout: "",
    maxAttempts: "",
    retryBudget: "",
    retryMode: "default",
    strategy: "round_robin",
    upstreams: [newUpstream()],
  };
}

export function poolDraftFromSaved(pool: PortForwardPool): PoolDraft {
  return {
    connectTimeout: String(pool.connect_timeout_secs ?? ""),
    maxAttempts: String(pool.retry_policy?.max_attempts ?? ""),
    retryBudget: String(pool.retry_policy?.retry_budget_secs ?? ""),
    retryMode: pool.retry_policy?.mode ?? "default",
    strategy: pool.strategy,
    upstreams: pool.upstreams.map((row) =>
      newUpstream({
        address: row.target_ip,
        enabled: row.enabled,
        failureMode: row.failure_policy?.mode ?? "default",
        hostname: row.target_hostname ?? null,
        id: row.id,
        ports: formatPortRange(row.ports),
        retryAfter: String(row.failure_policy?.retry_after_secs ?? 10),
        role: row.role,
        threshold: String(row.failure_policy?.threshold ?? 1),
        weight: String(row.weight),
        window: String(row.failure_policy?.window_secs ?? 10),
      }),
    ),
  };
}

/**
 * What the form offers. It follows the kind of rule alone, never what a server
 * reported or what somebody says a script can do.
 */
export type PortForwardPoolOptions = {
  /** Strategies that can keep some addresses as backups. */
  backupStrategies: PortForwardPoolStrategy[];
  /** A script that forwards TCP can watch and retry connections. */
  connections: boolean;
  /** IPv4 and IPv6 addresses side by side. */
  mixedFamilies: boolean;
  mode: PortForwardMode;
  strategies: PortForwardPoolStrategy[];
};

export function poolOptions(
  mode: PortForwardMode,
  protocol: PortForwardProtocol,
): PortForwardPoolOptions | null {
  if (mode === "redirect") return null;
  const custom = mode === "custom_adapter";
  return {
    backupStrategies: custom ? ["round_robin", "least_connections"] : [],
    connections: custom && protocol === "tcp",
    mixedFamilies: custom,
    mode,
    strategies: custom
      ? [
          "round_robin",
          "least_connections",
          "source_ip_hash",
          "consistent_source_ip_hash",
          "random",
        ]
      : ["round_robin", "random", "source_ip_hash"],
  };
}

export function allowsBackup(
  draft: PoolDraft,
  options: PortForwardPoolOptions,
): boolean {
  return options.backupStrategies.includes(draft.strategy);
}

/** Leaving out a failing target only makes sense when there is another one. */
export function allowsExclusion(
  draft: PoolDraft,
  options: PortForwardPoolOptions,
): boolean {
  if (!options.connections) return false;
  const targets = draft.upstreams.reduce((count, row) => {
    if (!literalIpFamily(row.address)) return count;
    try {
      return (
        count +
        parsePortExpression(row.ports).reduce(
          (total, range) => total + range.end - range.start + 1,
          0,
        )
      );
    } catch {
      return count;
    }
  }, 0);
  return targets >= 2;
}

export function literalIpFamily(value: string): "ipv4" | "ipv6" | null {
  const input = value.trim();
  const ipv4 = input.split(".");
  if (
    ipv4.length === 4 &&
    ipv4.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
  ) {
    return "ipv4";
  }
  if (input.includes(":") && /^[0-9a-f:.]+$/i.test(input)) {
    try {
      new URL(`http://[${input}]/`);
      return "ipv6";
    } catch {
      return null;
    }
  }
  return null;
}

export function normalizedIp(value: string): string {
  const family = literalIpFamily(value);
  if (family === "ipv4") return value.trim().split(".").map(Number).join(".");
  if (family === "ipv6") {
    return new URL(`http://[${value.trim()}]/`).hostname.slice(1, -1);
  }
  return value.trim();
}

const MAX_NUMBER = 0xffffffff;

function positiveInteger(value: string, label: string): number {
  if (
    !/^\d+$/.test(value) ||
    !Number.isSafeInteger(Number(value)) ||
    Number(value) < 1 ||
    Number(value) > MAX_NUMBER
  ) {
    throw new Error(`${label}: enter a whole number from 1 to ${MAX_NUMBER}`);
  }
  return Number(value);
}

/** What is wrong with one row, or null. */
export function upstreamError(
  row: UpstreamDraft,
  excludes: boolean,
): string | null {
  try {
    if (!literalIpFamily(row.address)) {
      throw new Error(
        row.address.trim()
          ? "Look the name up and choose its addresses"
          : "Enter an address or a name",
      );
    }
    if (parsePortExpression(row.ports).length !== 1) {
      throw new Error("Use one port or one range in each row");
    }
    positiveInteger(row.weight, "Weight");
    if (excludes && row.failureMode === "temporary") {
      positiveInteger(row.threshold, "Failures");
      positiveInteger(row.window, "Time");
    }
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

export function buildPool(
  incoming: string,
  draft: PoolDraft,
  options: PortForwardPoolOptions,
): PortForwardPool {
  const ranges = parsePortExpression(incoming);
  if (!options.strategies.includes(draft.strategy)) {
    throw new Error("Choose how connections are spread");
  }
  if (!draft.upstreams.length) throw new Error("Add at least one address");
  if (draft.upstreams.length > 256) {
    throw new Error("Use no more than 256 addresses");
  }
  if (
    !allowsBackup(draft, options) &&
    draft.upstreams.some((row) => row.role === "backup")
  ) {
    throw new Error(
      "This way of spreading has no backups. Choose round-robin or least connections in a script, or remove the backup addresses",
    );
  }
  const excludes = allowsExclusion(draft, options);
  const upstreams: PortForwardUpstream[] = draft.upstreams.map((row, index) => {
    const error = upstreamError(row, excludes);
    if (error) throw new Error(`Row ${index + 1}: ${error}`);
    return {
      id: row.id,
      target_ip: normalizedIp(row.address),
      target_hostname: row.hostname,
      ports: parsePortExpression(row.ports)[0]!,
      weight: Number(row.weight),
      enabled: row.enabled,
      role: row.role,
      ...(excludes && row.failureMode !== "default"
        ? {
            failure_policy:
              row.failureMode === "off"
                ? { mode: "off" as const }
                : {
                    mode: "temporary" as const,
                    threshold: Number(row.threshold),
                    window_secs: Number(row.window),
                    // Scripts count failures and keep a target out for the
                    // same time, so there is one number for both.
                    retry_after_secs: Number(row.window),
                  },
          }
        : {}),
    };
  });
  if (!upstreams.some((row) => row.enabled)) {
    throw new Error("Switch at least one address on");
  }
  if (!upstreams.some((row) => row.role === "primary")) {
    throw new Error("At least one address has to be primary");
  }
  const families = new Set(upstreams.map((row) => literalIpFamily(row.target_ip)));
  if (!options.mixedFamilies && families.size > 1) {
    throw new Error(
      "Use only IPv4 or only IPv6 addresses here, and a second rule for the others",
    );
  }
  upstreams.forEach((current, index) => {
    const duplicate = upstreams
      .slice(0, index)
      .findIndex(
        (other) =>
          other.target_ip === current.target_ip &&
          other.ports.start <= current.ports.end &&
          current.ports.start <= other.ports.end,
      );
    if (duplicate >= 0) {
      throw new Error(
        `Rows ${duplicate + 1} and ${index + 1} overlap at ${current.target_ip}. Change the ports, or use the weight instead`,
      );
    }
  });
  const totalWeight = upstreams
    .filter((row) => row.enabled)
    .reduce(
      (sum, row) => sum + (row.ports.end - row.ports.start + 1) * row.weight,
      0,
    );
  if (options.mode === "dnat" && totalWeight > MAX_NUMBER) {
    throw new Error(`The weights add up to more than ${MAX_NUMBER}. Use smaller ones`);
  }
  const pool: PortForwardPool = {
    incoming: ranges,
    strategy: draft.strategy,
    upstreams,
  };
  if (!options.connections) return pool;
  if (draft.connectTimeout) {
    pool.connect_timeout_secs = positiveInteger(
      draft.connectTimeout,
      "Connect within",
    );
  }
  if (draft.retryMode !== "default") {
    pool.retry_policy = { mode: draft.retryMode };
    if (draft.retryMode === "connect_failure") {
      for (const [key, value, label] of [
        ["max_attempts", draft.maxAttempts, "Attempts"],
        ["retry_budget_secs", draft.retryBudget, "Keep trying for"],
      ] as const) {
        if (value) pool.retry_policy[key] = positiveInteger(value, label);
      }
    }
  }
  return pool;
}
