import { useLayoutEffect, useRef, useState } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { plotData, plotOptions, type PlotLive, type PlotView } from "./plot";

export type PlotCursor = {
  index: number;
  /** Crosshair position inside the chart, in pixels. */
  left: number;
  side: "left" | "right";
};

/** Below this there is nothing to read, and layout is still settling. */
const SMALLEST_SIDE_PX = 40;

/**
 * One plot lives as long as its structure. Everything else is updated in
 * place, so a refresh never takes the crosshair away from the reader.
 */
export function usePlot({
  drawn,
  hidden,
  live,
  onHighlight,
  onSelect,
  syncGroup,
  view,
}: {
  drawn: boolean;
  hidden: ReadonlySet<string>;
  live: { readonly current: PlotLive };
  onHighlight: (id: string | null) => void;
  /** Null when a drag means nothing here. */
  onSelect: ((startUnix: number, endUnix: number) => void) | null;
  syncGroup?: string;
  view: PlotView;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const plotRef = useRef<uPlot | null>(null);
  const [cursor, setCursor] = useState<PlotCursor | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const eventsRef = useRef({ onHighlight, onSelect });
  eventsRef.current = { onHighlight, onSelect };
  /** What the plot shows, so a new plot is not drawn twice. */
  const shownRef = useRef<{
    hidden: ReadonlySet<string>;
    view: PlotView;
  } | null>(null);
  const zoomable = onSelect !== null;

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || !drawn) return undefined;
    let plot: uPlot | null = null;
    const follow = (index: number | null) => {
      if (index === null || !plot) {
        setCursor(null);
        return;
      }
      const at = plot.cursor.left ?? 0;
      const left = Math.round(plot.over.offsetLeft + at);
      const side = at > plot.over.clientWidth / 2 ? "left" : "right";
      setCursor((previous) =>
        previous?.index === index && previous.left === left
          ? previous
          : { index, left, side },
      );
    };
    const fit = () => {
      const size = { height: host.clientHeight, width: host.clientWidth };
      if (size.width < SMALLEST_SIDE_PX || size.height < SMALLEST_SIDE_PX) {
        return;
      }
      if (plot) {
        plot.setSize(size);
        return;
      }
      plot = new uPlot(
        plotOptions({
          events: () => ({
            onCursor: follow,
            onHighlight: (id) => {
              if (live.current.inside) eventsRef.current.onHighlight(id);
            },
            onSelect: zoomable
              ? (from, to) => eventsRef.current.onSelect?.(from, to)
              : null,
          }),
          hidden,
          live: () => live.current,
          size,
          syncGroup,
          view: () => viewRef.current,
        }),
        plotData(viewRef.current),
        host,
      );
      shownRef.current = { hidden, view: viewRef.current };
      plotRef.current = plot;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(host);
    // Text on a canvas does not follow when the web font arrives late.
    let mounted = true;
    void document.fonts.ready.then(() => {
      if (mounted) plot?.redraw(false, true);
    });
    return () => {
      mounted = false;
      observer.disconnect();
      plot?.destroy();
      plotRef.current = null;
      setCursor(null);
    };
    // Series are addressed by position, so only their number matters here.
  }, [drawn, syncGroup, view.kind, view.series.length, zoomable]);

  useLayoutEffect(() => {
    const plot = plotRef.current;
    const shown = shownRef.current;
    if (!plot || (shown?.view === view && shown.hidden === hidden)) return;
    shownRef.current = { hidden, view };
    view.series.forEach((entry, index) => {
      const show = !hidden.has(entry.id);
      if (plot.series[index + 1].show !== show) {
        plot.setSeries(index + 1, { show }, false);
      }
    });
    plot.setData(plotData(view));
    plot.redraw(true, true);
  }, [hidden, view]);

  return { cursor, hostRef, plotRef };
}
