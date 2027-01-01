import { CalendarRange, Check, ChevronDown } from "lucide-react";
import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Button, Field, Popover, TextInput, Tooltip } from "../../ui/controls";
import "../../ui/pages/charts.css";
import { getPreferredTimeZone } from "../../utils";
import {
  customRangeError,
  parseZonedInput,
  RANGE_OPTIONS,
  rangeName,
  zonedInputValue,
  type ChartRange,
  type PresetWindow,
} from "./range";

/**
 * The one time control for charts: every range in view, one click away. Only
 * the dates of a custom span open a form, which is a draft until Apply, so
 * nothing loads while a date is half typed.
 */
export function RangePicker({
  common,
  maxDays = 3_650,
  onChange,
  tight,
  value,
}: {
  /** Only these stay in view, for places with little room. */
  common?: readonly PresetWindow[];
  /** Longest custom span the data source accepts. */
  maxDays?: number;
  onChange: (range: ChartRange) => void;
  /** Leaves the word off the button for a custom span, where room is short. */
  tight?: boolean;
  value: ChartRange;
}) {
  const [open, setOpen] = useState(false);
  const strip = useRef<HTMLDivElement>(null);
  const timeZone = getPreferredTimeZone();
  const inView = common
    ? RANGE_OPTIONS.filter((option) => common.includes(option.value))
    : RANGE_OPTIONS;
  const rest = RANGE_OPTIONS.filter((option) => !inView.includes(option));
  const tucked = !inView.some((option) => option.value === value.window);
  // With no pinned presets, one menu shows the selected range. A long
  // custom span stays readable in the open form and the accessible name.
  const compact = inView.length === 0;
  const triggerText = compact
    ? (RANGE_OPTIONS.find((option) => option.value === value.window)?.label ??
      "Custom")
    : tucked
      ? rangeName(value, timeZone)
      : rest.length > 0
        ? "More"
        : "Custom";
  const iconOnly = tight && !tucked && rest.length === 0;
  const pick = (range: ChartRange) => {
    setOpen(false);
    onChange(range);
  };
  // Where not all of them fit, the row scrolls and starts at the chosen one.
  useLayoutEffect(() => {
    const row = strip.current;
    const chosen = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!row || !chosen || row.scrollWidth <= row.clientWidth) return;
    const box = chosen.getBoundingClientRect();
    const frame = row.getBoundingClientRect();
    row.scrollLeft += box.left - frame.left - (frame.width - box.width) / 2;
  }, [value.window]);
  return (
    <div aria-label="Time range" className="rangePicker" role="group">
      {!compact && (
        <div className="segmented" ref={strip}>
          {inView.map((option) => (
            // "8h" is quick to see and unclear to hear, so it is named in full.
            <Tooltip content={option.name} key={option.value}>
              <button
                aria-label={
                  option.name === option.label
                    ? option.name
                    : `${option.label}, ${option.name}`
                }
                aria-pressed={option.value === value.window}
                onClick={() => onChange({ window: option.value })}
                type="button"
              >
                {option.label}
              </button>
            </Tooltip>
          ))}
        </div>
      )}
      <Popover
        align="end"
        className="rangePopover"
        label={rest.length > 0 ? "More time ranges" : "Custom time range"}
        onOpenChange={setOpen}
        open={open}
        trigger={
          <Button
            aria-label={
              compact
                ? `${triggerText}, ${rangeName(value, timeZone)}`
                : triggerText
            }
            data-icon-only={iconOnly ? "" : undefined}
            icon={tucked || rest.length === 0 ? CalendarRange : undefined}
            iconRight={rest.length > 0 ? ChevronDown : undefined}
            pressed={tucked || undefined}
            tooltip={iconOnly ? "Custom time range" : undefined}
          >
            {iconOnly ? null : triggerText}
          </Button>
        }
      >
        {rest.length > 0 && (
          <>
            <div className="rangeLong">
              {rest.map((option) => (
                <button
                  aria-pressed={value.window === option.value}
                  className="menuItem"
                  key={option.value}
                  onClick={() => pick({ window: option.value })}
                  type="button"
                >
                  <span className="menuItemText">{option.name}</span>
                  {value.window === option.value && <Check aria-hidden />}
                </button>
              ))}
            </div>
            <hr />
          </>
        )}
        <CustomRangeForm
          initial={value}
          maxDays={maxDays}
          onApply={pick}
          timeZone={timeZone}
        />
      </Popover>
    </div>
  );
}

function CustomRangeForm({
  initial,
  maxDays,
  onApply,
  timeZone,
}: {
  initial: ChartRange;
  maxDays: number;
  onApply: (range: ChartRange) => void;
  timeZone: string | null;
}) {
  const [now] = useState(() => Math.floor(Date.now() / 1000));
  const [start, setStart] = useState(() =>
    zonedInputValue(
      initial.window === "custom" ? initial.startUnix : now - 86_400,
      timeZone,
    ),
  );
  const [end, setEnd] = useState(() =>
    zonedInputValue(
      initial.window === "custom" ? initial.endUnix : now,
      timeZone,
    ),
  );
  const [error, setError] = useState<string | null>(null);

  function apply(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    const startUnix = parseZonedInput(start, timeZone);
    const endUnix = parseZonedInput(end, timeZone);
    const problem = customRangeError({ endUnix, maxDays, startUnix });
    setError(problem);
    if (problem || startUnix === null || endUnix === null) return;
    onApply({ endUnix, startUnix, window: "custom" });
  }

  return (
    <form className="rangeForm" noValidate onSubmit={apply}>
      <Field label="From">
        <TextInput
          onChange={(event) => {
            setStart(event.target.value);
            setError(null);
          }}
          type="datetime-local"
          value={start}
        />
      </Field>
      <Field error={error} label="To">
        <TextInput
          onChange={(event) => {
            setEnd(event.target.value);
            setError(null);
          }}
          type="datetime-local"
          value={end}
        />
      </Field>
      <div className="btnRow">
        <Button type="submit" variant="primary">
          Apply range
        </Button>
        <span className="rangeZone">
          {timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone}
        </span>
      </div>
    </form>
  );
}
