import {
  agentDisplayState,
  lastContactAt,
  type ServerState,
} from "../agentDisplayState";
import {
  countryTagValue,
  providerTagValue,
  regionTagValue,
} from "../tagDisplay";
import type {
  AgentView,
  BackupRequestRecord,
  BillingPlanView,
  FleetAlertRecord,
  MonitoringCardView,
  PortSpeedView,
  SystemInformationView,
  TelemetryNetworkRateRecord,
  TelemetryRollupRecord,
  TelemetryUptimeRecord,
  TrafficAccountingRecord,
  VpsRuleValueRecord,
} from "../types";
import {
  formatVpsName,
  timestampMillis,
  type VpsNameDisplayMode,
} from "../utils";
import { PING_OVERDUE_MS } from "../constants";
import { indexVpsRulesByClient, productNameFromVpsRules } from "../vpsRules";
import {
  alertsByServer,
  serverAlerts,
  type ServerAlerts,
} from "./serverAlerts";
import {
  measureTones,
  newestRates,
  newestRollups,
  serverMetrics,
  serverNetwork,
  type MeasureTones,
  type ServerMetrics,
  type ServerNetwork,
} from "./serverMetrics";
import { serverPing, type ServerPing } from "./serverPing";
import { serverTraffic, type ServerTraffic } from "./serverTraffic";
import { formatLoss, formatShare } from "./serverWords";

/** Everything the console knows about one server right now, ready to show. */
export type ServerRow = {
  alerts: ServerAlerts;
  billing: BillingPlanView | null;
  /** Metrics history, present while cards are shown. */
  card: MonitoringCardView | null;
  country: string | null;
  id: string;
  metrics: ServerMetrics;
  name: string;
  network: ServerNetwork;
  ping: ServerPing | null;
  portSpeed: PortSpeedView | null;
  product: string | null;
  provider: string | null;
  /** Why it needs attention, worst first. Empty when all is well. */
  reasons: ServerReason[];
  region: string | null;
  server: AgentView;
  state: ServerState;
  system: SystemInformationView | null;
  /** Colors of the measured values. */
  tones: MeasureTones;
  traffic: ServerTraffic;
  uptime: { observedAt: string; seconds: number } | null;
};

/**
 * Worst first: everything broken (red), then everything that needs a look
 * (amber). Lists of servers are ordered by their first reason.
 */
const REASON_ORDER = [
  "revoked",
  "offline",
  "critical_alert",
  "over_quota",
  "ping_down",
  "not_responding",
  "no_metrics",
  "warning_alert",
  "metrics_delayed",
  "metrics_partial",
  "traffic_incomplete",
  "packet_loss",
  "ping_overdue",
  "backup_failed",
  "no_heartbeat",
  "rights_unknown",
  "never_connected",
] as const;

export type ServerReasonCode = (typeof REASON_ORDER)[number];

export type ServerReason = {
  code: ServerReasonCode;
  /** More about it, for a tooltip or a second line. */
  detail: string | null;
  /** Tab of the server page that shows the cause. Null is the overview. */
  tab: "activity" | "backups" | "metrics" | "network" | null;
  text: string;
  tone: "bad" | "warn";
};

export type ServerRowSources = {
  alerts: readonly FleetAlertRecord[];
  alertsCapped: boolean;
  alertsKnown: boolean;
  backups: readonly BackupRequestRecord[];
  cards: ReadonlyMap<string, MonitoringCardView>;
  /** False while the last read of the cards failed: their times are old. */
  cardsCurrent: boolean;
  nameMode: VpsNameDisplayMode;
  now?: number;
  rates: readonly TelemetryNetworkRateRecord[];
  rollups: readonly TelemetryRollupRecord[];
  /** False until metrics were read once; a gap is then not a problem. */
  metricsKnown: boolean;
  rules: readonly VpsRuleValueRecord[];
  rulesKnown: boolean;
  servers: readonly AgentView[];
  traffic: readonly TrafficAccountingRecord[];
  uptimes: readonly TelemetryUptimeRecord[];
};

/** A card is late once accepted metrics are not shown for this long. */
const PROJECTION_GRACE_MS = 10_000;

/** A combined live rate is only meaningful with both directions and a heartbeat. */
export function networkTotal(row: ServerRow): number | null {
  const { rxBps, txBps } = row.network;
  return row.state.key === "online" && rxBps !== null && txBps !== null
    ? rxBps + txBps
    : null;
}

/** One row per server, by name. */
export function buildServerRows(sources: ServerRowSources): ServerRow[] {
  const now = sources.now ?? Date.now();
  const cards = [...sources.cards.values()];
  const rollups = newestRollups([
    ...sources.rollups,
    ...cards.flatMap((card) => (card.resources ? [card.resources] : [])),
  ]);
  const rates = newestRates(sources.rates);
  const rules = indexVpsRulesByClient(sources.rules);
  const traffic = new Map(
    sources.traffic.map((record) => [record.client_id, record]),
  );
  const uptimes = new Map(
    sources.uptimes.map((record) => [record.client_id, record]),
  );
  const alerts = alertsByServer(sources.alerts);
  const failedBackups = serversWithFailedBackup(sources.backups);
  return sources.servers
    .map((server) => {
      const card = sources.cards.get(server.id);
      const ownRules = rules.get(server.id) ?? [];
      const state = agentDisplayState(server);
      const offline = ["never", "offline", "revoked"].includes(state.key);
      const row: ServerRow = {
        alerts: serverAlerts(alerts.get(server.id) ?? [], {
          capped: sources.alertsCapped,
          known: sources.alertsKnown,
          offline,
        }),
        billing: card?.billing ?? null,
        card: card ?? null,
        country: countryTagValue(server.tags),
        id: server.id,
        metrics: serverMetrics(rollups.get(server.id)),
        name: formatVpsName(server, sources.nameMode),
        network: serverNetwork({
          card,
          rates: rates.get(server.id) ?? [],
          rules: ownRules,
          rulesKnown: sources.rulesKnown,
        }),
        ping: serverPing(card?.primary_ping),
        portSpeed: card?.port_speed ?? null,
        product:
          card?.product_name ?? productNameFromVpsRules(ownRules, server.id),
        provider: providerTagValue(server.tags),
        reasons: [],
        region: regionTagValue(server.tags),
        server,
        state,
        system: card?.system_information ?? null,
        tones: {},
        traffic: serverTraffic(
          newerTraffic(traffic.get(server.id), card?.traffic),
          now,
        ),
        uptime: newerUptime(uptimes.get(server.id), card?.system_information),
      };
      row.tones = measureTones(row);
      row.reasons = serverReasons(row, {
        backupFailed: failedBackups.has(server.id),
        cardsCurrent: sources.cardsCurrent,
        metricsKnown: sources.metricsKnown,
        now,
      });
      return row;
    })
    .sort(byName);
}

/* Attention ------------------------------------------------------------------ */

function serverReasons(
  row: ServerRow,
  known: {
    backupFailed: boolean;
    cardsCurrent: boolean;
    metricsKnown: boolean;
    now: number;
  },
): ServerReason[] {
  // Suspended means expected to be offline: nothing about it is a surprise.
  if (row.state.key === "suspended") return [];
  const reasons: ServerReason[] = [];
  const add = (
    code: ServerReasonCode,
    tone: ServerReason["tone"],
    text: string,
    tab: ServerReason["tab"] = null,
    detail: string | null = null,
  ) => reasons.push({ code, detail, tab, text, tone });

  switch (row.state.key) {
    case "revoked":
    case "deleted":
      add("revoked", "bad", row.state.label, null, row.state.detail);
      break;
    case "offline":
      add(
        "offline",
        "bad",
        offlineText(row.server, known.now),
        null,
        row.state.detail,
      );
      break;
    case "stale":
    case "unknown":
      add("not_responding", "warn", row.state.label, null, row.state.detail);
      break;
    case "no_heartbeat":
      add("no_heartbeat", "warn", row.state.label, null, row.state.detail);
      break;
    case "never":
      add("never_connected", "warn", row.state.label, null, row.state.detail);
      break;
    default:
      if (row.server.stale_since || row.server.stale_reason) {
        add(
          "not_responding",
          "warn",
          "Not responding",
          null,
          row.server.stale_reason ?? null,
        );
      }
  }

  const { alerts, traffic } = row;
  if (alerts.known) {
    const more = alerts.atLeast ? "+" : "";
    const pressing = alerts.critical + alerts.urgent;
    const { only } = alerts;
    if (only.pressing) {
      add(
        "critical_alert",
        "bad",
        only.pressing.title,
        "activity",
        only.pressing.note || null,
      );
    } else if (pressing > 0) {
      const word = alerts.critical > 0 ? "critical" : "urgent";
      add(
        "critical_alert",
        "bad",
        `${pressing}${more} ${word} alerts`,
        "activity",
      );
    }
    if (only.warning) {
      add(
        "warning_alert",
        "warn",
        only.warning.title,
        "activity",
        only.warning.note || null,
      );
    } else if (alerts.warning > 0) {
      add(
        "warning_alert",
        "warn",
        `${alerts.warning}${more} warnings`,
        "activity",
      );
    }
  }
  if (traffic.over && traffic.percent !== null) {
    add(
      "over_quota",
      "bad",
      `Traffic ${formatShare(traffic.percent)} of quota`,
      "network",
    );
  }
  if (known.backupFailed && !alerts.backup) {
    add("backup_failed", "warn", "Last backup failed", "backups");
  }
  if (row.state.key === "online") {
    addOnlineReasons(row, known, add);
  }
  return reasons.sort(
    (left, right) => reasonRank(left.code) - reasonRank(right.code),
  );
}

/** Gaps that only mean something while the server is connected. */
function addOnlineReasons(
  row: ServerRow,
  known: { cardsCurrent: boolean; metricsKnown: boolean; now: number },
  add: (
    code: ServerReasonCode,
    tone: ServerReason["tone"],
    text: string,
    tab?: ServerReason["tab"],
    detail?: string | null,
  ) => void,
) {
  const { card, metrics, network, ping, traffic } = row;
  if (known.metricsKnown) {
    const noResources = metrics.observedAt === null;
    const noRates = network.expected && network.observedAt === null;
    if (noResources && network.observedAt === null) {
      add(
        "no_metrics",
        "warn",
        "No metrics yet",
        "metrics",
        "It is connected, but has not reported any metrics.",
      );
    } else if (noResources || noRates) {
      add(
        "metrics_partial",
        "warn",
        "Some metrics missing",
        "metrics",
        noResources
          ? "CPU, memory and disk are not reported."
          : "Network speed is not reported.",
      );
    }
  }
  if (known.cardsCurrent && projectionIsLate(card)) {
    add(
      "metrics_delayed",
      "warn",
      "Metrics delayed",
      "metrics",
      "The newest metrics arrived, but are not processed yet.",
    );
  }
  if (
    (traffic.state === "incomplete" || traffic.state === "no_recent_data") &&
    (traffic.record?.selectors.length ?? 0) > 0
  ) {
    add(
      "traffic_incomplete",
      "warn",
      traffic.state === "incomplete"
        ? "Traffic counting incomplete"
        : "No recent traffic data",
      "network",
      traffic.problem,
    );
  }
  if (rightsUnknown(row.server)) {
    add(
      "rights_unknown",
      "warn",
      "Agent rights unknown",
      null,
      "The agent has not reported whether it runs as root.",
    );
  }
  if (!ping) return;
  if (ping.state === "down" || ping.state === "error") {
    add(
      "ping_down",
      "bad",
      "Ping fails",
      "metrics",
      [ping.targetName, ping.reason].filter(Boolean).join(": "),
    );
  } else if (ping.state === "degraded") {
    const loss =
      ping.lossRatio === null ? "" : ` ${formatLoss(ping.lossRatio)}`;
    add(
      "packet_loss",
      "warn",
      `Packet loss${loss}`,
      "metrics",
      ping.targetName,
    );
  } else if (
    ping.state === "ok" &&
    known.cardsCurrent &&
    pingIsOverdue(card, ping, known.now)
  ) {
    add(
      "ping_overdue",
      "warn",
      "Ping check overdue",
      "metrics",
      ping.targetName,
    );
  }
}

function projectionIsLate(card: MonitoringCardView | null): boolean {
  const since = timestampMillis(card?.projection_pending_since ?? "");
  const checked = timestampMillis(card?.projection_checked_at ?? "");
  return (
    Number.isFinite(since) &&
    Number.isFinite(checked) &&
    checked - since > PROJECTION_GRACE_MS
  );
}

/** Measured by the control plane's clock where the card carries it. */
function pingIsOverdue(
  card: MonitoringCardView | null,
  ping: ServerPing,
  now: number,
): boolean {
  const checked = timestampMillis(ping.checkedAt ?? "");
  const read = timestampMillis(card?.projection_checked_at ?? "");
  return (
    !Number.isFinite(checked) ||
    (Number.isFinite(read) ? read : now) - checked > PING_OVERDUE_MS
  );
}

function rightsUnknown(server: AgentView): boolean {
  return server.capabilities.privilege_mode === "unknown";
}

function offlineText(server: AgentView, now: number): string {
  const contact = timestampMillis(lastContactAt(server) ?? "");
  if (!Number.isFinite(contact) || now - contact < 60_000) return "Offline";
  return `Offline for ${elapsed(now - contact)}`;
}

/** "2 h", "3 d": how long something has lasted, in its largest unit. */
export function elapsed(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h` : `${Math.floor(hours / 24)} d`;
}

/** Only the newest backup counts; one that failed last month is history. */
function serversWithFailedBackup(
  backups: readonly BackupRequestRecord[],
): Set<string> {
  const newest = new Map<string, BackupRequestRecord>();
  for (const backup of backups) {
    const known = newest.get(backup.client_id);
    if (
      !known ||
      timestampMillis(backup.created_at) > timestampMillis(known.created_at)
    ) {
      newest.set(backup.client_id, backup);
    }
  }
  return new Set(
    [...newest.values()]
      .filter((backup) =>
        ["execution_canceled", "execution_failed"].includes(backup.status),
      )
      .map((backup) => backup.client_id),
  );
}

/* Order and counts ------------------------------------------------------------ */

const NAMES = new Intl.Collator(undefined, { numeric: true });

function reasonRank(code: ServerReasonCode): number {
  return REASON_ORDER.indexOf(code);
}

/** Servers without a reason come after every server that has one. */
export function attentionRank(row: Pick<ServerRow, "reasons">): number {
  return row.reasons.length > 0
    ? reasonRank(row.reasons[0].code)
    : REASON_ORDER.length;
}

export function byName(
  left: Pick<ServerRow, "id" | "name">,
  right: Pick<ServerRow, "id" | "name">,
): number {
  return (
    NAMES.compare(left.name, right.name) || NAMES.compare(left.id, right.id)
  );
}

/** The servers that need a person, worst first. */
export function attentionRows(rows: readonly ServerRow[]): ServerRow[] {
  return rows
    .filter((row) => row.reasons.length > 0)
    .sort(
      (left, right) =>
        attentionRank(left) - attentionRank(right) || byName(left, right),
    );
}

export type ServerCounts = {
  /** Cuts across the states below: an online server can need attention. */
  attention: number;
  never: number;
  offline: number;
  online: number;
  /** Not responding, unknown. Part of the total, rarely above zero. */
  other: number;
  revoked: number;
  suspended: number;
  total: number;
};

export function serverCounts(rows: readonly ServerRow[]): ServerCounts {
  const counts: ServerCounts = {
    attention: 0,
    never: 0,
    offline: 0,
    online: 0,
    other: 0,
    revoked: 0,
    suspended: 0,
    total: rows.length,
  };
  for (const row of rows) {
    if (row.reasons.length > 0) counts.attention += 1;
    counts[stateGroup(row.state.key)] += 1;
  }
  return counts;
}

export type ServerStateGroup = Exclude<
  keyof ServerCounts,
  "attention" | "total"
>;

function stateGroup(key: ServerState["key"]): ServerStateGroup {
  switch (key) {
    case "online":
    case "no_heartbeat":
      return "online";
    case "never":
    case "offline":
    case "suspended":
      return key;
    case "deleted":
    case "revoked":
      return "revoked";
    default:
      return "other";
  }
}

/* Newest of two sources ------------------------------------------------------- */

function newerTraffic(
  snapshot: TrafficAccountingRecord | undefined,
  card: TrafficAccountingRecord | undefined,
): TrafficAccountingRecord | null {
  if (!snapshot || !card) return snapshot ?? card ?? null;
  return timestampMillis(card.updated_at) > timestampMillis(snapshot.updated_at)
    ? card
    : snapshot;
}

function newerUptime(
  snapshot: TelemetryUptimeRecord | undefined,
  system: SystemInformationView | null | undefined,
): ServerRow["uptime"] {
  const fromCard =
    system?.uptime_observed_at && typeof system.uptime_secs === "number"
      ? { observedAt: system.uptime_observed_at, seconds: system.uptime_secs }
      : null;
  const fromSnapshot = snapshot
    ? { observedAt: snapshot.observed_at, seconds: snapshot.uptime_secs }
    : null;
  if (!fromCard || !fromSnapshot) return fromSnapshot ?? fromCard;
  return timestampMillis(fromCard.observedAt) >
    timestampMillis(fromSnapshot.observedAt)
    ? fromCard
    : fromSnapshot;
}
