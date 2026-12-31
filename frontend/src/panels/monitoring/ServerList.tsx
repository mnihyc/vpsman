import { ChevronRight } from "lucide-react";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { formatChartValue } from "../../components/charts";
import { CountryFlag } from "../../components/CountryFlag";
import { ServerLink } from "../../console/navigation";
import type { Metric } from "../../monitoring/metrics";
import {
  groupServers,
  isReporting,
  MOST_COMPARED,
  type GroupBy,
  type RankedServer,
  type ServerGroup,
  type ServerOrder,
} from "../../monitoring/ranking";
import { useByteUnitDisplayMode } from "../../panelDisplay";
import { formatShare } from "../../servers/serverWords";
import { SearchInput, Select } from "../../ui/controls";
import { NoRows, PickHint, useHeldOrder } from "./CompareParts";
import { CompareRow } from "./CompareRow";

/**
 * Every server in scope with its value right now. It is the legend of the
 * chart, the ranking, and the place to choose which servers the chart shows.
 */
export function ServerList({
  group,
  highlightId,
  leftOut,
  metric,
  onGroupChange,
  onHighlight,
  onLeaveOut,
  onOrderChange,
  onPickedChange,
  order,
  orders,
  pending,
  picked,
  ranked,
  rankedByRange,
  swatches,
}: {
  group: GroupBy;
  highlightId: string | null;
  leftOut: (id: string) => boolean;
  metric: Metric;
  onGroupChange: (group: GroupBy) => void;
  onHighlight: (id: string | null) => void;
  onLeaveOut: (id: string, leftOut: boolean) => void;
  onOrderChange: (order: ServerOrder) => void;
  onPickedChange: (ids: string[]) => void;
  order: ServerOrder;
  orders: ReadonlyArray<{ label: string; value: ServerOrder }>;
  /** Values are on their way, so a missing one is not a dash yet. */
  pending: boolean;
  picked: readonly string[];
  ranked: readonly RankedServer[];
  /** Entries carry the peak of the range where it is known. */
  rankedByRange: boolean;
  /** Of the servers the chart shows now. */
  swatches: ReadonlyMap<string, string>;
}) {
  const mode = useByteUnitDisplayMode();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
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

  const latest = useRef({ leftOut, onLeaveOut, onPickedChange, picked });
  latest.current = { leftOut, onLeaveOut, onPickedChange, picked };
  const pick = useCallback((id: string, ticked: boolean) => {
    const { onPickedChange: change, picked: ids } = latest.current;
    change(ticked ? [...ids, id] : ids.filter((other) => other !== id));
  }, []);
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
      <div className="monListTools">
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
        count={picked.length}
        onClear={() => onPickedChange([])}
        thing="server"
      >
        {groups
          ? `Each group shows its ${metric.additive ? "total" : "average"} and its highest server.`
          : "Tick servers to compare them in the chart."}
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
              setOpen((current) => {
                const next = new Set(current);
                if (!next.delete(entry.id)) next.add(entry.id);
                return next;
              })
            }
            open={open.has(entry.id) || Boolean(search)}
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
): { meter: number | null; meterLabel?: string; meterOver?: boolean } {
  if (metric.id === "traffic") {
    // For traffic the quota is the whole; without one a bar would mislead.
    const { over, percent } = entry.row.traffic;
    return {
      meter: percent,
      meterLabel: "Share of the traffic quota",
      meterOver: over,
    };
  }
  return {
    meter: value === null || largest <= 0 ? null : (value / largest) * 100,
    meterLabel: metric.share ? metric.label : undefined,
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
    return `${metrics.cores} ${metrics.cores === 1 ? "core" : "cores"}`;
  }
  if (metric.id === "traffic" && traffic.percent !== null) {
    return formatShare(traffic.percent);
  }
  return leftOut ? "Left out of charts" : null;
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
  return (
    <section aria-label={group.label} className="monGroup">
      <button aria-expanded={open} onClick={onToggle} type="button">
        <ChevronRight aria-hidden />
        <span className="monRowName">
          <strong>
            {by === "country" && group.id && (
              <CountryFlag country={group.id} decorative fallback="none" />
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
          <b>{format(metric.additive ? group.total : group.average)}</b>
          {group.highest !== null && (
            <small>highest {format(group.highest)}</small>
          )}
        </span>
      </button>
      {open && <ul>{children}</ul>}
    </section>
  );
}
