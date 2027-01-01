import { RefreshCw } from "lucide-react";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { HistoryRange, ServerHistoryData } from "../../monitoring/history";
import {
  performanceCharts,
  type HistoryChart,
} from "../../monitoring/historyCharts";
import { useByteCountFormatter } from "../../panelDisplay";
import { Button, IconButton, Segmented } from "../../ui/controls";
import { Empty, Notice } from "../../ui/display";
import "../../ui/pages/charts.css";
import { formatMoment, getPreferredTimeZone } from "../../utils";
import { ChartCard } from "./ChartCard";
import { PingHistory } from "./PingHistory";
import { rangeName, type ChartRange } from "./range";
import { RangePicker } from "./RangePicker";
import { spokenStep } from "./timeLabels";
import { TimeSeriesChart } from "./TimeSeriesChart";

export type HistorySection = "performance" | "ping";

/**
 * The history of one server: one time range, one crosshair, all charts. The
 * console and shared pages give it the same data and look the same.
 */
export function HistoryView({
  data,
  error,
  expected = USUAL_CHARTS,
  exportPrefix,
  hiddenPingIds,
  loadedAt,
  loading,
  networkDetail,
  onHiddenPingIdsChange,
  onRangeChange,
  onRefresh,
  onSectionChange,
  pingSetup,
  range,
  section,
  sections,
  trafficCounted,
  trafficNote,
}: {
  data: ServerHistoryData | null;
  error: string | null;
  /** Titles that hold the places of the charts until the first data is there. */
  expected?: readonly string[];
  /** Start of every CSV name. Must not carry ids on a shared page. */
  exportPrefix: string;
  hiddenPingIds: readonly string[];
  /** When the shown data arrived, in milliseconds. */
  loadedAt: number | null;
  /** The shown data does not match the chosen range yet, or there is none. */
  loading: boolean;
  /** Takes the place after the charts, such as the speed of each interface. */
  networkDetail?: ReactNode;
  onHiddenPingIdsChange: (ids: string[]) => void;
  onRangeChange: (range: ChartRange) => void;
  onRefresh?: () => void;
  onSectionChange: (section: HistorySection) => void;
  /** What to do when no ping target checks the server. */
  pingSetup?: ReactNode;
  range: ChartRange;
  section: HistorySection;
  sections: readonly HistorySection[];
  trafficCounted: boolean;
  /** Where the traffic cycle stands, for the traffic chart. */
  trafficNote?: string | null;
}) {
  const timeZone = getPreferredTimeZone();
  const dock = useDockTop();
  const charts = useMemo(
    () => (data ? performanceCharts(data, { timeZone, trafficCounted }) : []),
    [data, timeZone, trafficCounted],
  );
  const zoom = (startUnix: number, endUnix: number) =>
    onRangeChange({ endUnix, startUnix, window: "custom" });
  const exportName = (id: string) => `${exportPrefix}-${id}-${range.window}`;
  // Traffic is a sum, and its title says for how long.
  const averages =
    data && (section === "ping" || data.resources || data.network);

  return (
    <div
      className="hist"
      ref={dock.ref}
      style={{ "--hist-top": `${dock.top}px` } as CSSProperties}
    >
      <div className="histBar">
        {sections.length > 1 && (
          <Segmented
            label="What to show"
            onChange={onSectionChange}
            options={SECTIONS.filter((option) =>
              sections.includes(option.value),
            )}
            value={section}
          />
        )}
        <span className="histNote">
          {averages && !loading && resolutionNote(data.range)}
        </span>
        <RangePicker onChange={onRangeChange} value={range} />
        {onRefresh && (
          <IconButton
            busy={loading && data !== null}
            icon={RefreshCw}
            label="Refresh charts"
            onClick={onRefresh}
          />
        )}
      </div>
      {error && (
        <Notice
          action={
            onRefresh && (
              <Button onClick={onRefresh} size="sm">
                Try again
              </Button>
            )
          }
          title={
            data && loadedAt !== null
              ? `Could not refresh. Showing ${formatMoment(new Date(loadedAt).toISOString())}`
              : "The history could not be loaded"
          }
          tone="bad"
        >
          {error}
        </Notice>
      )}
      {section === "ping" ? (
        <PingHistory
          data={data}
          exportName={exportName}
          hiddenIds={hiddenPingIds}
          loading={loading}
          onHiddenIdsChange={onHiddenPingIdsChange}
          onRangeSelect={zoom}
          setup={pingSetup}
        />
      ) : data && charts.length === 0 ? (
        <Empty compact title="No history to show">
          Nothing was measured in this time: {rangeName(range, timeZone)}.
        </Empty>
      ) : (
        <div className="histGrid">
          {data
            ? charts.map((chart) => (
                <ChartCard
                  info={chart.help}
                  key={chart.id}
                  meta={<ChartFact chart={chart} trafficNote={trafficNote} />}
                  title={chart.title}
                >
                  <TimeSeriesChart
                    busy={loading}
                    empty={chart.empty}
                    exportName={exportName(chart.id)}
                    kind={chart.kind}
                    label={chart.title}
                    onRangeSelect={zoom}
                    range={chart.range}
                    series={chart.series}
                    syncGroup="server-history"
                    thresholds={chart.thresholds}
                    times={chart.times}
                    unit={chart.unit}
                    yScale={chart.yScale}
                  />
                </ChartCard>
              ))
            : !error &&
              expected.map((title) => (
                <ChartCard key={title} title={title}>
                  <TimeSeriesChart
                    busy
                    label={title}
                    series={[]}
                    times={[]}
                    unit="count"
                  />
                </ChartCard>
              ))}
          {charts.some((chart) => chart.id === "network") && networkDetail}
        </div>
      )}
    </div>
  );
}

/** Height of the page header that sticks above, so the range docks under it. */
function useDockTop() {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  useLayoutEffect(() => {
    const head = ref.current
      ?.closest(".main")
      ?.querySelector<HTMLElement>(":scope > .pageHead");
    if (!head) return undefined;
    const measure = () => setTop(head.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(head);
    return () => observer.disconnect();
  }, []);
  return { ref, top };
}

const SECTIONS: ReadonlyArray<{ label: string; value: HistorySection }> = [
  { label: "Performance", value: "performance" },
  { label: "Ping", value: "ping" },
];

/** Nearly every server has these. */
const USUAL_CHARTS: readonly string[] = ["CPU", "Load", "Memory", "Disk"];

function resolutionNote(range: HistoryRange): string {
  return range.coarse
    ? `${spokenStep(range.stepSecs)} averages, the finest kept for this time`
    : `${spokenStep(range.stepSecs)} averages`;
}

function ChartFact({
  chart,
  trafficNote,
}: {
  chart: HistoryChart;
  trafficNote?: string | null;
}) {
  const formatBytes = useByteCountFormatter();
  if (chart.id === "traffic") {
    const resets = chart.resets
      ? `${chart.resets} ${chart.resets === 1 ? "interval" : "intervals"} left out after a counter reset`
      : null;
    return <>{[trafficNote, resets].filter(Boolean).join(", ")}</>;
  }
  if (chart.cores) {
    return <>{`${chart.cores} ${chart.cores === 1 ? "core" : "cores"}`}</>;
  }
  return chart.capacityBytes ? <>{formatBytes(chart.capacityBytes)}</> : null;
}
