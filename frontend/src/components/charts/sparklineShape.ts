export type SparklineShape = {
  /** Lone samples, as [x, y]. */
  dots: Array<[number, number]>;
  /** One "x,y x,y" list for every unbroken run of samples. */
  lines: string[];
};

/** Null when there is no sample at all. */
export function sparklineShape(
  values: ReadonlyArray<number | null>,
  { height, max, width }: { height: number; max?: number; width: number },
): SparklineShape | null {
  const present = values.filter(
    (value): value is number => value !== null && Number.isFinite(value),
  );
  if (present.length === 0) return null;
  const top = Math.max(max ?? 0, ...present) || 1;
  const step = width / Math.max(1, values.length - 1);
  // One pixel of air above and below keeps the stroke inside the box.
  const point = (value: number, index: number): [number, number] => [
    round(index * step),
    round(height - 1 - (Math.max(0, value) / top) * (height - 2)),
  ];
  const shape: SparklineShape = { dots: [], lines: [] };
  let run: Array<[number, number]> = [];
  const finish = () => {
    if (run.length === 1) shape.dots.push(run[0]);
    if (run.length > 1)
      shape.lines.push(run.map((at) => at.join(",")).join(" "));
    run = [];
  };
  values.forEach((value, index) => {
    if (value === null || !Number.isFinite(value)) finish();
    else run.push(point(value, index));
  });
  finish();
  return shape;
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}
