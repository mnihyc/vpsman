import {
  formatByteCount,
  formatByteRateFromBitsPerSecond,
  type ByteUnitDisplayMode,
} from "../../telemetryMetrics";

/** What a chart's numbers mean. Values stay in the unit the API stores. */
export type ChartUnit =
  /** Bits per second, shown as bytes per second. */
  | "byte_rate"
  | "bytes"
  | "count"
  | "load"
  | "mbps"
  | "ms"
  /** A share from 0 to 1, shown as a percentage. */
  | "percent";

export type ChartUnitSpec = ChartUnit | ((value: number) => string);

/**
 * fit: from the lowest to the highest value. zero: from zero up. full: the
 * whole 0 to 100 % of a capacity, so servers stay comparable at a glance.
 */
export type ChartYScale = "fit" | "full" | "zero";

export type ValueScale = { max: number; min: number; ticks: number[] };

export const NO_VALUE = "–";

/** Text for tooltips, legends and tables. */
export function formatChartValue(
  value: number | null | undefined,
  unit: ChartUnitSpec,
  mode: ByteUnitDisplayMode = "decimal",
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return NO_VALUE;
  }
  if (typeof unit === "function") return unit(value);
  switch (unit) {
    case "byte_rate":
      return formatByteRateFromBitsPerSecond(value, mode);
    case "bytes":
      return formatByteCount(value, mode);
    case "count":
      return Math.round(value).toLocaleString();
    case "load":
      return value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2);
    case "mbps":
      return `${significant(value)} Mbps`;
    case "ms":
      return `${significant(value)} ms`;
    case "percent": {
      const percent = value * 100;
      // A small loss must never read as none.
      if (percent > 0 && percent < 0.1) return "<0.1%";
      return `${trimmed(percent, 1)}%`;
    }
  }
}

/** Short text for an axis step, such as "500 KB/s" or "25%". */
export function formatChartTick(
  value: number,
  unit: ChartUnitSpec,
  mode: ByteUnitDisplayMode = "decimal",
): string {
  if (typeof unit === "function") return unit(value);
  if (value === 0) return unit === "percent" ? "0%" : "0";
  switch (unit) {
    case "byte_rate":
      return `${byteTick(value / 8, mode)}/s`;
    case "bytes":
      return byteTick(value, mode);
    case "count":
      return Math.abs(value) >= 10_000
        ? new Intl.NumberFormat(undefined, { notation: "compact" }).format(
            value,
          )
        : value.toLocaleString();
    case "load":
      return trimmed(value, 2);
    case "mbps":
      return `${trimmed(value, 2)} Mbps`;
    case "ms":
      return `${trimmed(value, 2)} ms`;
    case "percent":
      return `${trimmed(value * 100, 2)}%`;
  }
}

/**
 * Picks an axis whose steps are round numbers in the unit people read. The
 * stored bits per second would otherwise give labels such as "625 B/s".
 */
export function chartValueScale({
  intervals = 4,
  marks = [],
  max,
  min,
  mode = "decimal",
  unit,
  yScale,
}: {
  /** About how many steps fit the height of the chart. */
  intervals?: number;
  /** Reference lines. Each stays in view, with room for its name above it. */
  marks?: readonly number[];
  max: number;
  min: number;
  mode?: ByteUnitDisplayMode;
  unit: ChartUnitSpec;
  yScale: ChartYScale;
}): ValueScale {
  const low = yScale === "fit" ? min : Math.min(0, min);
  const peak = Math.max(max, ...marks);
  const above = (top: number) =>
    Math.max(top, ...marks.map((mark) => low + (mark - low) / MARK_REACH));
  if (yScale === "full" && unit === "percent" && low >= 0 && peak <= 1) {
    return {
      max: above(1),
      min: 0,
      ticks: intervals >= 4 ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.5, 1],
    };
  }
  const calm = smallestSpan(unit, mode);
  const high =
    yScale === "fit"
      ? peak > low
        ? peak
        : low + calm
      : Math.max(peak, low + calm);
  const step = nextStep((high - low) / intervals, unit, mode);
  const first = Math.floor(low / step + 1e-9);
  const last = Math.max(first + 1, Math.ceil(high / step - 1e-9));
  const ticks = Array.from({ length: last - first + 1 }, (_, index) =>
    clean((first + index) * step),
  );
  return { max: above(ticks[ticks.length - 1]), min: ticks[0], ticks };
}

/** Highest a reference line may sit, so that 12 px text fits above it. */
const MARK_REACH = 0.88;

/**
 * An idle series must look idle. Without a smallest span, noise around zero
 * would fill the whole height of the chart.
 */
function smallestSpan(unit: ChartUnitSpec, mode: ByteUnitDisplayMode): number {
  const kilo = mode === "binary" ? 1024 : 1000;
  switch (unit) {
    case "byte_rate":
      return kilo * 8;
    case "bytes":
      return kilo;
    case "count":
      return 4;
    case "percent":
      return 0.05;
    default:
      return 1;
  }
}

function nextStep(
  smallest: number,
  unit: ChartUnitSpec,
  mode: ByteUnitDisplayMode,
): number {
  switch (unit) {
    case "byte_rate":
      return byteStep(smallest / 8, mode) * 8;
    case "bytes":
      return byteStep(smallest, mode);
    case "count":
      return smallest <= 1 ? 1 : smallest <= 2 ? 2 : decimalStep(smallest);
    default:
      return decimalStep(smallest);
  }
}

function byteStep(smallest: number, mode: ByteUnitDisplayMode): number {
  if (mode === "decimal") return decimalStep(smallest);
  let base = 1;
  while (smallest > base * 512) base *= 1024;
  let step = base;
  while (step < smallest * (1 - 1e-9)) step *= 2;
  return step;
}

function decimalStep(smallest: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(smallest));
  const factor =
    [1, 2, 2.5, 5].find(
      (candidate) => candidate * magnitude >= smallest * (1 - 1e-9),
    ) ?? 10;
  return clean(factor * magnitude);
}

function byteTick(bytes: number, mode: ByteUnitDisplayMode): string {
  const base = mode === "binary" ? 1024 : 1000;
  const units =
    mode === "binary"
      ? ["B", "KiB", "MiB", "GiB", "TiB"]
      : ["B", "KB", "MB", "GB", "TB"];
  let scaled = bytes;
  let unit = 0;
  while (Math.abs(scaled) >= base && unit < units.length - 1) {
    scaled /= base;
    unit += 1;
  }
  return `${trimmed(scaled, 2)} ${units[unit]}`;
}

function significant(value: number): string {
  const size = Math.abs(value);
  if (size > 0 && size < 0.01) return "<0.01";
  return trimmed(value, size >= 100 ? 0 : size >= 10 ? 1 : 2);
}

function trimmed(value: number, decimals: number): string {
  return String(Number(value.toFixed(decimals)));
}

/** Removes the tail binary fractions leave behind, such as 0.30000000000000004. */
function clean(value: number): number {
  return Number(value.toPrecision(12));
}
