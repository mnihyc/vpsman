import { useByteUnitDisplayMode } from "../../panelDisplay";
import "../../ui/pages/charts.css";
import { resolveSeriesColor } from "./colors";
import { latestValue } from "./frame";
import { useResolvedTheme } from "../../ui/appearance";
import { sparklineShape } from "./sparklineShape";
import { formatChartValue, type ChartUnitSpec } from "./units";

const WIDTH = 96;

/**
 * The shape of recent history beside a number. It has no axis, so always show
 * the current value next to it. Starts at zero; gaps stay gaps.
 */
export function Sparkline({
  color = "--c1",
  height = 24,
  label,
  max,
  unit,
  values,
  wide = false,
}: {
  /** Theme token such as "--c1", or a CSS color chosen by a person. */
  color?: string;
  height?: number;
  /** What it shows, such as "CPU, last 15 minutes". */
  label: string;
  /** Top of the scale. Pass 1 for shares so that calm looks calm. */
  max?: number;
  unit: ChartUnitSpec;
  values: ReadonlyArray<number | null>;
  /** Stretches to the width of its container. */
  wide?: boolean;
}) {
  useResolvedTheme();
  const mode = useByteUnitDisplayMode();
  const shape = sparklineShape(values, { height, max, width: WIDTH });
  if (!shape) {
    // Keeps the row steady until there is something to draw.
    return (
      <span
        aria-hidden
        className="sparkline"
        style={{ height, width: wide ? "100%" : WIDTH }}
      />
    );
  }
  const highest = Math.max(
    ...values.filter((value): value is number => value !== null),
  );
  return (
    <svg
      aria-label={`${label}: now ${formatChartValue(latestValue(values), unit, mode)}, highest ${formatChartValue(highest, unit, mode)}`}
      className="sparkline"
      data-wide={wide || undefined}
      height={height}
      preserveAspectRatio="none"
      role="img"
      stroke={resolveSeriesColor(color)}
      viewBox={`0 0 ${WIDTH} ${height}`}
      width={wide ? undefined : WIDTH}
    >
      {shape.lines.map((points) => (
        <polyline
          key={points}
          points={points}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {shape.dots.map(([x, y]) => (
        // A zero-length line with round caps is a dot that never stretches.
        <line
          key={x}
          strokeWidth={3}
          vectorEffect="non-scaling-stroke"
          x1={x}
          x2={x}
          y1={y}
          y2={y}
        />
      ))}
    </svg>
  );
}
