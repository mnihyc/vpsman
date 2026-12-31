import { expect, test } from "@playwright/test";
import { chartCsv } from "../src/components/charts/chartCsv";
import {
  assignColorSlots,
  readableOn,
  seriesLook,
} from "../src/components/charts/colors";
import {
  buildChartFrame,
  isolatedIndexes,
  latestValue,
  nextSampledIndex,
} from "../src/components/charts/frame";
import {
  customRangeError,
  parseZonedInput,
  rangeName,
  sameRange,
  zonedInputValue,
} from "../src/components/charts/range";
import { sparklineShape } from "../src/components/charts/sparklineShape";
import {
  formatSampleTime,
  formatTimeTicks,
} from "../src/components/charts/timeLabels";
import {
  chartValueScale,
  formatChartTick,
  formatChartValue,
} from "../src/components/charts/units";

const at = (iso: string) => Date.parse(iso) / 1000;

test.describe("chart values", () => {
  test("a missing value is a dash, never a zero", () => {
    for (const value of [null, undefined, Number.NaN, Infinity]) {
      expect(formatChartValue(value, "percent")).toBe("–");
    }
    expect(formatChartValue(0, "percent")).toBe("0%");
  });

  test("a small loss never reads as none", () => {
    expect(formatChartValue(0.0004, "percent")).toBe("<0.1%");
    expect(formatChartValue(0.004, "percent")).toBe("0.4%");
    expect(formatChartValue(0.001, "ms")).toBe("<0.01 ms");
    expect(formatChartValue(12.345, "ms")).toBe("12.3 ms");
    expect(formatChartValue(123.6, "mbps")).toBe("124 Mbps");
  });

  test("stored bits per second are shown as bytes per second", () => {
    expect(formatChartValue(8_000_000, "byte_rate")).toBe("1.0 MB/s");
    expect(formatChartTick(8_000_000, "byte_rate")).toBe("1 MB/s");
    expect(formatChartTick(8 * 1024 * 1024, "byte_rate", "binary")).toBe(
      "1 MiB/s",
    );
  });

  test("axis steps are round in the unit people read", () => {
    const labels = (max: number, mode?: "binary") =>
      chartValueScale({
        max,
        min: 0,
        mode,
        unit: "byte_rate",
        yScale: "zero",
      }).ticks.map((tick) => formatChartTick(tick, "byte_rate", mode));
    expect(labels(30_000_000)).toEqual([
      "0",
      "1 MB/s",
      "2 MB/s",
      "3 MB/s",
      "4 MB/s",
    ]);
    expect(labels(8 * 3 * 1024 * 1024, "binary")).toEqual([
      "0",
      "1 MiB/s",
      "2 MiB/s",
      "3 MiB/s",
    ]);
  });

  test("a capacity keeps its whole scale, everything else starts at zero", () => {
    expect(
      chartValueScale({
        max: 0.07,
        min: 0.02,
        unit: "percent",
        yScale: "full",
      }),
    ).toEqual({ max: 1, min: 0, ticks: [0, 0.25, 0.5, 0.75, 1] });
    const load = chartValueScale({
      max: 0.04,
      min: 0.01,
      unit: "load",
      yScale: "zero",
    });
    expect([load.min, load.max]).toEqual([0, 1]);
  });

  test("fitting covers only the data", () => {
    const scale = chartValueScale({
      max: 0.58,
      min: 0.52,
      unit: "percent",
      yScale: "fit",
    });
    expect(scale.min).toBeGreaterThanOrEqual(0.5);
    expect(scale.max).toBeLessThanOrEqual(0.6);
  });

  test("a reference line keeps room for its name", () => {
    const scale = chartValueScale({
      marks: [100],
      max: 94,
      min: 40,
      unit: "mbps",
      yScale: "zero",
    });
    expect(scale.ticks[scale.ticks.length - 1]).toBe(100);
    expect(scale.max).toBeGreaterThan(110);
  });
});

test.describe("chart time", () => {
  test("hours show the date once a day begins", () => {
    expect(
      formatTimeTicks(
        [at("2026-03-04T18:00:00Z"), at("2026-03-05T00:00:00Z")],
        21_600,
        "UTC",
      )[1],
    ).toMatch(/Mar 5|5 Mar/);
  });

  test("labels follow the time zone of the person", () => {
    const unix = at("2026-03-04T23:00:00Z");
    expect(formatTimeTicks([unix], 3_600, "Europe/Berlin")[0]).toMatch(
      /Mar 5|5 Mar/,
    );
    expect(formatTimeTicks([unix], 3_600, "UTC")[0]).toMatch(/11:00|23:00/);
  });

  test("a bucket names both ends, because its value is an average", () => {
    const now = Date.parse("2026-06-01T00:00:00Z");
    const label = formatSampleTime(at("2026-03-04T09:50:00Z"), 600, "UTC", now);
    expect(label).toMatch(/9:50/);
    expect(label).toMatch(/to 10:00|to 0?10:00/);
    expect(
      formatSampleTime(at("2026-03-04T00:00:00Z"), 7 * 86_400, "UTC", now),
    ).toMatch(/4.* to .*10/);
    expect(
      formatSampleTime(at("2025-03-04T00:00:00Z"), 86_400, "UTC", now),
    ).toContain("2025");
  });
});

test.describe("chart samples", () => {
  const range = { endUnix: 10_000, startUnix: 0, stepSecs: 60 };

  test("a line breaks where samples are missing", () => {
    const frame = buildChartFrame([60, 120, 600], [[1, 2, 3]], range);
    expect(frame.times).toEqual([60, 120, 180, 600]);
    expect(frame.columns).toEqual([[1, 2, null, 3]]);
    expect(frame.sampled).toEqual([true, true, false, true]);
    expect(isolatedIndexes(frame.columns[0])).toEqual([3]);
  });

  test("the axis covers the chosen range, not only the data", () => {
    const frame = buildChartFrame([9_000], [[1]], range);
    expect(frame.domain).toEqual([0, 10_000]);
    // The newest sample stays visible when a server clock runs ahead.
    expect(buildChartFrame([10_030], [[1]], range).domain).toEqual([0, 10_030]);
  });

  test("samples are sorted, and the later of two for one moment wins", () => {
    const frame = buildChartFrame(
      [120, 60, 120],
      [
        [2, 1, 5],
        [2, 1, null],
      ],
      range,
    );
    expect(frame.times).toEqual([60, 120]);
    expect(frame.columns).toEqual([
      [1, 5],
      [1, 2],
    ]);
  });

  test("latest value skips gaps and stays empty without samples", () => {
    expect(latestValue([1, 2, null])).toBe(2);
    expect(latestValue([null, null])).toBeNull();
  });

  test("stepping by key skips rows that only break a line", () => {
    const frame = buildChartFrame([60, 120, 600, 660], [[1, 2, 3, 4]], range);
    expect(nextSampledIndex(frame, 1, 1)).toBe(3);
    expect(nextSampledIndex(frame, 3, -1, 10)).toBe(0);
    expect(nextSampledIndex(frame, 4, 1)).toBe(4);
  });

  test("the CSV has exact values, ISO times and no made-up rows", () => {
    const frame = buildChartFrame(
      [60, 600],
      [
        [0.123456, null],
        [1, 2],
      ],
      range,
    );
    expect(
      chartCsv(frame, [
        { column: 0, name: 'CPU, "busy"' },
        { column: 1, name: "Load" },
      ]).split("\n"),
    ).toEqual([
      'timestamp,"CPU, ""busy""",Load',
      "1970-01-01T00:01:00.000Z,0.123456,1",
      "1970-01-01T00:10:00.000Z,,2",
    ]);
  });
});

test.describe("time ranges", () => {
  test("a typed time is read in the zone of the person", () => {
    expect(parseZonedInput("2026-07-01T10:00", "Europe/Berlin")).toBe(
      at("2026-07-01T08:00:00Z"),
    );
    expect(parseZonedInput("2026-01-01T10:00", "Europe/Berlin")).toBe(
      at("2026-01-01T09:00:00Z"),
    );
    // One hour after the clocks went forward.
    expect(parseZonedInput("2026-03-29T03:30", "Europe/Berlin")).toBe(
      at("2026-03-29T01:30:00Z"),
    );
    for (const zone of ["Europe/Berlin", "Asia/Kolkata", null]) {
      const unix = at("2026-10-24T22:15:00Z");
      expect(parseZonedInput(zonedInputValue(unix, zone), zone)).toBe(unix);
    }
    expect(parseZonedInput("2026-07-0", null)).toBeNull();
  });

  test("a range that cannot be used says why", () => {
    const base = { maxDays: 365, nowUnix: 1_000_000 };
    expect(customRangeError({ ...base, endUnix: 5, startUnix: null })).toBe(
      "Choose a start date and time.",
    );
    expect(customRangeError({ ...base, endUnix: 5, startUnix: 5 })).toBe(
      "The start must be before the end.",
    );
    expect(
      customRangeError({ ...base, endUnix: 1_000_301, startUnix: 5 }),
    ).toBe("The end cannot be in the future.");
    expect(
      customRangeError({
        ...base,
        endUnix: 400 * 86_400,
        nowUnix: 1e9,
        startUnix: 0,
      }),
    ).toBe("Choose at most 365 days.");
    expect(
      customRangeError({ ...base, endUnix: 1_000_300, startUnix: 5 }),
    ).toBeNull();
  });

  test("ranges have spoken names and compare by value", () => {
    expect(rangeName({ window: "7d" })).toBe("Last 7 days");
    expect(
      rangeName(
        {
          endUnix: at("2020-01-02T00:00:00Z"),
          startUnix: at("2020-01-01T00:00:00Z"),
          window: "custom",
        },
        "UTC",
      ),
    ).toMatch(/2020.* to .*2020/);
    expect(sameRange({ window: "1d" }, { window: "1d" })).toBe(true);
    expect(
      sameRange(
        { endUnix: 2, startUnix: 1, window: "custom" },
        { endUnix: 3, startUnix: 1, window: "custom" },
      ),
    ).toBe(false);
  });
});

test.describe("series colors", () => {
  test("a server keeps its color while others come and go", () => {
    const first = assignColorSlots(new Map(), ["a", "b", "c"]);
    const second = assignColorSlots(first, ["c", "d", "a"]);
    expect(second.get("a")).toBe(first.get("a"));
    expect(second.get("c")).toBe(first.get("c"));
    expect(second.get("d")).toBe(1);
  });

  test("the largest configurable chart has sixteen distinct lines", () => {
    const ids = Array.from({ length: 17 }, (_, index) => `s${index}`);
    const slots = assignColorSlots(new Map(), ids);
    const looks = ids.map((id) => seriesLook(slots.get(id)));
    expect(new Set(looks.map((look) => JSON.stringify(look))).size).toBe(17);
    expect(looks.slice(0, 8).some((look) => look.dashed)).toBe(false);
    expect(looks[8]).toEqual({ ...looks[0], dashed: true });
    expect(looks[15]).toEqual({ ...looks[7], dashed: true });
    // One more than can be told apart is context only.
    expect(looks[16]).toEqual(seriesLook(undefined));
  });

  test("a chosen color is only moved when it would not be visible", () => {
    expect(readableOn("#1a73e8", "#ffffff")).toBe("#1a73e8");
    expect(readableOn("#ffff00", "#171916")).toBe("#ffff00");
    expect(readableOn("#ffff00", "#ffffff")).not.toBe("#ffff00");
  });
});

test.describe("sparkline", () => {
  test("gaps stay gaps and a lone sample is a dot", () => {
    const shape = sparklineShape([1, 0.5, null, 0.2, null], {
      height: 10,
      max: 1,
      width: 40,
    });
    expect(shape?.lines).toHaveLength(1);
    expect(shape?.dots).toHaveLength(1);
    expect(shape?.lines[0].split(" ")).toHaveLength(2);
  });

  test("nothing is drawn without a sample", () => {
    expect(sparklineShape([null, null], { height: 10, width: 40 })).toBeNull();
  });
});
