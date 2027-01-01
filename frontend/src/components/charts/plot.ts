import uPlot from "uplot";
import { withAlpha } from "./colors";
import { isolatedIndexes, presentIndexes, type ChartFrame } from "./frame";
import { formatTimeTicks, TIME_STEPS } from "./timeLabels";
import type { ValueScale } from "./units";

export type ChartKind = "area" | "bars" | "line" | "points";

export type PlotSeries = {
  color: string;
  /** Column of the frame this line draws. */
  column: number;
  /** The second line of its color. Its dots are rings. */
  dashed: boolean;
  id: string;
  muted: boolean;
};

export type PlotThreshold = {
  color: string;
  label: string;
  value: number;
};

/**
 * Everything the picture is made of. The component replaces it when something
 * changed; the plot keeps one instance and always reads the newest.
 */
export type PlotView = {
  axisText: string;
  axisValue: (value: number) => string;
  font: string;
  frame: ChartFrame;
  grid: string;
  highlightText: string;
  kind: ChartKind;
  /** Draw order. Muted lines come first so named ones lie on top. */
  series: PlotSeries[];
  stepSecs?: number;
  surface: string;
  thresholds: PlotThreshold[];
  timeZone: string | null;
  valueScale: (min: number | null, max: number | null) => ValueScale;
};

/** What the reader is doing right now. Never a reason to draw everything anew. */
export type PlotLive = {
  highlightId: string | null;
  /** The pointer is over the plot, so the plot itself finds the nearest line. */
  inside: boolean;
  /** Moment the crosshair is held at, in unix seconds. */
  pinnedUnix: number | null;
};

export type PlotEvents = {
  onCursor: (index: number | null) => void;
  onHighlight: (id: string | null) => void;
  onSelect: ((startUnix: number, endUnix: number) => void) | null;
};

/** Moving further than this while pressing is a drag, less is a click. */
export const DRAG_PX = 8;

const TICK_GAP = 18;
const VALUE_GAP = 8;
/** Lines up the plots of cards that stand above each other. */
const SMALLEST_VALUE_GUTTER = 52;
const BAR_SHARE = 0.72;
/** Longer than the dashes of a reference line, so the two do not look alike. */
const DASH = [8, 4];
const RING_PX = 1.5;

/** Plot columns in draw order; uPlot wants time first. */
export function plotData(view: PlotView): uPlot.AlignedData {
  const shift = drawnOffset(view);
  return [
    shift ? view.frame.times.map((unix) => unix + shift) : view.frame.times,
    ...view.series.map((series) => view.frame.columns[series.column]),
  ] as uPlot.AlignedData;
}

/**
 * A bar covers its whole bucket, so it is drawn around the middle of it.
 * Otherwise pointing at the right half of a bar would read the next one.
 */
function drawnOffset(view: PlotView): number {
  return view.kind === "bars" ? bucketSecs(view) / 2 : 0;
}

export function plotOptions({
  events,
  hidden,
  live,
  size,
  syncGroup,
  view,
}: {
  events: () => PlotEvents;
  hidden: ReadonlySet<string>;
  live: () => PlotLive;
  size: { height: number; width: number };
  syncGroup?: string;
  view: () => PlotView;
}): uPlot.Options {
  const zoomable = events().onSelect !== null;
  // The scale and its ticks come from one calculation, so they always agree.
  let valueTicks: number[] = [];
  return {
    axes: [timeAxis(view), valueAxis(view, () => valueTicks)],
    cursor: {
      drag: {
        // The plot would swallow clicks: snapping moves the point where the
        // press began, which looks like a drag. The chart decides that itself.
        click: () => undefined,
        dist: DRAG_PX,
        setScale: false,
        x: zoomable,
        y: false,
      },
      focus: { prox: 20 },
      move: (plot, left, top) => heldCursor(plot, view(), live(), left, top),
      points: {
        fill: (_plot, index) => seriesColor(view(), live(), index),
        size: 8,
        stroke: () => view().surface,
        width: 2,
      },
      ...(syncGroup
        ? { sync: { key: syncGroup, scales: ["x", null], setSeries: false } }
        : {}),
      y: false,
    },
    focus: { alpha: 0.22 },
    height: size.height,
    hooks: {
      // The line lies behind the curves, its name stays readable in front.
      draw: [(plot) => drawThresholds(plot, view(), "name")],
      drawAxes: [(plot) => drawThresholds(plot, view(), "line")],
      drawClear: [(plot) => styleLines(plot, view())],
      setCursor: [(plot) => events().onCursor(plot.cursor.idx ?? null)],
      setSelect: [
        (plot) => {
          if (plot.select.width <= 0) return;
          const from = plot.posToVal(plot.select.left, "x");
          const to = plot.posToVal(plot.select.left + plot.select.width, "x");
          plot.setSelect({ height: 0, left: 0, top: 0, width: 0 }, false);
          events().onSelect?.(Math.floor(from), Math.ceil(to));
        },
      ],
      setSeries: [
        (_plot, index, options) => {
          // The type calls this a series; focus changes arrive here too.
          if ((options as { focus?: boolean }).focus !== true) return;
          events().onHighlight(
            index === null ? null : (view().series[index - 1]?.id ?? null),
          );
        },
      ],
    },
    legend: { show: false },
    // The newest time label is centered on the right edge and needs room there.
    padding: [8, (plot) => Math.ceil(timeLabelWidth(plot, view()) / 2), 0, 0],
    scales: {
      x: { range: () => drawnDomain(view()), time: true },
      y: {
        range: (_plot, min, max) => {
          const scale = view().valueScale(min, max);
          valueTicks = scale.ticks;
          return [scale.min, scale.max];
        },
      },
    },
    series: [
      {},
      ...view().series.map((series, index): uPlot.Series => {
        const kind = view().kind;
        return {
          fill:
            kind === "area"
              ? (_plot, at) => withAlpha(seriesColor(view(), live(), at), 0.1)
              : kind === "bars"
                ? (_plot, at) => seriesColor(view(), live(), at)
                : undefined,
          label: series.id,
          paths: kind === "bars" ? groupedBars(view) : undefined,
          points: {
            fill: (_plot, at) =>
              view().series[at - 1]?.dashed
                ? view().surface
                : seriesColor(view(), live(), at),
            filter: (_plot, at) => visibleDots(view(), at),
            show: () => false,
            size: kind === "points" ? 6 : 5,
            width: 0,
          },
          show: !hidden.has(view().series[index].id),
          spanGaps: false,
          stroke: (_plot, at) => seriesColor(view(), live(), at),
          width: kind === "bars" || kind === "points" ? 0 : 1.75,
        };
      }),
    ],
    tzDate: (unix) => zonedDate(unix, view().timeZone),
    width: size.width,
  };
}

function seriesColor(
  view: PlotView,
  live: PlotLive,
  plotIndex: number,
): string {
  const series = view.series[plotIndex - 1];
  if (!series) return view.axisText;
  return series.muted && series.id === live.highlightId
    ? view.highlightText
    : series.color;
}

/** Fixed values for uPlot, though a position gets another line now and then. */
function styleLines(plot: uPlot, view: PlotView) {
  plot.series.forEach((line, plotIndex) => {
    const dashed = view.series[plotIndex - 1]?.dashed;
    line.dash = dashed ? DASH.map((length) => length * uPlot.pxRatio) : undefined;
    if (line.points) line.points.width = dashed ? RING_PX : 0;
  });
}

/** Lone samples get a dot; so does every sample when lines would mislead. */
function visibleDots(view: PlotView, plotIndex: number): number[] | null {
  if (view.kind === "bars") return null;
  const series = view.series[plotIndex - 1];
  if (!series) return null;
  const { columns, domain, times } = view.frame;
  const column = columns[series.column];
  const indexes =
    view.kind === "points" ? presentIndexes(column) : isolatedIndexes(column);
  // Dots are not clipped to the plot, so leave out what lies before it.
  return indexes.filter((index) => times[index] >= domain[0]);
}

/** Snaps the crosshair to a sample, or holds it where it was pinned. */
function heldCursor(
  plot: uPlot,
  view: PlotView,
  live: PlotLive,
  left: number,
  top: number,
): [number, number] {
  if (live.pinnedUnix !== null) {
    return [plot.valToPos(live.pinnedUnix + drawnOffset(view), "x"), top];
  }
  if (left < 0) return [left, top];
  const unix = plot.data[0][plot.posToIdx(left)];
  return unix === undefined ? [left, top] : [plot.valToPos(unix, "x"), top];
}

function timeAxis(view: () => PlotView): uPlot.Axis {
  return {
    font: view().font,
    gap: 6,
    grid: { show: false },
    incrs: [...TIME_STEPS],
    size: 26,
    space: (plot) => timeLabelWidth(plot, view()) + TICK_GAP,
    stroke: () => view().axisText,
    ticks: { show: false },
    values: (_plot, ticks, _axis, _space, step) =>
      formatTimeTicks(ticks, step, view().timeZone),
  };
}

function valueAxis(
  view: () => PlotView,
  valueTicks: () => number[],
): uPlot.Axis {
  return {
    font: view().font,
    gap: VALUE_GAP,
    grid: { stroke: () => view().grid, width: 1 },
    // Measured, so a long label such as "1.25 GB/s" is never cut off.
    size: (plot, labels) =>
      Math.max(
        SMALLEST_VALUE_GUTTER,
        ...(labels ?? []).map(
          (label) =>
            Math.ceil(textWidth(plot, view().font, String(label ?? ""))) +
            VALUE_GAP +
            2,
        ),
      ),
    splits: valueTicks,
    stroke: () => view().axisText,
    ticks: { show: false },
    values: (_plot, ticks) => ticks.map((tick) => view().axisValue(tick)),
  };
}

type NameSpot = { below: boolean; right: boolean };

/**
 * Where to write the name of a line, given in canvas pixels: on the left,
 * because the newest samples on the right matter most, and above the line
 * unless there is no room. A curve can be followed through the letters, a
 * single point cannot, so there the name looks for a place without any.
 */
function nameSpot(
  plot: uPlot,
  view: PlotView,
  y: number,
  textWidth: number,
): NameSpot {
  const ratio = uPlot.pxRatio;
  const { height, left, top, width } = plot.bbox;
  const line = 18 * ratio;
  const usual = { below: y - top < line, right: false };
  if (view.kind !== "points") return usual;
  const points = plot.series.flatMap((series, index) => {
    if (index === 0 || !series.show) return [];
    return [...plot.data[index]].flatMap((value, at) =>
      value === null || value === undefined
        ? []
        : [
            {
              x: plot.valToPos(plot.data[0][at], "x", true),
              y: plot.valToPos(value, "y", true),
            },
          ],
    );
  });
  const around = 6 * ratio;
  const spots: NameSpot[] = [
    usual,
    { below: !usual.below, right: false },
    { below: usual.below, right: true },
    { below: !usual.below, right: true },
  ];
  return (
    spots.find((spot) => {
      const above = spot.below ? y : y - line;
      if (above < top || above + line > top + height) return false;
      const start = spot.right ? left + width - textWidth : left;
      return points.every(
        (point) =>
          point.x < start - around ||
          point.x > start + textWidth + around ||
          point.y < above - around ||
          point.y > above + line + around,
      );
    }) ?? usual
  );
}

function drawThresholds(plot: uPlot, view: PlotView, part: "line" | "name") {
  if (view.thresholds.length === 0) return;
  const { ctx } = plot;
  const ratio = uPlot.pxRatio;
  const { height, left, top, width } = plot.bbox;
  ctx.save();
  ctx.font = view.font.replace(
    /(\d+)px/,
    (_match, px: string) => `${Number(px) * ratio}px`,
  );
  for (const threshold of view.thresholds) {
    const y = Math.round(plot.valToPos(threshold.value, "y", true));
    if (y < top || y > top + height) continue;
    if (part === "line") {
      ctx.lineWidth = 1.5 * ratio;
      ctx.strokeStyle = threshold.color;
      ctx.setLineDash([6 * ratio, 4 * ratio]);
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(left + width, y);
      ctx.stroke();
      continue;
    }
    const { below, right } = nameSpot(
      plot,
      view,
      y,
      ctx.measureText(threshold.label).width,
    );
    const textX = right ? left + width - 4 * ratio : left + 4 * ratio;
    const textY = y + (below ? 5 : -5) * ratio;
    ctx.textAlign = right ? "right" : "left";
    ctx.textBaseline = below ? "top" : "bottom";
    ctx.lineJoin = "round";
    ctx.lineWidth = 4 * ratio;
    ctx.strokeStyle = view.surface;
    ctx.strokeText(threshold.label, textX, textY);
    ctx.fillStyle = threshold.color;
    ctx.fillText(threshold.label, textX, textY);
  }
  ctx.restore();
}

/** Bars of one bucket stand side by side, one per visible series. */
function groupedBars(view: () => PlotView): uPlot.Series.PathBuilder {
  const layout = (plot: uPlot, plotIndex: number) => {
    const shown = plot.series
      .map((series, index) => (index > 0 && series.show ? index : 0))
      .filter(Boolean);
    const step = bucketSecs(view());
    const width = (step * BAR_SHARE) / Math.max(1, shown.length);
    return {
      offset: shown.indexOf(plotIndex) * width - (step * BAR_SHARE) / 2,
      width,
    };
  };
  const build = uPlot.paths.bars?.({
    disp: {
      size: {
        unit: 1,
        values: (plot, plotIndex) => [layout(plot, plotIndex).width],
      },
      x0: {
        unit: 1,
        values: (plot, plotIndex) => {
          const { offset } = layout(plot, plotIndex);
          return Array.from(plot.data[0], (unix) => unix + offset);
        },
      },
    },
    gap: 1,
    radius: [0.18, 0],
  });
  return (plot, plotIndex, from, to) =>
    build?.(plot, plotIndex, from, to) ?? null;
}

function drawnDomain(view: PlotView): [number, number] {
  const [start, end] = view.frame.domain;
  const last = view.frame.times[view.frame.times.length - 1];
  return view.kind === "bars" && last !== undefined
    ? [start, Math.max(end, last + bucketSecs(view))]
    : [start, end];
}

function bucketSecs(view: PlotView): number {
  if (view.stepSecs) return view.stepSecs;
  const { times } = view.frame;
  let smallest = Number.POSITIVE_INFINITY;
  for (let index = 1; index < times.length; index += 1) {
    smallest = Math.min(smallest, times[index] - times[index - 1]);
  }
  return Number.isFinite(smallest) ? smallest : 60;
}

/** Room for the widest label the axis may draw: a time, a day or a month. */
function timeLabelWidth(plot: uPlot, view: PlotView): number {
  const [from, to] = view.frame.domain;
  const steps = [60, 86_400];
  // A month comes with its year, which only long periods have to make room for.
  if (to - from > 60 * 86_400) steps.push(30 * 86_400);
  return Math.max(
    ...steps.flatMap((step) =>
      formatTimeTicks([from + 60], step, view.timeZone).map((label) =>
        textWidth(plot, view.font, label),
      ),
    ),
  );
}

const widths = new Map<string, number>();

function textWidth(plot: uPlot, font: string, text: string): number {
  const key = `${font}|${text}`;
  const known = widths.get(key);
  if (known !== undefined) return known;
  if (widths.size > 2_000) widths.clear();
  plot.ctx.save();
  plot.ctx.font = font;
  const width = plot.ctx.measureText(text).width;
  plot.ctx.restore();
  widths.set(key, width);
  return width;
}

function zonedDate(unix: number, timeZone: string | null): Date {
  const date = new Date(Math.round(unix * 1000));
  return timeZone ? uPlot.tzDate(date, timeZone) : date;
}
