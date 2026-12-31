export type TooltipRow = {
  id: string;
  label: string;
  /** Background of the stroke beside the name. */
  swatch: string;
  /** Null means this series has no sample here. */
  text: string;
  value: number | null;
};

const VISIBLE_ROWS = 10;

/** Every series at the crosshair, highest first. Never blocks the pointer. */
export function ChartTooltip({
  heading,
  highlightId,
  left,
  pinned,
  rows,
  side,
}: {
  heading: string;
  highlightId: string | null;
  /** Crosshair position inside the chart, in pixels. */
  left: number;
  pinned: boolean;
  rows: readonly TooltipRow[];
  side: "left" | "right";
}) {
  const sorted = [...rows].sort(
    (a, b) =>
      (b.value ?? Number.NEGATIVE_INFINITY) -
      (a.value ?? Number.NEGATIVE_INFINITY),
  );
  const shown = sorted.slice(0, VISIBLE_ROWS);
  return (
    <div
      aria-hidden
      className="chartTooltip"
      data-pinned={pinned || undefined}
      data-side={side}
      style={{ left }}
    >
      <div className="chartTooltipHead">{heading}</div>
      {shown.map((row) => (
        <div
          className="chartTooltipRow"
          data-highlight={row.id === highlightId || undefined}
          key={row.id}
        >
          <i style={{ background: row.swatch }} />
          <span>{row.label}</span>
          <b className="num">{row.text}</b>
        </div>
      ))}
      {sorted.length > shown.length && (
        <div className="chartTooltipMore">
          and {sorted.length - shown.length} more
        </div>
      )}
    </div>
  );
}
