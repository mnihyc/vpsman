import { useMemo } from "react";
import {
  countCountries,
  FleetStrip,
  type FleetState,
  type FleetTotals,
} from "../components/monitoring/FleetStrip";
import { useConsole } from "../console/ConsoleContext";
import type { StateFilter } from "./listView";
import type { ServerCounts, ServerRow } from "./serverRow";

/** The numbers above the servers: a filter for them, or links to the list. */
export function FleetOverview({
  complete,
  counts,
  hrefOf,
  onState,
  rows,
  state,
}: {
  /** Everything that can show a problem is read. */
  complete: boolean;
  counts: ServerCounts;
  /** Where each state is listed, when that is on another page. */
  hrefOf?: (state: StateFilter) => string;
  onState: (state: StateFilter) => void;
  /** The servers behind the numbers. */
  rows: readonly ServerRow[];
  state?: StateFilter;
}) {
  // Without a fresh answer nobody knows how fast anything is right now.
  const { fleetRatesCurrent } = useConsole().dashboard;
  const totals = useMemo(
    () => totalsOf(rows, fleetRatesCurrent),
    [fleetRatesCurrent, rows],
  );
  const states: Array<FleetState<StateFilter>> = [
    { count: counts.total, label: "Servers", value: "all" },
    { count: counts.online, label: "Online", tone: "ok", value: "online" },
    {
      // Problems still arrive, so a number would promise too much.
      count: complete ? counts.attention : null,
      label: counts.attention === 1 ? "Needs attention" : "Need attention",
      tone: "warn",
      value: "attention",
    },
    { count: counts.offline, label: "Offline", tone: "bad", value: "offline" },
  ];
  // "Suspended" only takes room while there are any.
  if (counts.suspended > 0 || state === "suspended") {
    states.push({
      count: counts.suspended,
      label: "Suspended",
      tone: "off",
      value: "suspended",
    });
  }
  return (
    <FleetStrip
      all="all"
      hrefOf={hrefOf}
      onState={onState}
      state={state}
      states={states}
      totals={totals}
    />
  );
}

function totalsOf(
  rows: readonly ServerRow[],
  ratesCurrent: boolean,
): FleetTotals {
  const speed = { received: 0, sent: 0, servers: 0 };
  const ways = { received: 0, sent: 0 };
  const traffic = { servers: 0, total: 0, ways };
  for (const row of rows) {
    const { network } = row;
    if (
      ratesCurrent &&
      row.state.key === "online" &&
      network.observedAt !== null
    ) {
      speed.servers += 1;
      speed.received += network.rxBps ?? 0;
      speed.sent += network.txBps ?? 0;
    }
    const { record, usedBytes } = row.traffic;
    if (record && usedBytes !== null) {
      traffic.servers += 1;
      traffic.total += record.total_bytes;
      ways.received += record.rx_bytes;
      ways.sent += record.tx_bytes;
    }
  }
  return {
    countries: countCountries(rows.map((row) => row.country)),
    speed,
    traffic,
  };
}
