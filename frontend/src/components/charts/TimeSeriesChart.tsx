import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useByteUnitDisplayMode } from "../../panelDisplay";
import {
  tokenColor,
  useAppearance,
  useResolvedTheme,
} from "../../ui/appearance";
import "../../ui/pages/charts.css";
import { getPreferredTimeZone } from "../../utils";
import { chartCsv, downloadText } from "./chartCsv";
import { ChartLegend } from "./ChartLegend";
import { ChartMenu } from "./ChartMenu";
import { useChartSlots } from "./ChartSlots";
import { ChartTable } from "./ChartTable";
import { ChartTooltip } from "./ChartTooltip";
import {
  MUTED_COLOR,
  resolveSeriesColor,
  seriesLook,
  seriesSwatch,
} from "./colors";
import {
  buildChartFrame,
  latestValue,
  nextSampledIndex,
  type ChartRangeBounds,
  type ChartTime,
} from "./frame";
import { DRAG_PX, type ChartKind, type PlotLive, type PlotView } from "./plot";
import { formatSampleTime } from "./timeLabels";
import {
  chartValueScale,
  formatChartTick,
  formatChartValue,
  NO_VALUE,
  type ChartUnitSpec,
  type ChartYScale,
} from "./units";
import { useChartLook } from "./useChartLook";
import { usePlot } from "./usePlot";

export type ChartSeries = {
  /** Theme token such as "--c1", or a CSS color chosen by a person. */
  color?: string;
  /** Tells it apart from another line of the same color. */
  dashed?: boolean;
  defaultHidden?: boolean;
  /** Column name in the CSV, with the stored unit where it differs. */
  exportLabel?: string;
  id: string;
  label: string;
  values: ReadonlyArray<number | null | undefined>;
};

export type ChartThreshold = {
  label: string;
  /** The label already says the value, such as "4 cores". */
  labelOnly?: boolean;
  tone?: "bad" | "warn";
  value: number;
};

export type TimeSeriesChartProps = {
  /** New data is on its way; the current picture stays, dimmed. */
  busy?: boolean;
  /** Why there is nothing to see, and what to do about it. */
  empty?: ReactNode;
  /** File name for the CSV. Without it the chart offers no download. */
  exportName?: string;
  hiddenIds?: readonly string[];
  highlightId?: string | null;
  kind?: ChartKind;
  /** What the chart shows, for headings, tables and screen readers. */
  label: string;
  /** "none" when a list beside the chart already names the series. */
  legend?: "auto" | "none";
  /** Charts that take turns in one place share how they are read. */
  lookName?: string;
  minVisible?: 0 | 1;
  onHiddenIdsChange?: (ids: string[]) => void;
  onHighlightChange?: (id: string | null) => void;
  /** Dragging across the chart asks for that span. */
  onRangeSelect?: (startUnix: number, endUnix: number) => void;
  range?: ChartRangeBounds;
  series: readonly ChartSeries[];
  /** "fill" takes the height of the container. */
  size?: "fill" | "lg" | "md" | "sm";
  /** Charts with the same group share one crosshair. */
  syncGroup?: string;
  thresholds?: readonly ChartThreshold[];
  times: ReadonlyArray<ChartTime>;
  unit: ChartUnitSpec;
  /** Capacities default to 0 to 100 %, everything else starts at zero. */
  yScale?: ChartYScale;
};

/** Far from every line, so moving the crosshair by key highlights none. */
const OFF_LINES = -10_000;

export function TimeSeriesChart({
  busy = false,
  empty = "No data in this range",
  exportName,
  hiddenIds,
  highlightId: givenHighlightId,
  kind = "line",
  label,
  legend = "auto",
  lookName,
  minVisible = 1,
  onHiddenIdsChange,
  onHighlightChange,
  onRangeSelect,
  range,
  series,
  size = "md",
  syncGroup,
  thresholds,
  times,
  unit,
  yScale: givenYScale,
}: TimeSeriesChartProps) {
  const theme = useResolvedTheme();
  const { accent } = useAppearance();
  const byteMode = useByteUnitDisplayMode();
  const timeZone = getPreferredTimeZone();
  const slots = useChartSlots();
  const captionId = useId();

  /** Whether this chart, not a synced one, is being read. */
  const [reading, setReading] = useState(false);
  const [pinnedUnix, setPinnedUnix] = useState<number | null>(null);
  const [ownHighlightId, setOwnHighlightId] = useState<string | null>(null);
  const {
    change: changeLook,
    look: { asTable, fit },
  } = useChartLook(lookName ?? label);
  const [spoken, setSpoken] = useState("");
  /** What the person chose; everything else follows `defaultHidden`. */
  const [choices, setChoices] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(),
  );
  const pressRef = useRef<{ touch: boolean; x: number; y: number } | null>(
    null,
  );

  const startUnix = range?.startUnix;
  const endUnix = range?.endUnix;
  const stepSecs = range?.stepSecs;
  const frame = useMemo(
    () =>
      buildChartFrame(
        times,
        series.map((entry) => entry.values),
        startUnix === undefined || endUnix === undefined
          ? undefined
          : { endUnix, startUnix, stepSecs },
      ),
    [endUnix, series, startUnix, stepSecs, times],
  );
  const hiddenKey = JSON.stringify(
    hiddenIds
      ? series.filter((entry) => hiddenIds.includes(entry.id)).map(idOf)
      : series
          .filter((entry) => choices.get(entry.id) ?? entry.defaultHidden)
          .map(idOf),
  );
  const hidden = useMemo(
    () => new Set<string>(JSON.parse(hiddenKey) as string[]),
    [hiddenKey],
  );
  const looks = useMemo(
    () =>
      series.map((entry, index) => {
        const look = entry.color
          ? { color: entry.color, dashed: Boolean(entry.dashed) }
          : seriesLook(index);
        return {
          color: resolveSeriesColor(look.color),
          dashed: look.dashed,
          muted: look.color === MUTED_COLOR,
          swatch: seriesSwatch(look),
        };
      }),
    // Tokens hold other values after the theme or accent changed.
    [accent, series, theme],
  );

  const highlightId =
    givenHighlightId !== undefined ? givenHighlightId : ownHighlightId;
  const yScale: ChartYScale = fit
    ? "fit"
    : (givenYScale ?? (unit === "percent" ? "full" : "zero"));
  // Pages write reference lines inline; compare what they say.
  const thresholdKey = JSON.stringify(thresholds ?? []);
  const view = useMemo((): PlotView => {
    const marks = JSON.parse(thresholdKey) as ChartThreshold[];
    return {
      axisText: tokenColor("--ink-3"),
      axisValue: (value) => formatChartTick(value, unit, byteMode),
      font: `${tokenColor("--fs-xs")} ${tokenColor("--font")}`,
      frame,
      grid: tokenColor("--chart-grid"),
      highlightText: tokenColor("--ink"),
      kind,
      series: series
        .map((entry, column) => ({
          color: looks[column].color,
          column,
          dashed: looks[column].dashed,
          id: entry.id,
          muted: looks[column].muted,
        }))
        .sort((left, right) => Number(right.muted) - Number(left.muted)),
      stepSecs,
      surface: tokenColor("--surface"),
      thresholds: marks.map((mark) => ({
        color: tokenColor(mark.tone ? `--${mark.tone}-ink` : "--ink-3"),
        label: mark.labelOnly
          ? mark.label
          : `${mark.label} ${formatChartValue(mark.value, unit, byteMode)}`,
        value: mark.value,
      })),
      timeZone,
      valueScale: (min, max) =>
        chartValueScale({
          intervals: size === "sm" ? 2 : 4,
          marks: yScale === "fit" ? [] : marks.map((mark) => mark.value),
          max: max ?? 0,
          min: min ?? 0,
          mode: byteMode,
          unit,
          yScale,
        }),
    };
  }, [
    byteMode,
    frame,
    kind,
    looks,
    series,
    size,
    stepSecs,
    thresholdKey,
    timeZone,
    unit,
    yScale,
  ]);

  const liveRef = useRef<PlotLive>({
    highlightId,
    inside: false,
    pinnedUnix,
  });
  liveRef.current.highlightId = highlightId;
  liveRef.current.pinnedUnix = pinnedUnix;

  const hasData = frame.columns.some((column) =>
    column.some((value) => value !== null),
  );
  const highlight = (id: string | null) => {
    setOwnHighlightId(id);
    onHighlightChange?.(id);
  };
  const { cursor, hostRef, plotRef } = usePlot({
    drawn: hasData && !asTable,
    hidden,
    live: liveRef,
    onHighlight: highlight,
    onSelect: onRangeSelect ?? null,
    syncGroup,
    view,
  });

  useLayoutEffect(() => {
    // Over the plot, the plot itself follows the nearest line.
    if (liveRef.current.inside) return;
    const index = view.series.findIndex((entry) => entry.id === highlightId);
    plotRef.current?.setSeries(
      index < 0 ? null : index + 1,
      { focus: true },
      false,
    );
  }, [highlightId, view]);

  // A held moment that scrolled out of the range is no longer there to read.
  const pinnedLost = pinnedUnix !== null && pinnedUnix < frame.domain[0];
  useLayoutEffect(() => {
    if (pinnedLost) release();
  }, [pinnedLost]);

  const visible = series.filter((entry) => !hidden.has(entry.id));
  const format = (value: number | null | undefined) =>
    formatChartValue(value, unit, byteMode);

  function changeHidden(ids: string[], next: Map<string, boolean>) {
    if (hiddenIds && onHiddenIdsChange) onHiddenIdsChange(ids);
    else setChoices(next);
  }

  function toggleSeries(id: string) {
    const hide = !hidden.has(id);
    if (hide && visible.length <= minVisible) return;
    const others = (hiddenIds ?? []).filter((candidate) => candidate !== id);
    changeHidden(
      hide ? [...others, id] : others,
      new Map(choices).set(id, hide),
    );
  }

  function showOnly(ids: ReadonlySet<string>) {
    changeHidden(
      series.filter((entry) => !ids.has(entry.id)).map(idOf),
      new Map(series.map((entry) => [entry.id, !ids.has(entry.id)])),
    );
  }

  /** Keeps the crosshair at a moment until it is released. */
  function hold(unix: number) {
    liveRef.current.pinnedUnix = unix;
    setPinnedUnix(unix);
    setReading(true);
    plotRef.current?.setCursor({ left: 0, top: OFF_LINES });
  }

  function release() {
    liveRef.current.pinnedUnix = null;
    setPinnedUnix(null);
  }

  function leave() {
    release();
    setReading(false);
    plotRef.current?.setCursor({ left: -10, top: -10 });
  }

  function sampleAt(clientX: number): number | null {
    const plot = plotRef.current;
    if (!plot) return null;
    const index = plot.posToIdx(
      clientX - plot.over.getBoundingClientRect().left,
    );
    return frame.sampled[index] ? frame.times[index] : null;
  }

  /** A click holds the reading; the next one lets go of it. */
  function click(event: MouseEvent) {
    const press = pressRef.current;
    if (press && distance(press, event) >= DRAG_PX) return;
    const unix = sampleAt(event.clientX);
    // A finger cannot hover, so tapping another place reads that place.
    if (pinnedUnix !== null && !(press?.touch && unix !== pinnedUnix)) {
      if (press?.touch) leave();
      else release();
    } else if (unix !== null) {
      hold(unix);
    }
  }

  /** Sliding a finger sideways reads along the line. */
  function slide(event: PointerEvent) {
    const press = pressRef.current;
    if (!press?.touch || distance(press, event) < DRAG_PX) return;
    const unix = sampleAt(event.clientX);
    if (unix !== null && unix !== pinnedUnix) hold(unix);
  }

  function inspect(event: KeyboardEvent) {
    const plot = plotRef.current;
    const last = frame.times.length - 1;
    if (!plot || last < 0) return;
    if (event.key === "Escape" && (pinnedUnix !== null || cursor)) {
      event.stopPropagation();
      leave();
      return;
    }
    if (event.key === "Enter" && cursor) {
      if (pinnedUnix !== null) release();
      else if (frame.sampled[cursor.index]) hold(frame.times[cursor.index]);
      return;
    }
    const pace = event.shiftKey ? 10 : 1;
    const from = cursor?.index ?? last;
    const next = {
      ArrowLeft: cursor ? nextSampledIndex(frame, from, -1, pace) : last,
      ArrowRight: nextSampledIndex(frame, from, 1, pace),
      End: last,
      Home: 0,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    release();
    setReading(true);
    plot.setCursor({
      left: plot.valToPos(plot.data[0][next], "x"),
      top: OFF_LINES,
    });
    setSpoken(
      `${formatSampleTime(frame.times[next], stepSecs, timeZone)}: ${visible
        .slice(0, 6)
        .map((entry) => {
          const column = series.indexOf(entry);
          return `${entry.label} ${spokenValue(format(frame.columns[column][next]))}`;
        })
        .join(", ")}`,
    );
  }

  const index =
    cursor && cursor.index < frame.times.length ? cursor.index : null;
  const readingOf = (column: number) =>
    format(
      index === null
        ? latestValue(frame.columns[column])
        : frame.columns[column][index],
    );
  const named = series.length > 1 && legend === "auto";
  // Two or three short names fit beside a card's title. That keeps the plots
  // of neighboring cards on one line whether or not they need a legend.
  const legendSlot = named && series.length <= 3 ? slots?.reading : null;
  const summary = visible
    .map((entry) => {
      const column = series.indexOf(entry);
      return `${entry.label} ${spokenValue(format(latestValue(frame.columns[column])))}`;
    })
    .join(", ");

  const names = named && hasData && (
    <ChartLegend
      entries={series.map((entry, column) => ({
        hidden: hidden.has(entry.id),
        id: entry.id,
        label: entry.label,
        reading: readingOf(column),
        swatch: looks[column].swatch,
      }))}
      highlightId={highlightId}
      label={label}
      onHighlight={highlight}
      onIsolate={(id) => showOnly(new Set([id]))}
      onShowAll={() => showOnly(new Set(series.map(idOf)))}
      onToggle={toggleSeries}
      visibleFloor={minVisible}
    />
  );
  const menu = hasData && (
    <ChartMenu
      asTable={asTable}
      fit={fit}
      label={label}
      onAsTableChange={(shown) => changeLook({ asTable: shown })}
      onExport={
        exportName
          ? () =>
              downloadText(
                `${exportName}.csv`,
                chartCsv(
                  frame,
                  visible.map((entry) => ({
                    column: series.indexOf(entry),
                    name: entry.exportLabel ?? entry.label,
                  })),
                ),
                "text/csv;charset=utf-8",
              )
          : undefined
      }
      onFitChange={(fitted) => changeLook({ fit: fitted })}
    />
  );

  return (
    <figure
      aria-busy={busy || undefined}
      aria-labelledby={captionId}
      className="chart"
      data-busy={busy || undefined}
      data-size={size}
    >
      <figcaption className="srOnly" id={captionId}>
        {label}.{hasData && summary ? ` Latest values: ${summary}.` : ""}
      </figcaption>
      {slots?.reading &&
        !named &&
        visible.length === 1 &&
        createPortal(readingOf(series.indexOf(visible[0])), slots.reading)}
      {slots?.menu && createPortal(menu, slots.menu)}
      {legendSlot && createPortal(names, legendSlot)}
      {hasData && ((named && !legendSlot) || !slots) && (
        <div className="chartHead">
          {!legendSlot && names}
          {!slots && menu}
        </div>
      )}
      {asTable && hasData ? (
        <ChartTable
          columns={visible.map((entry) => ({
            column: series.indexOf(entry),
            id: entry.id,
            label: entry.label,
          }))}
          format={format}
          frame={frame}
          label={label}
          stepSecs={stepSecs}
          timeZone={timeZone}
        />
      ) : hasData ? (
        <div
          aria-label={`${label}. Use the left and right arrow keys to read values.`}
          className="chartPlot"
          data-zoomable={onRangeSelect ? true : undefined}
          onBlur={() => {
            if (pinnedUnix === null) leave();
          }}
          onClick={click}
          onKeyDown={inspect}
          onPointerDown={(event) => {
            pressRef.current = {
              touch: event.pointerType === "touch",
              x: event.clientX,
              y: event.clientY,
            };
          }}
          onPointerEnter={() => {
            liveRef.current.inside = true;
            setReading(true);
          }}
          onPointerLeave={() => {
            liveRef.current.inside = false;
            if (pinnedUnix === null) setReading(false);
            highlight(null);
          }}
          onPointerMove={slide}
          role="group"
          tabIndex={0}
        >
          <div className="chartCanvas" ref={hostRef} />
          {cursor && index !== null && reading && (
            <ChartTooltip
              heading={formatSampleTime(frame.times[index], stepSecs, timeZone)}
              highlightId={highlightId}
              left={cursor.left}
              pinned={pinnedUnix !== null}
              rows={visible.map((entry) => {
                const column = series.indexOf(entry);
                const value = frame.columns[column][index];
                return {
                  id: entry.id,
                  label: entry.label,
                  swatch: looks[column].swatch,
                  text: format(value),
                  value,
                };
              })}
              side={cursor.side}
            />
          )}
          <span className="srOnly" role="status">
            {spoken}
          </span>
        </div>
      ) : (
        <div className="chartEmpty" role={busy ? "status" : undefined}>
          {busy ? <span className="srOnly">Loading {label}</span> : empty}
        </div>
      )}
    </figure>
  );
}

function idOf(entry: ChartSeries): string {
  return entry.id;
}

function distance(
  from: { x: number; y: number },
  to: { clientX: number; clientY: number },
): number {
  return Math.hypot(to.clientX - from.x, to.clientY - from.y);
}

/** A dash is easy to see and easy to miss when read aloud. */
function spokenValue(text: string): string {
  return text === NO_VALUE ? "no data" : text;
}
