import { readInterfaces, type Direction } from "../../interfaceChoice";
import { MONTHS } from "../../schedules/cadence";
import type { ServerTraffic, TrafficState } from "../../servers/serverTraffic";
import type { Tone } from "../../ui/display";
import { OFF, readRenewal } from "./factParts";

const LOOKS: Record<TrafficState, { label: string; tone: Tone }> = {
  counting: { label: "Counting", tone: "ok" },
  period_ended: { label: "Waiting for the new period", tone: "off" },
  incomplete: { label: "Needs fixing", tone: "warn" },
  no_recent_data: { label: "No recent data", tone: "warn" },
  not_set_up: { label: "Not set up", tone: "off" },
  unknown: { label: "Not reported yet", tone: "off" },
  waiting: { label: "Waiting for data", tone: "off" },
};

/** Whether traffic is counted. Going over a quota is what matters most. */
export function trafficLook(traffic: ServerTraffic): {
  label: string;
  tone: Tone;
} {
  return traffic.over ? { label: "Over quota", tone: "bad" } : LOOKS[traffic.state];
}

/** "3TB" as people write it: "3 TB". */
function spaced(amount: string): string {
  return amount.replace(/(\d)([A-Za-z])/, "$1 $2");
}

/** The day of the month and the hour when counting starts again. */
export function resetDayText(day: number, hour: number | null): string {
  return day === -1
    ? "Never"
    : `Day ${day}, ${String(hour ?? 0).padStart(2, "0")}:00 UTC`;
}

const DIRECTION_TEXT: Record<Direction, string> = {
  rx: " received",
  total: "",
  tx: " sent",
  "tx/rx": " the larger of both",
};

/** "eth0 sent, ens3": which interfaces, and what of them counts. */
function interfacesText(value: string): string {
  const { chosen, mode } = readInterfaces(value);
  if (mode === "*") return "All";
  if (mode === "[]") return "None";
  return mode === ""
    ? "Same as counted"
    : chosen
        .map(
          ({ direction, name }) =>
            `${name.replace("tunnel:", "")}${DIRECTION_TEXT[direction]}`,
        )
        .join(", ");
}

function renewalDayText(value: string): string {
  const { day, month } = readRenewal(value);
  return month ? `${MONTHS[Number(month) - 1]} ${day}` : `Day ${day}`;
}

/** A saved value as people read it. */
export function factText(key: string, value: string | null): string {
  if (value === null) return "Not set";
  switch (key) {
    case "billing.cycle":
      return renewalDayText(value);
    case "billing.price":
      return value === OFF ? "Hidden" : value;
    case "network.interfaces":
    case "network.rate.interfaces":
    case "traffic.selectors":
      return interfacesText(value);
    case "traffic.quota.rx":
    case "traffic.quota.total":
    case "traffic.quota.tx":
      return value === OFF ? "Unlimited" : spaced(value);
    case "traffic.reset_day": {
      const [day, hour] = value.split(/[\s:]+/).map(Number);
      return resetDayText(day, hour);
    }
    default:
      return value;
  }
}

export function trafficNeedsFixing(traffic: ServerTraffic): boolean {
  return (
    traffic.over ||
    traffic.state === "incomplete" ||
    traffic.state === "no_recent_data"
  );
}
