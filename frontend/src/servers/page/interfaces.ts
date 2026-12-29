import { selectedNetworkRates } from "../../networkRateSelection";
import type {
  JobOutputRecord,
  TelemetryNetworkRateRecord,
  TelemetryTunnelRecord,
  TrafficAccountingRecord,
  TrafficAccountingSelectorBreakdown,
  VpsRuleValueRecord,
} from "../../types";
import { decodeOutputPreview } from "../../utils";
import { trafficProblem } from "../serverTraffic";

/** What a server said about one of its interfaces when it was asked. */
export type InterfaceFacts = {
  addresses: string[];
  mac: string | null;
  mtu: number | null;
  name: string;
  /** Bytes since the interface came up. */
  receivedBytes: number | null;
  sentBytes: number | null;
  state: string | null;
};

export type InterfaceReading = {
  interfaces: InterfaceFacts[];
  observedAt: string | null;
  /** Parts of the answer that the server could not find out. */
  problems: string[];
};

export type InterfaceRow = {
  facts: InterfaceFacts | null;
  /** Counted for the traffic of this cycle, one entry for each choice. */
  counted: TrafficAccountingSelectorBreakdown[];
  /** Part of the speed shown for the server. */
  inSpeed: boolean;
  name: string;
  /** Bits per second. */
  received: number | null;
  sent: number | null;
  state: "down" | "unknown" | "up";
  tunnel: TelemetryTunnelRecord | null;
};

const NAMES = new Intl.Collator(undefined, { numeric: true });

/**
 * Every interface the console has heard of, whichever source named it. Those
 * that count for the speed or the traffic come first.
 */
export function interfaceRows({
  rates,
  reading,
  rules,
  traffic,
  tunnels,
}: {
  /** The newest rate of every interface of this server. */
  rates: readonly TelemetryNetworkRateRecord[];
  reading: InterfaceReading | null;
  /** The server's own rules. Empty while they are not known. */
  rules: readonly VpsRuleValueRecord[];
  traffic: TrafficAccountingRecord | null;
  tunnels: readonly TelemetryTunnelRecord[];
}): InterfaceRow[] {
  const inSpeed = new Set(
    selectedNetworkRates([...rates], [...rules]).map((rate) => rate.interface),
  );
  const factsByName = new Map(
    reading?.interfaces.map((facts) => [facts.name, facts]),
  );
  const rateByName = new Map(rates.map((rate) => [rate.interface, rate]));
  const tunnelByName = new Map(
    tunnels.map((tunnel) => [tunnel.interface, tunnel]),
  );
  const counted = new Map<string, TrafficAccountingSelectorBreakdown[]>();
  for (const entry of traffic?.selector_breakdown ?? []) {
    counted.set(entry.interface, [
      ...(counted.get(entry.interface) ?? []),
      entry,
    ]);
  }
  const names = new Set([
    ...counted.keys(),
    ...rateByName.keys(),
    ...tunnelByName.keys(),
    ...factsByName.keys(),
  ]);
  return [...names]
    .map((name): InterfaceRow => {
      const facts = factsByName.get(name) ?? null;
      const tunnel = tunnelByName.get(name) ?? null;
      const rate = rateByName.get(name);
      return {
        counted: counted.get(name) ?? [],
        facts,
        inSpeed: inSpeed.has(name),
        name,
        received: rate?.rx_bps_avg ?? null,
        sent: rate?.tx_bps_avg ?? null,
        state: linkState(tunnel?.operstate ?? facts?.state ?? null),
        tunnel,
      };
    })
    .sort(
      (left, right) =>
        Number(matters(right)) - Number(matters(left)) ||
        NAMES.compare(left.name, right.name),
    );
}

function matters(row: InterfaceRow): boolean {
  return row.inSpeed || row.counted.length > 0;
}

/** The kernel says "unknown" for interfaces without a carrier, such as tunnels. */
function linkState(operstate: string | null): InterfaceRow["state"] {
  if (operstate === "up") return "up";
  return operstate === "down" || operstate === "lowerlayerdown"
    ? "down"
    : "unknown";
}

/** Both ways, or only the one that was chosen. */
export function countedBytes(
  entry: TrafficAccountingSelectorBreakdown,
): number {
  switch (entry.direction) {
    case "rx":
      return entry.cycle_rx_bytes;
    case "tx":
      return entry.cycle_tx_bytes;
    default:
      return entry.cycle_total_bytes;
  }
}

/** Why an interface that should be counted is not, or null. */
export function countingProblem(row: InterfaceRow): string | null {
  const problem = row.counted.find(({ state }) => state !== "ok");
  if (!problem) return null;
  return trafficProblem(problem.incomplete_reasons[0]) ?? "Not counted yet";
}

/* The answer of the server ----------------------------------------------------- */

/** Reads the newest usable answer out of the output of a job. */
export function readInterfaces(
  outputs: readonly JobOutputRecord[],
): InterfaceReading | null {
  for (const output of [...outputs].reverse()) {
    if (output.stream !== "status" || !output.data_base64) continue;
    const answer = parseAnswer(decodeOutputPreview(output.data_base64));
    if (answer) return answer;
  }
  return null;
}

const SOURCES: ReadonlyArray<readonly [string, string]> = [
  ["sysfs_source", "State, MTU and MAC addresses"],
  ["counter_source", "Traffic since start"],
  ["address_source", "IP addresses"],
];

function parseAnswer(text: string): InterfaceReading | null {
  let answer: Record<string, unknown> | null = null;
  try {
    answer = record(JSON.parse(text));
  } catch {
    return null;
  }
  if (
    answer?.type !== "network_interfaces" ||
    !Array.isArray(answer.interfaces)
  ) {
    return null;
  }
  const observed = answer.observed_unix;
  const status = answer;
  return {
    interfaces: answer.interfaces.flatMap(
      (entry) => facts(record(entry)) ?? [],
    ),
    observedAt:
      typeof observed === "number"
        ? new Date(observed * 1000).toISOString()
        : null,
    problems: SOURCES.flatMap(([key, label]) => {
      const source = record(status[key]);
      if (!source?.status || source.status === "ok") return [];
      const reason =
        typeof source.error === "string" ? source.error.trim() : "";
      return [reason ? `${label}: ${reason}` : `${label} could not be read`];
    }),
  };
}

function facts(entry: Record<string, unknown> | null): InterfaceFacts | null {
  if (typeof entry?.name !== "string" || !entry.name) return null;
  const flags = Array.isArray(entry.flags) ? entry.flags : [];
  return {
    addresses: (Array.isArray(entry.addresses) ? entry.addresses : []).flatMap(
      (value) => {
        const address = record(value);
        if (typeof address?.address !== "string") return [];
        return [
          typeof address.prefix_len === "number"
            ? `${address.address}/${address.prefix_len}`
            : address.address,
        ];
      },
    ),
    mac: typeof entry.mac === "string" ? entry.mac : null,
    mtu: number(entry.mtu),
    name: entry.name,
    receivedBytes: number(entry.rx_bytes),
    sentBytes: number(entry.tx_bytes),
    state:
      typeof entry.operstate === "string"
        ? entry.operstate
        : flags.includes("up")
          ? "up"
          : null,
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function number(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
