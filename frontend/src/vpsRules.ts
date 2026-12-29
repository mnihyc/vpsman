import type { VpsRuleValueRecord } from "./types";

export const VPS_RULE_KEYS = [
  "product.name",
  "billing.price",
  "billing.cycle",
  "network.port_speed",
  "network.interfaces",
  "network.rate.interfaces",
  "traffic.reset_day",
  "traffic.quota.total",
  "traffic.quota.rx",
  "traffic.quota.tx",
  "traffic.selectors",
] as const;

export type VpsRuleKey = (typeof VPS_RULE_KEYS)[number];
export type VpsRuleOrderedKind = "billing_price" | "bytes" | "day" | "speed";

export type VpsRuleFieldDefinition = {
  help: string;
  key: VpsRuleKey;
  label: string;
  orderedKind?: VpsRuleOrderedKind;
};

export const NETWORK_RATE_TRAFFIC_SELECTOR_REFERENCE_SYNTAX =
  "[traffic.selectors]";

export const VPS_RULE_FIELD_DEFINITIONS: readonly VpsRuleFieldDefinition[] = [
  {
    help: "Plan name, shown beside the provider.",
    key: "product.name",
    label: "Product",
  },
  {
    help: "What the plan costs. Home adds up what is due soon.",
    key: "billing.price",
    label: "Price",
    orderedKind: "billing_price",
  },
  {
    help: "When the plan has to be paid again. Traffic has its own reset day.",
    key: "billing.cycle",
    label: "Renews on",
  },
  {
    help: "Shown on cards and in lists. It does not limit the server.",
    key: "network.port_speed",
    label: "Port speed",
    orderedKind: "speed",
  },
  {
    help: "The interfaces this server is measured by. No others count for speed or traffic.",
    key: "network.interfaces",
    label: "Interfaces to use",
  },
  {
    help: "What the live speed of the server adds up.",
    key: "network.rate.interfaces",
    label: "Interfaces for live speed",
  },
  {
    help: "When a new period begins. In a shorter month, day 31 is its last day.",
    key: "traffic.reset_day",
    label: "Traffic resets on",
    orderedKind: "day",
  },
  {
    help: "Traffic included until the next reset.",
    key: "traffic.quota.total",
    label: "Traffic quota",
    orderedKind: "bytes",
  },
  {
    help: "Only for plans that limit received traffic.",
    key: "traffic.quota.rx",
    label: "Receive quota",
    orderedKind: "bytes",
  },
  {
    help: "Only for plans that limit sent traffic.",
    key: "traffic.quota.tx",
    label: "Send quota",
    orderedKind: "bytes",
  },
  {
    help: "What counts against the quota. Many providers count only what is sent, or the larger of both directions.",
    key: "traffic.selectors",
    label: "Counted interfaces",
  },
];

const RULE_DEFINITION_BY_KEY = new Map(
  VPS_RULE_FIELD_DEFINITIONS.map((definition) => [definition.key, definition]),
);
const MAX_I64 = 9_223_372_036_854_775_807n;
const MAX_VPS_RULE_VALUE_BYTES = 4_096;
const MAX_PRODUCT_NAME_BYTES = 160;
const MAX_TRAFFIC_INTERFACE_BYTES = 128;
const MAX_TRAFFIC_SELECTOR_ITEMS = 16;

const QUOTA_MULTIPLIERS: Readonly<Record<string, bigint>> = {
  "": 1n,
  b: 1n,
  gb: 1_000_000_000n,
  gib: 1_073_741_824n,
  kb: 1_000n,
  kib: 1_024n,
  mb: 1_000_000n,
  mib: 1_048_576n,
  tb: 1_000_000_000_000n,
  tib: 1_099_511_627_776n,
};

const SPEED_MULTIPLIERS: Readonly<Record<string, bigint>> = {
  bps: 1n,
  gbps: 1_000_000_000n,
  kbps: 1_000n,
  mbps: 1_000_000n,
  tbps: 1_000_000_000_000n,
};

export function isVpsRuleKey(value: string): value is VpsRuleKey {
  return VPS_RULE_KEYS.includes(value as VpsRuleKey);
}

export function vpsRuleDefinition(
  key: string,
): VpsRuleFieldDefinition | undefined {
  return RULE_DEFINITION_BY_KEY.get(key as VpsRuleKey);
}

export function indexVpsRulesByClient(
  rows: readonly VpsRuleValueRecord[],
): ReadonlyMap<string, readonly VpsRuleValueRecord[]> {
  const byClient = new Map<string, VpsRuleValueRecord[]>();
  for (const row of rows) {
    const existing = byClient.get(row.client_id);
    if (existing) {
      existing.push(row);
    } else {
      byClient.set(row.client_id, [row]);
    }
  }
  return byClient;
}

export function productNameFromVpsRules(
  rows: readonly VpsRuleValueRecord[],
  clientId: string,
): string | null {
  return (
    rows.find((row) => row.client_id === clientId && row.key === "product.name")
      ?.value_raw ?? null
  );
}

/**
 * Canonicalizes the operator-facing text shape shared by rule editing and
 * selector equality. Validation remains authoritative on the control plane.
 */
export function normalizeVpsRuleValue(
  key: string,
  input: string | null,
): string {
  const trimmed = input?.trim() ?? "";
  return tryNormalizeVpsRuleValue(key, input) ?? trimmed;
}

export function tryNormalizeVpsRuleValue(
  key: string,
  input: string | null,
): string | null {
  const raw = input ?? "";
  const trimmed = raw.trim();
  if (!isVpsRuleKey(key)) return null;
  if (utf8ByteLength(raw) > MAX_VPS_RULE_VALUE_BYTES) {
    return null;
  }
  if (key === "product.name") {
    const canonical = raw
      .replace(/\p{White_Space}+/gu, " ")
      .replace(/^ +| +$/g, "");
    return canonical &&
      !/[\p{Cc}\p{Cs}]/u.test(canonical) &&
      utf8ByteLength(canonical) <= MAX_PRODUCT_NAME_BYTES
      ? canonical
      : null;
  }
  if (!trimmed) return null;
  if (trimmed === "-1") {
    return key === "billing.price" ||
      key === "traffic.reset_day" ||
      key.startsWith("traffic.quota.")
      ? trimmed
      : null;
  }
  if (key === "billing.price") {
    const compact = trimmed.replace(/\s+/g, "");
    if (compact === "-1") return "-1";
    const match = trimmed.match(
      /^(\d+)(?:\.(\d{0,2}))?\s*([^/\s]+)\s*\/\s*(m|q|h|hy|y)$/i,
    );
    if (!match || match[1].length > 9) return null;
    const whole = match[1].replace(/^0+(?=\d)/, "");
    const fraction = (match[2] ?? "").padEnd(2, "0");
    const periodInput = match[4].toLowerCase();
    const period = periodInput === "h" ? "hy" : periodInput;
    const currency = normalizedBillingCurrencyDisplay(match[3]);
    return currency ? `${whole}.${fraction} ${currency}/${period}` : null;
  }
  if (key === "billing.cycle") {
    const match = trimmed.match(/^(\+?\d+)(?:\s*-\s*(\+?\d+))?$/);
    if (!match) return null;
    const first = Number(match[1]);
    const day = match[2] ? Number(match[2]) : first;
    const month = match[2] ? first : null;
    if (day < 1 || day > 31 || (month !== null && (month < 1 || month > 12))) {
      return null;
    }
    if (month !== null) {
      const maximumDay =
        month === 2 ? 29 : [4, 6, 9, 11].includes(month) ? 30 : 31;
      if (day > maximumDay) return null;
    }
    return month === null
      ? String(day)
      : `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  if (key === "network.port_speed") {
    return parsePortSpeed(trimmed)?.canonical ?? null;
  }
  if (key.startsWith("traffic.quota.")) {
    return parseTrafficQuota(trimmed)?.canonical ?? null;
  }
  if (key === "traffic.reset_day") {
    const match = trimmed.match(/^([+-]?\d+)(?:\s+(\d{2}):(\d{2}))?$/);
    if (!match) return null;
    const day = Number(match[1]);
    if (day === -1) return match[2] === undefined ? "-1" : null;
    const hour = match[2] === undefined ? 0 : Number(match[2]);
    const minute = match[3] === undefined ? 0 : Number(match[3]);
    if (
      day < 1 ||
      day > 31 ||
      hour < 0 ||
      hour > 23 ||
      minute < 0 ||
      minute > 59
    ) {
      return null;
    }
    return `${day} ${String(hour).padStart(2, "0")}:00`;
  }
  if (key === "network.interfaces") {
    return normalizeNetworkInterfacePatterns(trimmed);
  }
  if (key === "traffic.selectors" || key === "network.rate.interfaces") {
    if (trimmed === "*") return "*";
    if (key === "network.rate.interfaces" && trimmed === "[]") return "[]";
    if (
      key === "network.rate.interfaces" &&
      trimmed === NETWORK_RATE_TRAFFIC_SELECTOR_REFERENCE_SYNTAX
    ) {
      return trimmed;
    }
    return normalizeTrafficSelectorList(
      trimmed,
      key === "network.rate.interfaces",
    );
  }
  return null;
}

function normalizedBillingCurrencyDisplay(input: string): string | null {
  if (input === "￥") return "¥";
  if (input === "$" || input === "¥" || input === "€" || input === "£") {
    return input;
  }
  return /^[A-Za-z]{3}$/.test(input) ? input.toUpperCase() : null;
}

type ParsedTrafficSelector = {
  canonical: string;
  directionMask: number;
  interfaceName: string;
  source: "host" | "tunnel";
};

type ParsedScaledRuleValue = {
  canonical: string;
  value: bigint;
};

export function vpsRuleOrderedIntegerValue(
  key: string,
  input: string,
): bigint | null {
  if (key.startsWith("traffic.quota.")) {
    return parseTrafficQuota(input)?.value ?? null;
  }
  if (key === "network.port_speed") {
    return parsePortSpeed(input)?.value ?? null;
  }
  if (key === "traffic.reset_day") {
    const canonical = tryNormalizeVpsRuleValue(key, input);
    return canonical && canonical !== "-1"
      ? BigInt(canonical.slice(0, canonical.indexOf(" ")))
      : null;
  }
  return null;
}

function parseTrafficQuota(input: string): ParsedScaledRuleValue | null {
  const match = input.trim().match(/^(\d+)(?:\.(\d*))?\s*([A-Za-z]*)$/);
  if (!match) return null;
  const whole = match[1];
  const fraction = match[2] ?? "";
  if (![...whole, ...fraction].some((digit) => digit !== "0")) {
    return null;
  }
  const unitInput = match[3].toLowerCase();
  const multiplier = QUOTA_MULTIPLIERS[unitInput];
  if (multiplier === undefined) return null;
  const value = scaledDecimalInteger(whole, fraction, multiplier, true);
  if (value === null || value > MAX_I64) return null;
  const normalizedUnit =
    unitInput === ""
      ? ""
      : unitInput === "b"
        ? "B"
        : unitInput.endsWith("ib")
          ? `${unitInput[0].toUpperCase()}iB`
          : `${unitInput[0].toUpperCase()}B`;
  return {
    canonical: `${normalizeDecimalParts(whole, fraction)}${normalizedUnit}`,
    value,
  };
}

function parsePortSpeed(input: string): ParsedScaledRuleValue | null {
  const match = input
    .trim()
    .match(/^(\d+)(?:\.(\d{0,3}))?\s*(bps|kbps|mbps|gbps|tbps)$/i);
  if (!match) return null;
  const whole = match[1];
  const fraction = match[2] ?? "";
  const unitInput = match[3].toLowerCase();
  const value = scaledDecimalInteger(
    whole,
    fraction,
    SPEED_MULTIPLIERS[unitInput],
    false,
  );
  if (value === null || value <= 0n || value > MAX_I64) return null;
  const unit = unitInput === "bps" ? "bps" : `${unitInput[0].toUpperCase()}bps`;
  return {
    canonical: `${normalizeDecimalParts(whole, fraction)} ${unit}`,
    value,
  };
}

function scaledDecimalInteger(
  whole: string,
  fraction: string,
  multiplier: bigint | undefined,
  roundHalfUp: boolean,
): bigint | null {
  if (multiplier === undefined) return null;
  try {
    const scale = 10n ** BigInt(fraction.length);
    const digits = `${whole}${fraction}`;
    const scaled = BigInt(digits) * multiplier;
    const quotient = scaled / scale;
    const remainder = scaled % scale;
    return roundHalfUp && remainder * 2n >= scale ? quotient + 1n : quotient;
  } catch {
    return null;
  }
}

function normalizeDecimalParts(
  wholeInput: string,
  fractionInput: string,
): string {
  const whole = wholeInput.replace(/^0+(?=\d)/, "");
  const fraction = fractionInput.replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

function normalizeTrafficSelectorList(
  input: string,
  hostOnly: boolean,
): string | null {
  const selectors = input.split(",").map(parseTrafficSelectorText);
  if (
    selectors.length > MAX_TRAFFIC_SELECTOR_ITEMS ||
    selectors.some((selector) => !selector)
  ) {
    return null;
  }
  const canonical = new Set<string>();
  const selectedDirections = new Map<string, number>();
  for (const selector of selectors as ParsedTrafficSelector[]) {
    if (hostOnly && selector.source !== "host") return null;
    if (canonical.has(selector.canonical)) return null;
    canonical.add(selector.canonical);
    const identity = `${selector.source}\0${selector.interfaceName}`;
    const selected = selectedDirections.get(identity) ?? 0;
    if ((selected & selector.directionMask) !== 0) return null;
    selectedDirections.set(identity, selected | selector.directionMask);
  }
  return (selectors as ParsedTrafficSelector[])
    .map((selector) => selector.canonical)
    .join(",");
}

function normalizeNetworkInterfacePatterns(input: string): string | null {
  if (input === "*") return "*";
  const patterns = input.split(",").map((pattern) => pattern.trim());
  if (
    patterns.length === 0 ||
    patterns.length > MAX_TRAFFIC_SELECTOR_ITEMS ||
    patterns.some(
      (pattern) =>
        !pattern ||
        utf8ByteLength(pattern) > MAX_TRAFFIC_INTERFACE_BYTES ||
        /[,+:\s\p{Cc}]/u.test(pattern) ||
        (pattern.includes("*") &&
          (!pattern.endsWith("*") || pattern.indexOf("*") !== pattern.length - 1)),
    ) ||
    new Set(patterns).size !== patterns.length
  ) {
    return null;
  }
  return patterns.join(",");
}

function parseTrafficSelectorText(input: string): ParsedTrafficSelector | null {
  const compact = input.trim();
  const sourceSeparator = compact.indexOf(":");
  const hasSource = sourceSeparator >= 0;
  const source = (
    hasSource ? compact.slice(0, sourceSeparator).trim() : "host"
  ).toLowerCase();
  const rest = (
    hasSource ? compact.slice(sourceSeparator + 1) : compact
  ).trim();
  const directionSeparator = rest.indexOf("+");
  const interfaceName = (
    directionSeparator >= 0 ? rest.slice(0, directionSeparator) : rest
  ).trim();
  const directionInput =
    directionSeparator >= 0 ? rest.slice(directionSeparator + 1) : undefined;
  const directionToken = (directionInput ?? "total").trim().toLowerCase();
  const direction =
    directionToken === "rx+tx" || directionToken === "tx+rx"
      ? "total"
      : directionToken === "rx/tx" || directionToken === "tx/rx"
        ? "tx/rx"
        : directionToken;
  if (
    !interfaceName ||
    utf8ByteLength(interfaceName) > MAX_TRAFFIC_INTERFACE_BYTES ||
    /[,*+:\s\p{Cc}]/u.test(interfaceName) ||
    !new Set(["host", "tunnel"]).has(source) ||
    !new Set(["rx", "tx", "total", "tx/rx"]).has(direction)
  ) {
    return null;
  }
  const sourcePrefix = source === "host" ? "" : `${source}:`;
  const directionSuffix = direction === "total" ? "" : `+${direction}`;
  return {
    canonical: `${sourcePrefix}${interfaceName}${directionSuffix}`,
    directionMask: direction === "rx" ? 1 : direction === "tx" ? 2 : 3,
    interfaceName,
    source: source as "host" | "tunnel",
  };
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}
