import { useCallback, useMemo, useRef, useState } from "react";
import { formatChartValue } from "../../components/charts";
import { RouteLink, useServers } from "../../console/navigation";
import { MOST_COMPARED } from "../../monitoring/ranking";
import type {
  ComparedTunnel,
  TunnelMetric,
  TunnelOrder,
} from "../../monitoring/tunnelCompare";
import type { TunnelStatus } from "../../tunnelStatus";
import { SearchInput, Select } from "../../ui/controls";
import { NoRows, PickHint, useHeldOrder } from "./CompareParts";
import { CompareRow } from "./CompareRow";

/** Every tunnel with its value, worst first. Ticked ones go into the chart. */
export function TunnelList({
  compared,
  highlightId,
  metric,
  onHighlight,
  onOrderChange,
  onPickedChange,
  order,
  pending,
  picked,
  statusOf,
  swatches,
}: {
  compared: readonly ComparedTunnel[];
  highlightId: string | null;
  metric: TunnelMetric;
  onHighlight: (id: string | null) => void;
  onOrderChange: (order: TunnelOrder) => void;
  onPickedChange: (ids: string[]) => void;
  order: TunnelOrder;
  /** Values are on their way, so a missing one is not a dash yet. */
  pending: boolean;
  picked: readonly string[];
  statusOf: ReadonlyMap<string, TunnelStatus>;
  /** Of the tunnels the chart shows now. */
  swatches: ReadonlyMap<string, string>;
}) {
  const { name } = useServers();
  const [search, setSearch] = useState("");
  const { hold, inOrder, letGo } = useHeldOrder(`${metric.id}:${order}`);
  const shown = useMemo(() => {
    const words = search.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return inOrder(
      compared.filter(({ plan }) => {
        const text = [
          plan.name,
          plan.plan.interface_name,
          name(plan.left_client_id),
          name(plan.right_client_id),
        ]
          .join(" ")
          .toLocaleLowerCase();
        return words.every((word) => text.includes(word));
      }),
      (entry) => entry.plan.id,
    );
  }, [compared, inOrder, name, search]);
  const latest = useRef({ onPickedChange, picked });
  latest.current = { onPickedChange, picked };
  const pick = useCallback((id: string, ticked: boolean) => {
    const { onPickedChange: change, picked: ids } = latest.current;
    change(ticked ? [...ids, id] : ids.filter((other) => other !== id));
  }, []);
  const valueOf = (entry: ComparedTunnel) =>
    order === "range" ? entry.range : entry.now;
  const largest =
    metric.id === "loss"
      ? 1
      : Math.max(0, ...shown.map((entry) => valueOf(entry) ?? 0));

  return (
    <div className="monList">
      <div className="monListTools">
        <SearchInput
          label="Find tunnels"
          onChange={setSearch}
          placeholder="Tunnel or server"
          value={search}
        />
        <Select
          aria-label="Order"
          className="monWide"
          onChange={(event) => onOrderChange(event.target.value as TunnelOrder)}
          options={metric.id === "speed" ? SPEED_ORDERS : ORDERS}
          value={order}
        />
      </div>
      <PickHint
        count={picked.length}
        onClear={() => onPickedChange([])}
        thing="tunnel"
      >
        Tick one tunnel to see both ends, or several to compare them.
      </PickHint>
      <div
        className="monListRows"
        onPointerEnter={() => hold(compared.map((entry) => entry.plan.id))}
        onPointerLeave={() => {
          letGo();
          onHighlight(null);
        }}
      >
        {shown.length === 0 && (
          <NoRows onClear={search ? () => setSearch("") : undefined}>
            {search ? "No tunnel matches" : "No tunnels between these servers"}
          </NoRows>
        )}
        <ul aria-label={`Tunnels by ${metric.label.toLowerCase()}`}>
          {shown.map((entry) => {
            const { plan } = entry;
            const value = valueOf(entry);
            const whole =
              metric.id === "speed" ? plan.plan.bandwidth_mbps : largest;
            return (
              <CompareRow
                disabled={
                  picked.length >= MOST_COMPARED && !picked.includes(plan.id)
                }
                highlighted={plan.id === highlightId}
                id={plan.id}
                key={plan.id}
                meter={
                  value === null || whole <= 0 ? null : (value / whole) * 100
                }
                meterLabel={
                  metric.id === "speed"
                    ? "Share of the set bandwidth"
                    : undefined
                }
                name={plan.name}
                note={noteOf(entry, metric, statusOf.get(plan.id))}
                onHighlight={onHighlight}
                onPick={pick}
                picked={picked.includes(plan.id)}
                stacked
                swatch={swatches.get(plan.id) ?? null}
                things="tunnels"
                title={tunnelTitle}
                value={
                  pending && value === null
                    ? ""
                    : formatChartValue(value, metric.unit)
                }
              />
            );
          })}
        </ul>
      </div>
    </div>
  );
}

const ORDERS: ReadonlyArray<{ label: string; value: TunnelOrder }> = [
  { label: "Highest now", value: "now" },
  { label: "Highest average in this range", value: "range" },
  { label: "Name", value: "name" },
];

const SPEED_ORDERS: ReadonlyArray<{ label: string; value: TunnelOrder }> = [
  { label: "Slowest for its bandwidth, last test", value: "now" },
  { label: "Slowest for its bandwidth, this range", value: "range" },
  { label: "Name", value: "name" },
];

const tunnelTitle = (id: string, label: string) => (
  <RouteLink item={id} subpage="tunnel_plans" view="Network">
    {label}
  </RouteLink>
);

/** A problem says more than the number; a healthy tunnel needs no words. */
function noteOf(
  entry: ComparedTunnel,
  metric: TunnelMetric,
  status: TunnelStatus | undefined,
): string | null {
  if (status && status.group !== "healthy" && status.group !== "loading") {
    if (status.group !== "unconfirmed" || entry.now === null) {
      return status.label;
    }
  }
  return metric.id === "speed" && entry.now !== null
    ? `of ${formatChartValue(entry.plan.plan.bandwidth_mbps, "mbps")}`
    : null;
}
