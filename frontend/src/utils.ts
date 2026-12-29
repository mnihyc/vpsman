import type {
  ActiveView,
  JsonValue,
  LifecycleOutcomeRecord,
  OperatorPreferences,
  WsEvent,
} from "./types";

export function parseWsEvent(value: unknown): WsEvent | null {
  if (typeof value !== "string") {
    return null;
  }
  try {
    const parsed = JSON.parse(value) as Partial<WsEvent>;
    if (typeof parsed.type !== "string") {
      return null;
    }
    return parsed as WsEvent;
  } catch {
    return null;
  }
}

export async function retainMutationSuccessAfterRefresh(
  refresh: () => Promise<void>,
): Promise<void> {
  try {
    await refresh();
  } catch {
    // Refresh loaders expose their own error/evidence state. A completed
    // mutation must not be reported as failed or invite a duplicate retry.
  }
}

export type VpsNameDisplayMode = "name" | "name_id_suffix";

export const DEFAULT_VPS_NAME_DISPLAY_MODE: VpsNameDisplayMode =
  "name_id_suffix";

export const DEFAULT_OPERATOR_PREFERENCES: OperatorPreferences = {
  agent_install_mode: "root",
  bulk_output_compare_mode: "binary",
  dashboard_curve_exclusions: [],
  dashboard_network_top_limit: 8,
  dashboard_resource_top_limit: 8,
  byte_unit_display_mode: "decimal",
  fleet_location_display_mode: "country_only",
  fleet_tag_visibility_overrides: {},
  gateway_endpoints: "",
  gateway_server_public_key_hex: null,
  language: "en",
  review_prompt_mode: "inline",
  show_country_flags: true,
  sidebar_subpanel_default: "active",
  timezone: null,
  vps_name_display_mode: DEFAULT_VPS_NAME_DISPLAY_MODE,
};

export function sanitizeOperatorPreferences(
  preferences: Partial<OperatorPreferences> | null | undefined,
): OperatorPreferences {
  const source = preferences ?? {};
  return {
    agent_install_mode:
      source.agent_install_mode === "root" ||
      source.agent_install_mode === "user" ||
      source.agent_install_mode === "staged"
        ? source.agent_install_mode
        : DEFAULT_OPERATOR_PREFERENCES.agent_install_mode,
    bulk_output_compare_mode:
      source.bulk_output_compare_mode ??
      DEFAULT_OPERATOR_PREFERENCES.bulk_output_compare_mode,
    dashboard_curve_exclusions: Array.isArray(source.dashboard_curve_exclusions)
      ? source.dashboard_curve_exclusions
      : DEFAULT_OPERATOR_PREFERENCES.dashboard_curve_exclusions,
    dashboard_network_top_limit:
      source.dashboard_network_top_limit ??
      DEFAULT_OPERATOR_PREFERENCES.dashboard_network_top_limit,
    dashboard_resource_top_limit:
      source.dashboard_resource_top_limit ??
      DEFAULT_OPERATOR_PREFERENCES.dashboard_resource_top_limit,
    byte_unit_display_mode:
      source.byte_unit_display_mode === "binary"
        ? "binary"
        : DEFAULT_OPERATOR_PREFERENCES.byte_unit_display_mode,
    fleet_location_display_mode:
      source.fleet_location_display_mode === "country_region"
        ? "country_region"
        : DEFAULT_OPERATOR_PREFERENCES.fleet_location_display_mode,
    fleet_tag_visibility_overrides:
      source.fleet_tag_visibility_overrides &&
      typeof source.fleet_tag_visibility_overrides === "object" &&
      !Array.isArray(source.fleet_tag_visibility_overrides)
        ? source.fleet_tag_visibility_overrides
        : DEFAULT_OPERATOR_PREFERENCES.fleet_tag_visibility_overrides,
    gateway_endpoints:
      typeof source.gateway_endpoints === "string"
        ? source.gateway_endpoints
        : DEFAULT_OPERATOR_PREFERENCES.gateway_endpoints,
    gateway_server_public_key_hex:
      typeof source.gateway_server_public_key_hex === "string" ||
      source.gateway_server_public_key_hex === null
        ? source.gateway_server_public_key_hex
        : DEFAULT_OPERATOR_PREFERENCES.gateway_server_public_key_hex,
    language: source.language ?? DEFAULT_OPERATOR_PREFERENCES.language,
    review_prompt_mode:
      source.review_prompt_mode ??
      DEFAULT_OPERATOR_PREFERENCES.review_prompt_mode,
    show_country_flags:
      source.show_country_flags ??
      DEFAULT_OPERATOR_PREFERENCES.show_country_flags,
    sidebar_subpanel_default:
      source.sidebar_subpanel_default ??
      DEFAULT_OPERATOR_PREFERENCES.sidebar_subpanel_default,
    timezone:
      typeof source.timezone === "string" || source.timezone === null
        ? source.timezone
        : DEFAULT_OPERATOR_PREFERENCES.timezone,
    vps_name_display_mode:
      source.vps_name_display_mode ??
      DEFAULT_OPERATOR_PREFERENCES.vps_name_display_mode,
  };
}

export function displayNameOrUnnamed(
  displayName: string | null | undefined,
): string {
  return displayName?.trim() || "Unnamed VPS";
}

export function formatBillingRenewal(
  value: string | null | undefined,
  _periodCode?: string | null,
): string | null {
  const cycle = value?.trim();
  if (!cycle) return null;
  const day = /^(\d{1,2})$/.exec(cycle);
  if (day) return `Renews day ${Number(day[1])}`;
  const anchored = /^(\d{1,2})-(\d{1,2})$/.exec(cycle);
  if (anchored) {
    return `Renews ${anchored[1].padStart(2, "0")}-${anchored[2].padStart(2, "0")}`;
  }
  return `Renewal anchor ${cycle}`;
}

export type TrafficQuotaState = "finite" | "unlimited" | "unset";

export function trafficNonTotalSelectorDirection(traffic: {
  selector_breakdown?: Array<{ direction?: string | null }> | null;
}): "RX" | "TX" | "Max" | null {
  const directions = traffic.selector_breakdown?.map(
    ({ direction }) => direction,
  );
  if (!directions?.length || directions.some((direction) => !direction)) {
    return null;
  }
  const direction = directions[0];
  if (directions.some((candidate) => candidate !== direction)) return null;
  if (direction === "rx") return "RX";
  if (direction === "tx") return "TX";
  if (direction === "tx/rx") return "Max";
  return null;
}

export type TrafficLimitingQuota = {
  direction: "RX" | "TX" | "Total";
  percent: number;
  quota: number;
  used: number;
};

export type TrafficUnlimitedQuota = {
  direction: "RX" | "TX" | "Total";
  used: number;
};

export function trafficLimitingQuota(traffic: {
  quota_rx_bytes?: number | null;
  quota_total_bytes?: number | null;
  quota_tx_bytes?: number | null;
  rx_bytes?: number | null;
  total_bytes?: number | null;
  tx_bytes?: number | null;
}): TrafficLimitingQuota | null {
  const candidates = [
    {
      direction: "Total" as const,
      quota: traffic.quota_total_bytes,
      used: traffic.total_bytes,
    },
    {
      direction: "RX" as const,
      quota: traffic.quota_rx_bytes,
      used: traffic.rx_bytes,
    },
    {
      direction: "TX" as const,
      quota: traffic.quota_tx_bytes,
      used: traffic.tx_bytes,
    },
  ].flatMap(({ direction, quota, used }) =>
    typeof quota === "number" &&
    Number.isFinite(quota) &&
    quota > 0 &&
    typeof used === "number" &&
    Number.isFinite(used) &&
    used >= 0
      ? [{ direction, percent: (used / quota) * 100, quota, used }]
      : [],
  );
  return (
    candidates.reduce<TrafficLimitingQuota | null>(
      (limiting, candidate) =>
        limiting === null || candidate.percent > limiting.percent
          ? candidate
          : limiting,
      null,
    ) ?? null
  );
}

export function trafficQuotaState(traffic: {
  quota_rx_bytes?: number | null;
  quota_total_bytes?: number | null;
  quota_tx_bytes?: number | null;
}): TrafficQuotaState {
  const quotas = [
    traffic.quota_rx_bytes,
    traffic.quota_tx_bytes,
    traffic.quota_total_bytes,
  ];
  if (quotas.some((quota) => typeof quota === "number" && quota > 0)) {
    return "finite";
  }
  return quotas.some((quota) => quota === -1) ? "unlimited" : "unset";
}

export function trafficUnlimitedQuota(traffic: {
  quota_rx_bytes?: number | null;
  quota_total_bytes?: number | null;
  quota_tx_bytes?: number | null;
  rx_bytes?: number | null;
  total_bytes?: number | null;
  tx_bytes?: number | null;
}): TrafficUnlimitedQuota | null {
  const candidates = [
    {
      direction: "Total" as const,
      quota: traffic.quota_total_bytes,
      used: traffic.total_bytes,
    },
    {
      direction: "RX" as const,
      quota: traffic.quota_rx_bytes,
      used: traffic.rx_bytes,
    },
    {
      direction: "TX" as const,
      quota: traffic.quota_tx_bytes,
      used: traffic.tx_bytes,
    },
  ];
  for (const candidate of candidates) {
    if (
      candidate.quota === -1 &&
      typeof candidate.used === "number" &&
      Number.isFinite(candidate.used) &&
      candidate.used >= 0
    ) {
      return { direction: candidate.direction, used: candidate.used };
    }
  }
  return null;
}

export function formatVirtualizationLabel(value: string): string {
  const normalized = value.trim().toLocaleLowerCase();
  const labels: Record<string, string> = {
    "cloud-hypervisor": "Cloud Hypervisor",
    bhyve: "bhyve",
    bochs: "Bochs",
    docker: "Docker",
    firecracker: "Firecracker",
    "hyper-v": "Hyper-V",
    kvm: "KVM",
    lxc: "LXC",
    openvz: "OpenVZ",
    parallels: "Parallels",
    podman: "Podman",
    qemu: "QEMU",
    virtualbox: "VirtualBox",
    vmware: "VMware",
    wsl: "WSL",
    xen: "Xen",
  };
  return labels[normalized] ?? value.trim();
}

export function clientIdSuffix(
  clientId: string | null | undefined,
): string | null {
  const trimmed = clientId?.trim();
  if (!trimmed) {
    return null;
  }
  if (/^v-[1-9][0-9]*$/.test(trimmed)) {
    return trimmed;
  }
  const normalized = trimmed.replace(/[^A-Za-z0-9]/g, "");
  const source = normalized || trimmed;
  return source.slice(-4) || null;
}

export function formatVpsName(
  identity: {
    id?: string | null;
    client_id?: string | null;
    display_name?: string | null;
  },
  mode: VpsNameDisplayMode = DEFAULT_VPS_NAME_DISPLAY_MODE,
): string {
  const name = displayNameOrUnnamed(identity.display_name);
  const suffix =
    mode === "name_id_suffix"
      ? clientIdSuffix(identity.id ?? identity.client_id)
      : null;
  return suffix ? `${name} (${suffix})` : name;
}

let preferredTimeZone: string | null = null;

export function setPreferredTimeZone(timeZone: string | null): void {
  const normalized = timeZone?.trim() || null;
  preferredTimeZone =
    normalized && isBrowserTimeZoneSupported(normalized) ? normalized : null;
}

/** The zone the operator reads times in. Null means the browser's own. */
export function getPreferredTimeZone(): string | null {
  return preferredTimeZone;
}

export function formatTime(
  value: string,
  timeZone = preferredTimeZone,
): string {
  const date = new Date(timestampMillis(value));
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return safeLocaleString(date, timeZone ? { timeZone } : undefined);
}

export function formatFullTime(
  value: string,
  timeZone = preferredTimeZone,
): string {
  const date = new Date(timestampMillis(value));
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return safeLocaleString(date, {
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    month: "numeric",
    second: "2-digit",
    timeZoneName: "short",
    year: "numeric",
    ...(timeZone ? { timeZone } : {}),
  });
}

/** Time of day only, e.g. "14:05". */
export function formatClock(
  value: string,
  timeZone = preferredTimeZone,
): string {
  const date = new Date(timestampMillis(value));
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return safeLocaleString(date, {
    hour: "numeric",
    minute: "2-digit",
    ...(timeZone ? { timeZone } : {}),
  });
}

/**
 * A point in time as people say it: "14:05" today, "Mon 09:00" within six
 * days, "12 Jan, 09:00" further away. For times that matter exactly, such as
 * "Paused until ...", where "in 3 d" would be too vague.
 */
export function formatMoment(
  value: string,
  now = Date.now(),
  timeZone = preferredTimeZone,
): string {
  const date = new Date(timestampMillis(value));
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  const zone = timeZone ? { timeZone } : {};
  const day = (moment: Date) =>
    safeLocaleString(moment, {
      day: "numeric",
      month: "numeric",
      year: "numeric",
      ...zone,
    });
  const time = { hour: "numeric", minute: "2-digit" } as const;
  if (day(date) === day(new Date(now))) {
    return safeLocaleString(date, { ...time, ...zone });
  }
  const daysAway = Math.abs(date.getTime() - now) / 86_400_000;
  if (daysAway < 6) {
    return safeLocaleString(date, { weekday: "short", ...time, ...zone });
  }
  return safeLocaleString(date, {
    day: "numeric",
    month: "short",
    // Within half a year only one date is meant, also around New Year.
    ...(daysAway < 183 ? {} : { year: "numeric" }),
    ...time,
    ...zone,
  });
}

/** Several moments in one line. Dates have commas of their own. */
export function formatMoments(values: readonly string[]): string {
  const moments = values.map((value) => formatMoment(value));
  return moments.join(moments.some((text) => text.includes(",")) ? "; " : ", ");
}

export function formatUptimeStartTime(
  observedAt: string | null | undefined,
  uptimeSecs: number | null | undefined,
  timeZone = preferredTimeZone,
): string | null {
  if (
    !observedAt ||
    uptimeSecs === null ||
    uptimeSecs === undefined ||
    !Number.isFinite(uptimeSecs) ||
    uptimeSecs < 0
  ) {
    return null;
  }
  const startedAtMs =
    timestampMillis(observedAt) - Math.floor(uptimeSecs) * 1_000;
  if (
    !Number.isFinite(startedAtMs) ||
    Number.isNaN(new Date(startedAtMs).getTime())
  ) {
    return null;
  }
  return formatFullTime(String(startedAtMs), timeZone);
}

export function timestampMillis(value: string): number {
  const trimmed = value.trim();
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric)) {
      return Math.abs(numeric) < 100_000_000_000 ? numeric * 1000 : numeric;
    }
  }
  return new Date(value).getTime();
}

function formatRelativeTime(date: Date, now: Date): string | null {
  const deltaMs = date.getTime() - now.getTime();
  const absSeconds = Math.round(Math.abs(deltaMs) / 1000);
  if (absSeconds < 45) {
    return "just now";
  }

  const units: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ["year", 365 * 24 * 60 * 60],
    ["month", 30 * 24 * 60 * 60],
    ["week", 7 * 24 * 60 * 60],
    ["day", 24 * 60 * 60],
    ["hour", 60 * 60],
    ["minute", 60],
  ];
  const [unit, secondsPerUnit] = units.find(
    ([, secondsPerUnit]) => absSeconds >= secondsPerUnit,
  ) ?? ["minute", 60];
  const count = Math.max(1, Math.round(absSeconds / secondsPerUnit));
  const signedCount = deltaMs < 0 ? -count : count;
  try {
    return new Intl.RelativeTimeFormat(undefined, {
      numeric: "always",
      style: "narrow",
    }).format(signedCount, unit);
  } catch {
    const suffix = signedCount < 0 ? "ago" : "from now";
    return `${count}${relativeUnitSuffix(unit)} ${suffix}`;
  }
}

function relativeUnitSuffix(unit: Intl.RelativeTimeFormatUnit): string {
  switch (unit) {
    case "year":
      return "y";
    case "month":
      return "mo";
    case "week":
      return "w";
    case "day":
      return "d";
    case "hour":
      return "h";
    default:
      return "m";
  }
}

function isBrowserTimeZoneSupported(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function safeLocaleString(
  date: Date,
  options?: Intl.DateTimeFormatOptions,
): string {
  try {
    return date.toLocaleString(undefined, options);
  } catch {
    if (options?.timeZone) {
      const { timeZone: _ignored, ...fallbackOptions } = options;
      try {
        return date.toLocaleString(
          undefined,
          Object.keys(fallbackOptions).length > 0 ? fallbackOptions : undefined,
        );
      } catch {
        return date.toISOString();
      }
    }
    return date.toISOString();
  }
}

export function decodeOutputPreview(value: string): string {
  if (!value) {
    return "";
  }
  try {
    const binary = globalThis.atob(value);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  } catch {
    return "[binary output]";
  }
}

export function isJsonObject(
  value: JsonValue,
): value is { [key: string]: JsonValue } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
