import { Button } from "../../ui/controls";

export type LegendEntry = {
  hidden: boolean;
  id: string;
  label: string;
  reading: string;
  /** Background of the stroke beside the name. */
  swatch: string;
};

/** With fewer names, one more click brings a hidden one back just as fast. */
const SHOW_ALL_FROM = 4;

/** Names every series, shows its value at the crosshair, and hides it on click. */
export function ChartLegend({
  entries,
  highlightId,
  label,
  onHighlight,
  onIsolate,
  onShowAll,
  onToggle,
  visibleFloor,
}: {
  entries: readonly LegendEntry[];
  highlightId: string | null;
  label: string;
  onHighlight: (id: string | null) => void;
  onIsolate: (id: string) => void;
  onShowAll: () => void;
  onToggle: (id: string) => void;
  /** How many series must stay visible. */
  visibleFloor: number;
}) {
  const visibleCount = entries.filter((entry) => !entry.hidden).length;
  return (
    <div aria-label={`${label} series`} className="chartLegend" role="group">
      {entries.map((entry) => {
        const locked = !entry.hidden && visibleCount <= visibleFloor;
        return (
          <button
            aria-disabled={locked || undefined}
            aria-label={
              locked
                ? `${entry.label} ${entry.reading}, only visible series`
                : `${entry.hidden ? "Show" : "Hide"} ${entry.label} ${entry.reading}`
            }
            aria-pressed={!entry.hidden}
            className="chartLegendItem"
            data-highlight={entry.id === highlightId || undefined}
            key={entry.id}
            onBlur={() => onHighlight(null)}
            onClick={() => !locked && onToggle(entry.id)}
            onDoubleClick={() => onIsolate(entry.id)}
            onFocus={() => onHighlight(entry.hidden ? null : entry.id)}
            onPointerEnter={() => onHighlight(entry.hidden ? null : entry.id)}
            onPointerLeave={() => onHighlight(null)}
            title={
              locked
                ? undefined
                : `Click to ${entry.hidden ? "show" : "hide"}. Double-click to show only this one.`
            }
            type="button"
          >
            <i style={{ background: entry.swatch }} />
            <span>{entry.label}</span> <b className="num">{entry.reading}</b>
          </button>
        );
      })}
      {entries.length >= SHOW_ALL_FROM && visibleCount < entries.length && (
        <Button onClick={onShowAll} size="sm" variant="link">
          Show all
        </Button>
      )}
    </div>
  );
}
