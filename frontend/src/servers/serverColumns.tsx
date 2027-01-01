import { ArrowDown, ArrowUp } from "lucide-react";
import type { ReactNode } from "react";
import { lastContactAt } from "../agentDisplayState";
import type { ConsoleDataGridColumn } from "../components/ConsoleDataGrid";
import { CountryFlag } from "../components/CountryFlag";
import { PendingValue } from "../components/monitoring/VitalsCard";
import { dateFormat } from "../dateFormat";
import { daysUntil, nextRenewal, renewalText } from "../panels/home/renewals";
import type { ByteCountFormatter, ByteRateFormatter } from "../panelDisplay";
import {
  agentSearchFields,
  statusNames,
  type AgentSearchContext,
} from "../searchExpression";
import { displayFleetTags, type TagDisplayOrder } from "../tagDisplay";
import { formatUptime } from "../telemetryMetrics";
import type { OperatorPreferences } from "../types";
import { MeterCell, Status, Tag, Time } from "../ui/display";
import { formatMoment, formatUptimeStartTime, timestampMillis } from "../utils";
import type { ListSorting } from "./listView";
import { missingLast, statusSortValue } from "./listView";
import type { ServerMetric } from "./serverAlerts";
import { loadPerCore, type Capacity } from "./serverMetrics";
import { networkTotal, type ServerRow } from "./serverRow";
import { ServerStatus } from "./ServerStatus";
import {
  alertsText,
  capacityText,
  coresText,
  formatShare,
  networkHint,
  pingHint,
  pingText,
  rightsText,
  trafficHint,
  trafficText,
} from "./serverWords";

type Column = ConsoleDataGridColumn<ServerRow>;

export type ColumnContext = {
  bytes: ByteCountFormatter;
  /** Flags in front of the names. Some servers may have no country. */
  flags: boolean;
  /** The row to sort by; see useSteadyOrder. */
  forOrder: (row: ServerRow) => ServerRow;
  /** The first values are still on their way. */
  pending: boolean;
  preferences: OperatorPreferences;
  rate: ByteRateFormatter;
  /** Traffic & billing values, for a search by them. */
  rules: AgentSearchContext;
  sorting: ListSorting;
  tagOrder: TagDisplayOrder;
};

/**
 * Shown without asking, as many of them as fit: the wider the screen, the
 * more. Everything else is under "Columns". Each `hideBelow` is the width of
 * the columns shown so far with a long name and enough of the status to read.
 */
const SHOWN = new Set([
  "name",
  "status",
  "location",
  "cpu",
  "memory",
  "disk",
  "load",
  "network",
  "traffic",
  "ping",
  "uptime",
  "provider",
  "ip",
  "build",
  "tags",
]);

export function defaultVisibility(columns: readonly Column[]) {
  return Object.fromEntries(
    columns
      .filter((column) => !SHOWN.has(column.id))
      .map((column) => [column.id, false]),
  );
}

const NONE = <span className="muted">–</span>;

/** Numbers are not searched: "12" should find edge-12, not 12% CPU. */
const notSearched = () => "";

export function serverColumns({
  bytes,
  flags,
  forOrder,
  pending,
  preferences,
  rate,
  rules,
  sorting,
  tagOrder,
}: ColumnContext): Column[] {
  // Nothing is measured of a suspended server, so nothing will arrive.
  const none = (row: ServerRow) =>
    pending && row.state.key !== "suspended" ? <PendingValue /> : NONE;
  const number =
    (id: string, value: (row: ServerRow) => number | null | undefined) =>
    (row: ServerRow) => {
      const own = value(forOrder(row));
      return own != null && Number.isFinite(own)
        ? own
        : missingLast(sorting, id);
    };
  const word =
    (id: string, value: (row: ServerRow) => string | null | undefined) =>
    (row: ServerRow) =>
      value(forOrder(row)) || (missingLast(sorting, id) > 0 ? "\uffff" : "");
  const meter = (
    id: string,
    header: string,
    metric: ServerMetric,
    percent: (row: ServerRow) => number | null,
    hint: (row: ServerRow) => string,
    hideBelow?: number,
  ): Column => ({
    cell: (row) =>
      percent(row) === null ? (
        none(row)
      ) : (
        <Measured row={row}>
          <MeterCell
            label={header}
            tone={row.tones[metric]}
            value={percent(row)}
          />
        </Measured>
      ),
    header,
    hideBelow,
    id,
    mobileValue: true,
    minSize: 92,
    searchValue: notSearched,
    size: 92,
    sortValue: number(id, percent),
    tooltip: (row) => measuredHint(row, hint(row)),
  });
  const amount = (
    id: string,
    header: string,
    value: (row: ServerRow) => number | null | undefined,
    text: (row: ServerRow) => ReactNode,
    tooltip?: Column["tooltip"],
    hideBelow?: number,
  ): Column => ({
    align: "end",
    cell: (row) => (value(row) == null ? none(row) : text(row)),
    header,
    hideBelow,
    id,
    searchValue: notSearched,
    sortValue: number(id, value),
    tooltip,
    width: "fit",
  });
  const text = (
    id: string,
    header: string,
    value: (row: ServerRow) => string | null | undefined,
    look: { code?: boolean; hideBelow?: number; width?: "fit" | "grow" } = {},
  ): Column => ({
    cell: (row) => {
      const own = value(row);
      if (!own) return NONE;
      return look.code ? <span className="code">{own}</span> : own;
    },
    header,
    hideBelow: look.hideBelow,
    id,
    searchValue: (row) => value(row) ?? "",
    sortValue: word(id, value),
    width: look.width ?? "fit",
  });
  const capacityHint =
    (value: (row: ServerRow) => Capacity | null) => (row: ServerRow) => {
      const capacity = value(row);
      return capacity ? capacityText(capacity, bytes) : "Not reported yet";
    };
  const region = preferences.fleet_location_display_mode === "country_region";

  return [
    {
      cell: (row) =>
        flags ? (
          <>
            <span className="srvFlag">
              <CountryFlag country={row.country} fallback="none" />
            </span>
            {row.name}
          </>
        ) : (
          row.name
        ),
      enableHiding: false,
      header: "Server",
      id: "name",
      mobilePrimary: true,
      searchFields: (row) => agentSearchFields(row.server, rules),
      searchValue: (row) =>
        [
          row.name,
          row.id,
          `id:${row.id}`,
          row.server.last_ip,
          row.server.registration_ip,
          `status:${statusNames(row.server.status)[0]}`,
          row.state.label,
          ...row.server.tags.flatMap((tag) => [tag, `tag:${tag}`]),
        ]
          .filter(Boolean)
          .join(" "),
      size: 220,
      sortValue: (row) => row.name,
      tooltip: (row) => `${row.server.display_name || row.id}, ID ${row.id}`,
    },
    {
      cell: (row) => <ServerStatus row={row} />,
      header: "Status",
      id: "status",
      minSize: 180,
      mobileState: true,
      searchValue: (row) => row.reasons.map((reason) => reason.text).join(" "),
      size: 230,
      sortValue: (row) => statusSortValue(forOrder(row)),
      tooltip: () => null,
      width: "grow",
    },
    {
      cell: (row) =>
        [row.country, region && row.region].filter(Boolean).join(", ") || NONE,
      header: "Location",
      hideBelow: 1310,
      id: "location",
      searchValue: (row) => [row.country, row.region].filter(Boolean).join(" "),
      sortValue: word("location", (row) =>
        [row.country, row.region].filter(Boolean).join(" "),
      ),
      tooltip: (row) =>
        [row.country, row.region].filter(Boolean).join(", ") || null,
      width: "fit",
    },
    meter(
      "cpu",
      "CPU",
      "cpu",
      (row) => row.metrics.cpuPercent,
      (row) =>
        row.metrics.cores === null
          ? "Not reported yet"
          : `Of ${coresText(row.metrics.cores)}`,
      665,
    ),
    meter(
      "memory",
      "Memory",
      "memory",
      (row) => row.metrics.memory?.percent ?? null,
      capacityHint((row) => row.metrics.memory),
      800,
    ),
    meter(
      "disk",
      "Disk",
      "disk",
      (row) => row.metrics.disk?.percent ?? null,
      capacityHint((row) => row.metrics.disk),
      1020,
    ),
    amount(
      "load",
      "Load",
      (row) => row.metrics.load1,
      (row) => (
        <span className="srvLevel" data-tone={row.tones.load}>
          {row.metrics.load1?.toFixed(2)}
        </span>
      ),
      (row) =>
        row.metrics.load5 === null || row.metrics.load15 === null
          ? null
          : `5 min ${row.metrics.load5.toFixed(2)}, 15 min ${row.metrics.load15.toFixed(2)}`,
      1440,
    ),
    {
      align: "end",
      cell: (row) => (
        <Measured row={row}>
          <NetworkNow none={none(row)} rate={rate} row={row} />
        </Measured>
      ),
      header: "Network",
      headerTitle: "Received and sent right now",
      hideBelow: 930,
      id: "network",
      searchValue: notSearched,
      sortValue: number("network", networkTotal),
      tooltip: (row) => measuredHint(row, networkHint(row.network)),
      width: "fit",
    },
    {
      cell: (row) => <TrafficNow bytes={bytes} none={none(row)} row={row} />,
      header: "Traffic",
      headerTitle: "Share of the traffic quota in the current period",
      hideBelow: 1130,
      id: "traffic",
      // Keep room for the fractional share or ">100%" next to the bar.
      minSize: 108,
      searchValue: notSearched,
      size: 108,
      sortValue: number("traffic", (row) => row.traffic.percent),
      tooltip: (row) => trafficHint(row.traffic, bytes),
    },
    {
      align: "end",
      cell: (row) =>
        !row.ping || row.ping.state === "waiting" ? (
          NONE
        ) : row.ping.state === "ok" ? (
          pingText(row.ping)
        ) : (
          <Status tone={row.ping.tone}>{pingText(row.ping)}</Status>
        ),
      header: "Ping",
      hideBelow: 1580,
      id: "ping",
      searchValue: (row) => row.ping?.targetName ?? "",
      sortValue: number("ping", (row) => row.ping?.latencyMs),
      tooltip: (row) => row.ping && pingHint(row.ping),
      width: "fit",
    },
    amount(
      "uptime",
      "Uptime",
      (row) => row.uptime?.seconds,
      (row) => formatUptime(row.uptime?.seconds),
      (row) =>
        row.uptime &&
        `Up since ${formatUptimeStartTime(row.uptime.observedAt, row.uptime.seconds)}`,
      1390,
    ),
    text("provider", "Provider", (row) => row.provider, { hideBelow: 1650 }),
    {
      cell: (row) => {
        const own = alertsText(row.alerts);
        if (!own) return NONE;
        return (
          <Status
            tone={row.alerts.critical + row.alerts.urgent > 0 ? "bad" : "warn"}
          >
            {own}
          </Status>
        );
      },
      header: "Alerts",
      id: "alerts",
      searchValue: notSearched,
      sortValue: number("alerts", (row) =>
        row.alerts.known
          ? (row.alerts.critical + row.alerts.urgent) * 1000 +
            row.alerts.warning
          : null,
      ),
      tooltip: (row) =>
        row.alerts.known ? null : "Alerts could not be loaded",
      width: "fit",
    },
    {
      cell: (row) => <Status tone={row.state.tone}>{row.state.label}</Status>,
      header: "Connection state",
      id: "connection_state",
      searchValue: notSearched,
      sortValue: word("connection_state", (row) => row.state.label),
      tooltip: (row) => row.state.detail,
      width: "fit",
    },
    {
      cell: (row) => <Time value={lastContactAt(row.server)} />,
      header: "Last contact",
      id: "contact",
      searchValue: notSearched,
      sortValue: number("contact", (row) =>
        timestampMillis(lastContactAt(row.server) ?? ""),
      ),
      tooltip: () => null,
      width: "fit",
    },
    text("id", "ID", (row) => row.id, { code: true }),
    text("ip", "IP address", (row) => row.server.last_ip, {
      code: true,
      hideBelow: 1770,
    }),
    text("first_ip", "First IP address", (row) => row.server.registration_ip, {
      code: true,
    }),
    text("product", "Plan", (row) => row.product),
    {
      cell: (row) => {
        const tags = displayFleetTags(
          row.server.tags,
          tagOrder,
          preferences.fleet_tag_visibility_overrides,
        );
        return tags.length === 0 ? (
          NONE
        ) : (
          <span className="srvTagLine">
            {tags.map((tag) => (
              <Tag key={tag}>{tag}</Tag>
            ))}
          </span>
        );
      },
      header: "Tags",
      hideBelow: 2030,
      id: "tags",
      minSize: 160,
      searchValue: notSearched,
      size: 240,
      sortValue: word("tags", (row) =>
        displayFleetTags(
          row.server.tags,
          tagOrder,
          preferences.fleet_tag_visibility_overrides,
        ).join(" "),
      ),
      tooltip: (row) => [...row.server.tags].sort().join(", ") || null,
      width: "grow",
    },
    amount(
      "load_core",
      "Load per core",
      (row) => loadPerCore(row.metrics),
      (row) => loadPerCore(row.metrics)?.toFixed(2),
      (row) =>
        row.metrics.cores === null ? null : coresText(row.metrics.cores),
    ),
    amount(
      "memory_used",
      "Memory used",
      (row) => row.metrics.memory?.usedBytes,
      (row) => bytes(row.metrics.memory?.usedBytes),
      (row) =>
        row.metrics.memory && `Of ${bytes(row.metrics.memory.totalBytes)}`,
    ),
    amount(
      "disk_used",
      "Disk used",
      (row) => row.metrics.disk?.usedBytes,
      (row) => bytes(row.metrics.disk?.usedBytes),
      (row) => row.metrics.disk && `Of ${bytes(row.metrics.disk.totalBytes)}`,
    ),
    amount(
      "connections",
      "Connections",
      (row) =>
        row.metrics.connections &&
        row.metrics.connections.tcp + row.metrics.connections.udp,
      (row) =>
        row.metrics.connections &&
        (
          row.metrics.connections.tcp + row.metrics.connections.udp
        ).toLocaleString(),
      (row) =>
        row.metrics.connections &&
        `${row.metrics.connections.tcp.toLocaleString()} TCP, ${row.metrics.connections.udp.toLocaleString()} UDP`,
    ),
    amount(
      "price",
      "Price",
      (row) =>
        row.billing && !row.billing.disabled ? Number(row.billing.price) : null,
      (row) => row.billing?.display,
    ),
    amount(
      "renews",
      "Renews",
      (row) => nextRenewal(row.billing)?.getTime(),
      (row) => {
        const date = nextRenewal(row.billing);
        return date && renewalText(daysUntil(date));
      },
      (row) => {
        const date = nextRenewal(row.billing);
        return (
          date &&
          dateFormat({ dateStyle: "long", timeZone: "UTC" }).format(date)
        );
      },
    ),
    amount(
      "port",
      "Port speed",
      (row) => row.portSpeed?.bps,
      (row) => row.portSpeed?.display,
    ),
    amount(
      "traffic_used",
      "Traffic used",
      (row) => row.traffic.usedBytes,
      (row) => trafficText(row.traffic, bytes),
      (row) => trafficHint(row.traffic, bytes),
    ),
    {
      ...amount(
        "quota",
        "Quota",
        (row) => row.traffic.quotaBytes,
        (row) => bytes(row.traffic.quotaBytes),
        (row) => trafficHint(row.traffic, bytes),
      ),
      cell: (row) =>
        row.traffic.quotaBytes !== null
          ? bytes(row.traffic.quotaBytes)
          : row.traffic.unlimited
            ? "Unlimited"
            : NONE,
    },
    {
      cell: (row) =>
        row.traffic.state === "period_ended" ? (
          "Reset"
        ) : row.traffic.record?.reset_day === -1 ? (
          "Never"
        ) : (
          <Time empty="–" value={row.traffic.record?.cycle_end} />
        ),
      header: "Resets",
      headerTitle: "When traffic counting starts again",
      id: "resets",
      searchValue: notSearched,
      sortValue: number("resets", (row) =>
        row.traffic.state === "period_ended"
          ? null
          : timestampMillis(row.traffic.record?.cycle_end ?? ""),
      ),
      tooltip: () => null,
      width: "fit",
    },
    text(
      "counted",
      "Counted interfaces",
      (row) => row.traffic.record?.selectors.join(", "),
      { code: true, width: "grow" },
    ),
    {
      align: "end",
      cell: (row) =>
        row.traffic.record?.last_sample_at ? (
          <TwoWays
            received={bytes(row.traffic.record.latest_rx_bytes)}
            sent={bytes(row.traffic.record.latest_tx_bytes)}
          />
        ) : (
          NONE
        ),
      header: "Interface counters",
      headerTitle: "Received and sent as the interfaces count it themselves",
      id: "counters",
      searchValue: notSearched,
      sortValue: number("counters", (row) =>
        row.traffic.record?.last_sample_at
          ? row.traffic.record.latest_total_bytes
          : null,
      ),
      tooltip: (row) =>
        row.traffic.record?.last_sample_at
          ? `${bytes(row.traffic.record.latest_total_bytes)} together, read ${formatMoment(row.traffic.record.last_sample_at)}`
          : null,
      width: "fit",
    },
    text("build", "Agent", (row) => row.server.agent_version, {
      hideBelow: 1820,
    }),
    text(
      "arch",
      "Architecture",
      (row) => row.server.arch ?? row.system?.architecture,
    ),
    text("rights", "Agent rights", (row) => rightsText(row.server)),
    text("os", "Operating system", (row) => row.system?.os_name),
  ];
}

/** Values of a server that is not connected are the last known ones. */
function isPast(row: ServerRow): boolean {
  return row.state.key !== "online";
}

function measuredHint(row: ServerRow, hint: string): string {
  const { observedAt } = row.metrics;
  return isPast(row) && observedAt
    ? `${hint}. Measured ${formatMoment(observedAt)}`
    : hint;
}

function Measured({ children, row }: { children: ReactNode; row: ServerRow }) {
  return isPast(row) ? <span className="srvPast">{children}</span> : children;
}

function NetworkNow({
  none,
  rate,
  row,
}: {
  none: ReactNode;
  rate: ByteRateFormatter;
  row: ServerRow;
}) {
  const { rxBps, txBps } = row.network;
  // A speed is only true for its moment, so an old one is not shown.
  if (isPast(row)) return NONE;
  if (rxBps === null && txBps === null) return none;
  return (
    <TwoWays
      received={rxBps === null ? "–" : rate(rxBps)}
      sent={txBps === null ? "–" : rate(txBps)}
    />
  );
}

function TwoWays({ received, sent }: { received: string; sent: string }) {
  return (
    <span className="srvTwoWays num">
      <span data-way="received">
        <ArrowDown aria-label="Received" role="img" />
        {received}
      </span>
      <span data-way="sent">
        <ArrowUp aria-label="Sent" role="img" />
        {sent}
      </span>
    </span>
  );
}

function TrafficNow({
  bytes,
  none,
  row,
}: {
  bytes: ByteCountFormatter;
  none: ReactNode;
  row: ServerRow;
}) {
  const { traffic } = row;
  if (traffic.percent !== null) {
    return (
      <MeterCell
        label="Share of the traffic quota"
        text={formatShare(traffic.percent)}
        tone={row.tones.traffic}
        value={traffic.percent}
      />
    );
  }
  if (traffic.usedBytes !== null) return trafficText(traffic, bytes);
  if (traffic.state === "period_ended")
    return <span className="srvGap">New period</span>;
  return traffic.state === "incomplete" ? (
    <span className="srvGap">Needs fixing</span>
  ) : (
    none
  );
}
