import type { ByteCountFormatter } from "../panelDisplay";
import type { AgentView } from "../types";
import { formatMoment } from "../utils";
import type { ServerAlerts } from "./serverAlerts";
import type { Capacity, ServerNetwork } from "./serverMetrics";
import type { ServerPing } from "./serverPing";
import type { ServerTraffic } from "./serverTraffic";

/** Values of a server in words, the same in the table, on cards and its page. */

/** "2.6 of 2.5 TB", or "412 GB of 1.0 TB" when the units differ. */
export function usedOf(
  used: number,
  total: number,
  bytes: ByteCountFormatter,
): string {
  const [amount, unit] = bytes(used).split(" ");
  const whole = bytes(total);
  return whole.endsWith(` ${unit}`)
    ? `${amount} of ${whole}`
    : `${amount} ${unit} of ${whole}`;
}

export function capacityText(
  capacity: Capacity,
  bytes: ByteCountFormatter,
): string {
  return usedOf(capacity.usedBytes, capacity.totalBytes, bytes);
}

export function coresText(cores: number): string {
  return `${Math.round(cores)} ${Math.round(cores) === 1 ? "core" : "cores"}`;
}

/** Which way the counted bytes went. Both ways together need no word. */
function directionWord(traffic: ServerTraffic): string | null {
  switch (traffic.direction) {
    case "Max":
      return "in or out";
    case "RX":
      return "in";
    case "TX":
      return "out";
    default:
      return null;
  }
}

/** "2.6 of 2.5 TB out", "310 GB out". Null while nothing is counted. */
export function trafficText(
  traffic: ServerTraffic,
  bytes: ByteCountFormatter,
): string | null {
  if (traffic.usedBytes === null) return null;
  const amount =
    traffic.quotaBytes === null
      ? bytes(traffic.usedBytes)
      : usedOf(traffic.usedBytes, traffic.quotaBytes, bytes);
  const direction = directionWord(traffic);
  return direction ? `${amount} ${direction}` : amount;
}

/** A chart has its own date range. Label the live amount independently. */
export function trafficPeriodText(
  traffic: ServerTraffic,
  bytes: ByteCountFormatter,
  resetDay?: number | null,
): string | null {
  const counted = trafficText(traffic, bytes);
  if (!counted) return null;
  return resetDay === -1
    ? `${counted} across all retained samples`
    : `${counted} since the last reset`;
}

/** Why there is no traffic number, for the place where it would be. */
export function trafficGap(traffic: ServerTraffic): string {
  switch (traffic.state) {
    case "not_set_up":
      return "Not counted: no interface and reset day are chosen";
    case "unknown":
      return "Traffic could not be loaded";
    case "waiting":
      return "Waiting for the first count";
    case "period_ended":
      return "Waiting for the new period";
    default:
      return traffic.problem ?? "Not counted yet";
  }
}

export function trafficHint(
  traffic: ServerTraffic,
  bytes: ByteCountFormatter,
): string {
  const text = trafficText(traffic, bytes);
  if (text === null) return trafficGap(traffic);
  const { record } = traffic;
  const share =
    traffic.percent === null
      ? traffic.unlimited
        ? " of an unlimited quota"
        : ""
      : `, ${formatShare(traffic.percent)}`;
  return [
    `${text}${share}`,
    record?.reset_day === -1
      ? "Never resets"
      : record?.cycle_end && `Resets ${formatMoment(record.cycle_end)}`,
    traffic.problem,
  ]
    .filter(Boolean)
    .join(". ");
}

export function formatLoss(ratio: number): string {
  const percent = ratio * 100;
  return `${percent > 0 && percent < 1 ? percent.toFixed(1) : Math.round(percent)}%`;
}

/** One decimal while it still matters, none from 100 % on. */
export function formatShare(percent: number): string {
  if (percent > 100 && percent < 100.5) return ">100%";
  if (percent < 100 && percent >= 99.95) return "<100%";
  if (percent > 0 && percent < 0.05) return "<0.1%";
  return `${percent >= 100 || percent === 0 ? Math.round(percent) : percent.toFixed(1)}%`;
}

export function networkHint(network: ServerNetwork): string {
  if (network.observedAt === null) {
    return network.expected === false
      ? "No interface is chosen for the speed"
      : network.expected
        ? "No speed reported yet"
        : "Not known";
  }
  return `On ${network.interfaces.join(", ")}, ${formatMoment(network.observedAt)}`;
}

/** "42 ms", "42 ms, 12% loss", or why there is no answer. */
export function pingText(ping: ServerPing): string {
  if (!["degraded", "ok"].includes(ping.state)) return ping.label;
  const loss =
    ping.lossRatio !== null && ping.lossRatio > 0
      ? `${formatLoss(ping.lossRatio)} loss`
      : null;
  const latency =
    ping.latencyMs === null
      ? null
      : `${ping.latencyMs < 10 ? ping.latencyMs.toFixed(1) : Math.round(ping.latencyMs)} ms`;
  return [latency, loss].filter(Boolean).join(", ") || ping.label;
}

export function pingHint(ping: ServerPing): string {
  return [
    `${ping.targetName}: ${ping.label}`,
    ping.reason,
    ping.checkedAt && `Checked ${formatMoment(ping.checkedAt)}`,
  ]
    .filter(Boolean)
    .join(". ");
}

/** "1 critical, 2 warnings". Null when there is nothing to say. */
export function alertsText(alerts: ServerAlerts): string | null {
  const more = alerts.atLeast ? "+" : "";
  const parts = [
    alerts.critical > 0 && `${alerts.critical}${more} critical`,
    alerts.urgent > 0 && `${alerts.urgent}${more} urgent`,
    alerts.warning > 0 &&
      `${alerts.warning}${more} ${alerts.warning === 1 && !more ? "warning" : "warnings"}`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : null;
}

export function rightsText(server: Pick<AgentView, "capabilities">): string {
  switch (server.capabilities.privilege_mode) {
    case "root":
      return "Root";
    case "unprivileged":
      return "Limited";
    default:
      return "Unknown";
  }
}
