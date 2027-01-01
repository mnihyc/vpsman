import { memo, useCallback, useMemo, useRef } from "react";
import { formatChartValue } from "../../components/charts";
import { RouteLink, useServers } from "../../console/navigation";
import { useListMemory } from "../../listMemory";
import { MOST_COMPARED } from "../../monitoring/ranking";
import {
  TUNNEL_METRICS,
  type ComparedTunnel,
  type TunnelMetric,
  type TunnelMetricId,
  type TunnelOrder,
} from "../../monitoring/tunnelCompare";
import type { TunnelStatus } from "../../tunnelStatus";
import { SearchInput, Select } from "../../ui/controls";
import { Meter, Status, type Tone } from "../../ui/display";
import { lossTone } from "../network/networkText";
import { NoRows, PickHint, useHeldOrder } from "./CompareParts";
import { PickBox } from "./CompareRow";

/**
 * Every tunnel with its latency, loss and speed, worst first. The heading
 * says by which of them. Ticked tunnels go into the charts.
 */
export function TunnelList({
  compared,
  highlightId,
  metric,
  onHighlight,
  onMetricChange,
  onOrderChange,
  onPick,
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
  onMetricChange: (metric: TunnelMetricId) => void;
  onOrderChange: (order: TunnelOrder) => void;
  onPick: (id: string, picked: boolean) => void;
  /** Exactly these. */
  onPickedChange: (ids: string[]) => void;
  order: TunnelOrder;
  /** Values are on their way, so a missing one is not a dash yet. */
  pending: boolean;
  picked: readonly string[];
  statusOf: ReadonlyMap<string, TunnelStatus>;
  /** Of the tunnels the charts show now. */
  swatches: ReadonlyMap<string, string>;
}) {
  const { byId, name } = useServers();
  // The servers of a tunnel are found by the words that find them elsewhere.
  const [search, setSearch] = useListMemory("compare:search", "");
  const { hold, inOrder, letGo } = useHeldOrder(`${metric.id}:${order}`);
  const shown = useMemo(() => {
    const words = search.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return inOrder(
      compared.filter(({ plan }) => {
        const text = [
          plan.name,
          plan.plan.interface_name,
          ...[plan.left_client_id, plan.right_client_id].flatMap((id) => [
            id,
            name(id),
            ...(byId.get(id)?.tags ?? []),
          ]),
        ]
          .join(" ")
          .toLocaleLowerCase();
        return words.every((word) => text.includes(word));
      }),
      (entry) => entry.plan.id,
    );
  }, [byId, compared, inOrder, name, search]);
  const latest = useRef(onPick);
  latest.current = onPick;
  const pick = useCallback(
    (id: string, ticked: boolean) => latest.current(id, ticked),
    [],
  );
  const text = (value: number | null, unit: TunnelMetric["unit"]) =>
    pending && value === null ? "" : formatChartValue(value, unit);
  const average = (value: number | null, unit: TunnelMetric["unit"]) =>
    value === null ? null : `avg ${formatChartValue(value, unit)}`;

  return (
    <div className="monList">
      <div className="monListTools" data-page-search>
        <SearchInput
          label="Find tunnels"
          onChange={setSearch}
          placeholder="Tunnel, server or tag"
          value={search}
        />
        <Select
          aria-label="Order"
          onChange={(event) => onOrderChange(event.target.value as TunnelOrder)}
          options={metric.id === "speed" ? SPEED_ORDERS : ORDERS}
          value={order}
        />
      </div>
      <PickHint
        charts="The charts show"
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
        <div aria-label="Worst first by" className="monTunnelHead" role="group">
          <span>Tunnel</span>
          {TUNNEL_METRICS.map((entry) => (
            <button
              aria-label={`Order by ${entry.label.toLowerCase()}`}
              aria-pressed={entry.id === metric.id && order !== "name"}
              key={entry.id}
              onClick={() => onMetricChange(entry.id)}
              type="button"
            >
              {entry.id === "loss" ? "Loss" : entry.label}
            </button>
          ))}
        </div>
        {shown.length === 0 && (
          <NoRows onClear={search ? () => setSearch("") : undefined}>
            {search ? "No tunnel matches" : "No tunnels between these servers"}
          </NoRows>
        )}
        <ul aria-label={`Tunnels by ${metric.label.toLowerCase()}`}>
          {shown.map(({ now, plan, range }) => {
            const status = statusOf.get(plan.id);
            const quiet =
              !status ||
              status.group === "healthy" ||
              status.group === "loading" ||
              (status.group === "unconfirmed" && now.latency !== null);
            return (
              <TunnelRow
                bandwidth={plan.plan.bandwidth_mbps}
                between={`${name(plan.left_client_id)} – ${name(plan.right_client_id)}`}
                disabled={
                  picked.length >= MOST_COMPARED && !picked.includes(plan.id)
                }
                highlighted={plan.id === highlightId}
                id={plan.id}
                key={plan.id}
                latency={text(now.latency, "ms")}
                latencyAverage={average(range.latency, "ms")}
                loss={text(now.loss, "percent")}
                lossAverage={average(range.loss, "percent")}
                lossTone={lossTone(now.loss)}
                name={plan.name}
                onHighlight={onHighlight}
                onPick={pick}
                picked={picked.includes(plan.id)}
                ranked={order === "name" ? null : metric.id}
                speed={text(now.speed, "mbps")}
                speedShare={
                  now.speed === null || plan.plan.bandwidth_mbps <= 0
                    ? null
                    : (now.speed / plan.plan.bandwidth_mbps) * 100
                }
                state={quiet ? null : status.label}
                swatch={swatches.get(plan.id) ?? null}
                tone={status?.tone ?? "off"}
              />
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/** Many of them change with every update, so each draws only its own change. */
const TunnelRow = memo(function TunnelRow({
  bandwidth,
  between,
  disabled,
  highlighted,
  id,
  latency,
  latencyAverage,
  loss,
  lossAverage,
  lossTone: lost,
  name,
  onHighlight,
  onPick,
  picked,
  ranked,
  speed,
  speedShare,
  state,
  swatch,
  tone,
}: {
  bandwidth: number;
  /** Its two servers. */
  between: string;
  disabled: boolean;
  highlighted: boolean;
  id: string;
  latency: string;
  latencyAverage: string | null;
  loss: string;
  lossAverage: string | null;
  lossTone: "bad" | "warn" | undefined;
  name: string;
  onHighlight: (id: string) => void;
  onPick: (id: string, picked: boolean) => void;
  picked: boolean;
  /** The value the list is ordered by. */
  ranked: TunnelMetricId | null;
  speed: string;
  /** Of the set bandwidth, in percent. */
  speedShare: number | null;
  /** What is wrong with it. Null when all is well. */
  state: string | null;
  swatch: string | null;
  tone: Tone;
}) {
  return (
    <li
      className="monRow monTunnelRow"
      data-highlighted={highlighted || undefined}
      onPointerEnter={() => onHighlight(id)}
    >
      <PickBox
        disabled={disabled}
        id={id}
        name={name}
        onPick={onPick}
        picked={picked}
        swatch={swatch}
        things="tunnels"
      />
      <span className="monRowName" title={`${name}, ${between}`}>
        <RouteLink item={id} subpage="tunnel_plans" view="Network">
          {name}
        </RouteLink>
        {state ? (
          <Status tone={tone}>{state}</Status>
        ) : (
          <small>{between}</small>
        )}
      </span>
      <span
        className="monTunnelValue num"
        data-ranked={ranked === "latency" || undefined}
      >
        <span>{latency}</span>
        <small>{latencyAverage}</small>
      </span>
      <span
        className="monTunnelValue num"
        data-ranked={ranked === "loss" || undefined}
        data-tone={lost}
      >
        <span>{loss}</span>
        <small>{lossAverage}</small>
      </span>
      <span
        className="monTunnelValue num"
        data-ranked={ranked === "speed" || undefined}
      >
        <span>{speed}</span>
        <small>
          {speedShare !== null && (
            <Meter label="Share of the set bandwidth" value={speedShare} />
          )}
          of {formatChartValue(bandwidth, "mbps")}
        </small>
      </span>
    </li>
  );
});

const ORDERS: ReadonlyArray<{ label: string; value: TunnelOrder }> = [
  { label: "Highest now", value: "now" },
  { label: "Highest average", value: "range" },
  { label: "Name", value: "name" },
];

const SPEED_ORDERS: ReadonlyArray<{ label: string; value: TunnelOrder }> = [
  { label: "Slowest for its bandwidth", value: "now" },
  { label: "Slowest on average", value: "range" },
  { label: "Name", value: "name" },
];
