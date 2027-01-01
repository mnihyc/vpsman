import { ChevronRight } from "lucide-react";
import { useCallback, useMemo, useRef, type ReactNode } from "react";
import { formatChartValue } from "../../components/charts";
import { CountryFlag } from "../../components/CountryFlag";
import { ServerLink } from "../../console/navigation";
import { errorText } from "../../errorText";
import { useListMemory } from "../../listMemory";
import type { Direction, Metric } from "../../monitoring/metrics";
import {
  groupServers,
  isReporting,
  MOST_COMPARED,
  type GroupBy,
  type RankedServer,
  type ServerGroup,
  type ServerOrder,
} from "../../monitoring/ranking";
import {
  useByteCountFormatter,
  useByteRateFormatter,
  useByteUnitDisplayMode,
  usePanelDisplaySettings,
} from "../../panelDisplay";
import type { ServerRow } from "../../servers/serverRow";
import {
  capacityText,
  coresText,
  formatLoss,
  formatShare,
} from "../../servers/serverWords";
import type { TelemetryRollupRecord } from "../../types";
import { Button, SearchInput, Select } from "../../ui/controls";
import { quotaTone, toast, usageTone } from "../../ui/display";
import { NoRows, PickHint, useHeldOrder } from "./CompareParts";
import { CompareRow, type CompareRowProps } from "./CompareRow";

/**
 * Every server in scope with its value right now. It is the legend of the
 * chart, the ranking, and the place to choose which servers the chart shows.
 */
export function ServerList({
  direction,
  group,
  highlightId,
  leftOut,
  metric,
  onGroupChange,
  onHighlight,
  onLeaveOut,
  onOrderChange,
  onPick,
  onPickedChange,
  onShowPicked,
  order,
  orders,
  pending,
  picked,
  ranked,
  rankedByRange,
  rollups,
  swatches,
  total,
}: {
  direction: Direction;
  group: GroupBy;
  highlightId: string | null;
  leftOut: (id: string) => boolean;
  metric: Metric;
  onGroupChange: (group: GroupBy) => void;
  onHighlight: (id: string | null) => void;
  onLeaveOut: (id: string, leftOut: boolean) => void;
  onOrderChange: (order: ServerOrder) => void;
  onPick: (id: string, picked: boolean) => void;
  /** Exactly these. */
  onPickedChange: (ids: string[]) => void;
  /** Shows the ticked servers again instead of the sum of all. */
  onShowPicked: () => void;
  order: ServerOrder;
  orders: ReadonlyArray<{ label: string; value: ServerOrder }>;
  /** Values are on their way, so a missing one is not a dash yet. */
  pending: boolean;
  picked: readonly string[];
  ranked: readonly RankedServer[];
  /** Entries carry the peak of the range where it is known. */
  rankedByRange: boolean;
  /** Newest rollup of each server. */
  rollups: ReadonlyMap<string, TelemetryRollupRecord>;
  /** Of the servers the chart shows now. */
  swatches: ReadonlyMap<string, string>;
  /** The chart adds all servers up. */
  total: boolean;
}) {
  const mode = useByteUnitDisplayMode();
  const second = useSecondFact(metric, direction, rollups);
  const [search, setSearch] = useListMemory("compare:search", "");
  const [folded, setFolded] = useListMemory<readonly string[]>(
    "stays:compare-folded",
    NONE_FOLDED,
  );
  const { hold, inOrder, letGo } = useHeldOrder(`${metric.id}:${order}`);

  const shown = useMemo(
    () => inOrder(matching(ranked, search), (entry) => entry.row.id),
    [inOrder, ranked, search],
  );
  const groups = useMemo(
    () => (group === "none" ? null : groupServers(shown, group, metric)),
    [group, metric, shown],
  );
  // The control plane only names the servers with the highest peaks.
  const peaked =
    rankedByRange && !groups
      ? shown.filter((entry) => entry.peak !== null)
      : NO_ENTRIES;
  const rest =
    peaked.length > 0 ? shown.filter((entry) => entry.peak === null) : shown;
  const full = picked.length >= MOST_COMPARED;
  // The same provider or tag keeps its fold while another grouping is shown.
  const foldName = (entry: ServerGroup) => `${group}:${entry.id}`;
  const allFolded =
    groups !== null &&
    groups.every((entry) => folded.includes(foldName(entry)));

  const latest = useRef({ leftOut, onLeaveOut, onPick, onPickedChange });
  latest.current = { leftOut, onLeaveOut, onPick, onPickedChange };
  const pick = useCallback(
    (id: string, ticked: boolean) => latest.current.onPick(id, ticked),
    [],
  );
  const options = useCallback((id: string) => {
    const isLeftOut = latest.current.leftOut(id);
    return [
      {
        label: "Show only this one",
        onSelect: () => latest.current.onPickedChange([id]),
      },
      {
        description: isLeftOut
          ? undefined
          : "The chart then shows it only when you tick it",
        label: isLeftOut ? "Include in charts again" : "Leave out of charts",
        onSelect: () => latest.current.onLeaveOut(id, !isLeftOut),
      },
    ];
  }, []);

  function rowsOf(
    entries: readonly RankedServer[],
    valueOf: (entry: RankedServer) => number | null,
  ) {
    const largest = metric.share
      ? 1
      : Math.max(0, ...entries.map((entry) => valueOf(entry) ?? 0));
    return entries.map((entry) => {
      const { row } = entry;
      const value = valueOf(entry);
      const silent = value === null && !isReporting(row);
      return (
        <CompareRow
          {...barOf(entry, metric, value, largest)}
          disabled={full && !picked.includes(row.id)}
          highlighted={row.id === highlightId}
          id={row.id}
          key={row.id}
          more={silent ? null : second(row)}
          name={row.name}
          note={noteOf(entry, metric, leftOut(row.id))}
          onHighlight={onHighlight}
          onPick={pick}
          options={options}
          picked={picked.includes(row.id)}
          silent={silent}
          swatch={swatches.get(row.id) ?? null}
          things="servers"
          title={serverTitle}
          value={
            silent
              ? row.state.label
              : pending && value === null
                ? ""
                : formatChartValue(value, metric.unit, mode)
          }
        />
      );
    });
  }

  return (
    <div className="monList">
      <div className="monListTools" data-page-search>
        <SearchInput
          label="Find servers"
          onChange={setSearch}
          placeholder="Name or tag"
          value={search}
        />
        <Select
          aria-label="Order"
          onChange={(event) => onOrderChange(event.target.value as ServerOrder)}
          options={orders}
          value={order}
        />
        <Select
          aria-label="Group"
          onChange={(event) => onGroupChange(event.target.value as GroupBy)}
          options={GROUPS}
          value={group}
        />
      </div>
      <PickHint
        actions={
          groups &&
          groups.length > 0 && (
            <Button
              onClick={() => {
                const shownNow = groups.map(foldName);
                setFolded((current) => {
                  const others = current.filter(
                    (name) => !shownNow.includes(name),
                  );
                  return allFolded ? others : [...others, ...shownNow];
                });
              }}
              variant="link"
            >
              {allFolded ? "Open all groups" : "Fold all groups"}
            </Button>
          )
        }
        count={total ? 0 : picked.length}
        onClear={() => onPickedChange([])}
        thing="server"
      >
        {total ? (
          <>
            All servers added up.{" "}
            {picked.length > 0 ? (
              <Button onClick={onShowPicked} variant="link">
                {picked.length === 1
                  ? "Show the ticked server"
                  : `Show the ${picked.length} ticked servers`}
              </Button>
            ) : (
              "Tick some to compare."
            )}
          </>
        ) : (
          <>
            Top <LineCount additive={metric.additive} /> servers in the chart.
            Tick some to compare.
          </>
        )}
      </PickHint>
      <div
        className="monListRows"
        onPointerEnter={() => hold(ranked.map((entry) => entry.row.id))}
        onPointerLeave={() => {
          letGo();
          onHighlight(null);
        }}
      >
        {shown.length === 0 && (
          <NoRows onClear={search ? () => setSearch("") : undefined}>
            {search ? "No server matches" : "No servers"}
          </NoRows>
        )}
        {groups?.map((entry) => (
          <GroupRows
            by={group}
            group={entry}
            key={entry.id}
            metric={metric}
            onToggle={() =>
              setFolded((current) =>
                current.includes(foldName(entry))
                  ? current.filter((name) => name !== foldName(entry))
                  : [...current, foldName(entry)],
              )
            }
            open={!folded.includes(foldName(entry)) || Boolean(search)}
          >
            {rowsOf(entry.members, valueNow)}
          </GroupRows>
        ))}
        {peaked.length > 0 && (
          <>
            <h3 className="monListPart">
              {metric.id === "traffic"
                ? "Most in this range"
                : "Highest peaks in this range"}
            </h3>
            <ul aria-label="Highest in this range">
              {rowsOf(peaked, (entry) => entry.peak)}
            </ul>
            <h3 className="monListPart">
              {metric.id === "traffic"
                ? "All others, this cycle"
                : "All others, right now"}
            </h3>
          </>
        )}
        {!groups && (
          <ul aria-label={`Servers by ${metric.label}`}>
            {rowsOf(rest, valueNow)}
          </ul>
        )}
      </div>
    </div>
  );
}

const NO_ENTRIES: readonly RankedServer[] = [];
const NONE_FOLDED: readonly string[] = [];

/** The control plane accepts between 3 and 16 lines. */
const LINE_COUNTS = [3, 4, 5, 6, 8, 10, 12, 16];

/** How many servers the chart shows while none is ticked, for this operator. */
function LineCount({ additive }: { additive: boolean }) {
  const { preferences, preferencesSaving, updatePreferences } =
    usePanelDisplaySettings();
  const key = additive
    ? "dashboard_network_top_limit"
    : "dashboard_resource_top_limit";
  const count = preferences[key];
  return (
    <Select
      aria-label="Servers in the chart"
      className="monTop"
      disabled={preferencesSaving}
      onChange={(event) => {
        updatePreferences({ [key]: Number(event.target.value) }).catch(
          (failure: unknown) =>
            toast({
              detail: errorText(failure),
              title: "The setting was not saved",
              tone: "bad",
            }),
        );
      }}
      options={[...new Set([...LINE_COUNTS, count])]
        .sort((left, right) => left - right)
        .map((option) => ({ label: String(option), value: String(option) }))}
      value={String(count)}
    />
  );
}

const valueNow = (entry: RankedServer) => entry.value;

const serverTitle = (id: string, name: string) => (
  <ServerLink id={id} tab="metrics">
    {name}
  </ServerLink>
);

const GROUPS: ReadonlyArray<{ label: string; value: GroupBy }> = [
  { label: "No groups", value: "none" },
  { label: "By provider", value: "provider" },
  { label: "By country", value: "country" },
  { label: "By tag", value: "tag" },
  { label: "By status", value: "status" },
];

function matching(
  entries: readonly RankedServer[],
  search: string,
): readonly RankedServer[] {
  const words = search.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return entries;
  return entries.filter(({ row }) => {
    const text = [row.name, row.id, ...row.server.tags]
      .join(" ")
      .toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** Size of a value: its share of the whole, or of the largest in the list. */
function barOf(
  entry: RankedServer,
  metric: Metric,
  value: number | null,
  largest: number,
): Pick<CompareRowProps, "meter" | "meterLabel" | "meterTone"> {
  if (metric.id === "traffic") {
    // For traffic the quota is the whole; without one a bar would mislead.
    const { percent } = entry.row.traffic;
    return {
      meter: percent,
      meterLabel: "Share of the traffic quota",
      meterTone: quotaTone(percent),
    };
  }
  return {
    meter: value === null || largest <= 0 ? null : (value / largest) * 100,
    meterLabel: metric.share ? metric.label : undefined,
    meterTone:
      metric.share && value !== null ? usageTone(value * 100) : undefined,
  };
}

/** What the number alone does not say. */
function noteOf(
  entry: RankedServer,
  metric: Metric,
  leftOut: boolean,
): string | null {
  const { metrics, traffic } = entry.row;
  if (metric.id === "load" && metrics.cores !== null) {
    return coresText(metrics.cores);
  }
  if (metric.id === "traffic" && traffic.percent !== null) {
    return formatShare(traffic.percent);
  }
  return leftOut ? "Left out of charts" : null;
}

/** The amount behind a share, both directions of a sum, and what goes with it. */
function useSecondFact(
  metric: Metric,
  direction: Direction,
  rollups: ReadonlyMap<string, TelemetryRollupRecord>,
): (row: ServerRow) => string | null {
  const bytes = useByteCountFormatter();
  const rate = useByteRateFormatter();
  return ({ id, metrics, network, ping, traffic }) => {
    switch (metric.id) {
      case "cpu":
        return metrics.load1 === null
          ? null
          : `load ${formatChartValue(metrics.load1, "load")}${metrics.cores === null ? "" : `, ${coresText(metrics.cores)}`}`;
      case "memory":
        return metrics.memory && capacityText(metrics.memory, bytes);
      case "disk":
        return metrics.disk && capacityText(metrics.disk, bytes);
      case "network":
        return direction !== "both" ||
          network.rxBps === null ||
          network.txBps === null
          ? null
          : `↓ ${rate(network.rxBps)} ↑ ${rate(network.txBps)}`;
      case "traffic":
        return traffic.quotaBytes === null
          ? null
          : `of ${bytes(traffic.quotaBytes)}`;
      case "swap": {
        const total = rollups.get(id)?.swap_total_bytes_max ?? 0;
        return total > 0 ? `of ${bytes(total)}` : null;
      }
      case "connections":
        return (
          metrics.connections &&
          `TCP ${metrics.connections.tcp.toLocaleString("en")}, UDP ${metrics.connections.udp.toLocaleString("en")}`
        );
      case "latency":
        return ping?.lossRatio
          ? `${formatLoss(ping.lossRatio)} loss`
          : (ping?.targetName ?? null);
      case "loss":
        return ping?.latencyMs == null
          ? (ping?.targetName ?? null)
          : formatChartValue(ping.latencyMs, "ms");
      default:
        return null;
    }
  };
}

function GroupRows({
  by,
  children,
  group,
  metric,
  onToggle,
  open,
}: {
  by: GroupBy;
  children: ReactNode;
  group: ServerGroup;
  metric: Metric;
  onToggle: () => void;
  open: boolean;
}) {
  const mode = useByteUnitDisplayMode();
  const format = (value: number | null) =>
    formatChartValue(value, metric.unit, mode);
  const silent = group.members.length - group.reporting;
  const highest = group.members.find(
    (entry) => entry.value !== null && entry.value === group.highest,
  );
  return (
    <section aria-label={group.label} className="monGroup">
      <button aria-expanded={open} onClick={onToggle} type="button">
        <ChevronRight aria-hidden />
        <span className="monRowName">
          <strong>
            {by === "country" && group.id && (
              <CountryFlag country={group.id} fallback="none" />
            )}
            {group.label}
          </strong>
          <small>
            {group.members.length}{" "}
            {group.members.length === 1 ? "server" : "servers"}
            {silent > 0 && `, ${silent} not reporting`}
          </small>
        </span>
        <span className="monGroupValue num">
          <b>
            {format(metric.additive ? group.total : group.average)}
            <small> {metric.additive ? "total" : "average"}</small>
          </b>
          {highest && group.members.length > 1 && (
            <small>
              highest {format(group.highest)}, {highest.row.name}
            </small>
          )}
        </span>
      </button>
      {open && <ul>{children}</ul>}
    </section>
  );
}
