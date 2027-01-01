import { EllipsisVertical } from "lucide-react";
import { memo, type ReactNode } from "react";
import { MOST_COMPARED } from "../../monitoring/ranking";
import { IconButton, Menu, type MenuItem } from "../../ui/controls";
import { Meter } from "../../ui/display";

export type CompareRowProps = {
  /** No more lines fit. */
  disabled: boolean;
  highlighted: boolean;
  id: string;
  /** Size of the value for the bar, 0 to 100. Null draws none. */
  meter: number | null;
  meterLabel?: string;
  /** How full it is, as a color. */
  meterTone?: "bad" | "warn";
  /** A second fact, shown where it fits beside the whole name. */
  more?: string | null;
  name: string;
  /** What the number alone does not say. */
  note: string | null;
  onHighlight: (id: string) => void;
  onPick: (id: string, picked: boolean) => void;
  /** Rarely needed actions on this row. */
  options?: (id: string) => MenuItem[];
  picked: boolean;
  /** The value is a word that says why there is no number. */
  silent?: boolean;
  /** Looks like its line while the chart shows it. */
  swatch: string | null;
  /** Plural of what is compared, for the reason why a box is off. */
  things: string;
  /** Draws the name as a link to the page of the object. */
  title: (id: string, name: string) => ReactNode;
  value: string;
};

/** The left end of a row: it ticks the row and names the color of its line. */
export function PickBox({
  disabled,
  id,
  name,
  onPick,
  picked,
  swatch,
  things,
}: Pick<
  CompareRowProps,
  "disabled" | "id" | "name" | "onPick" | "picked" | "swatch" | "things"
>) {
  return (
    <label
      className="monPick"
      title={
        disabled
          ? `The chart compares up to ${MOST_COMPARED} ${things}`
          : undefined
      }
    >
      <input
        aria-label={`Show ${name} in the chart`}
        checked={picked}
        disabled={disabled}
        onChange={(event) => onPick(id, event.target.checked)}
        type="checkbox"
      />
      <i
        aria-hidden
        className="monSwatch"
        style={swatch ? { background: swatch } : undefined}
      />
    </label>
  );
}

/**
 * One line of a comparison: tick it, see its color, read its value. Lists
 * have hundreds of these and a live update changes a few, so it only renders
 * when its own values changed. Callbacks must be stable.
 */
export const CompareRow = memo(function CompareRow({
  disabled,
  highlighted,
  id,
  meter,
  meterLabel,
  meterTone,
  more,
  name,
  note,
  onHighlight,
  onPick,
  options,
  picked,
  silent = false,
  swatch,
  things,
  title,
  value,
}: CompareRowProps) {
  return (
    <li
      className="monRow"
      data-highlighted={highlighted || undefined}
      onPointerEnter={() => onHighlight(id)}
    >
      <PickBox
        disabled={disabled}
        id={id}
        name={name}
        onPick={onPick}
        picked={picked}
        swatch={swatch}
        things={things}
      />
      <span className="monRowName" title={name}>
        <span>
          {title(id, name)}
          {note && <small>{note}</small>}
        </span>
        {more && <small>{more}</small>}
      </span>
      <span className="monRowSide">
        {meter !== null && (
          <Meter
            label={meterLabel ?? "Compared to the highest"}
            tone={meterTone}
            value={meter}
          />
        )}
        {options && (
          <Menu
            items={options(id)}
            label={`Options for ${name}`}
            trigger={
              <IconButton
                icon={EllipsisVertical}
                label={`Options for ${name}`}
                size="sm"
                tooltip="Options"
              />
            }
          />
        )}
      </span>
      <span
        className="monRowValue num"
        data-silent={silent || undefined}
        data-tone={meterTone}
      >
        {value}
      </span>
    </li>
  );
});
