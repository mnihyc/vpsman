import { CalendarRange, Check, ChevronDown } from "lucide-react";
import { useState, type FormEvent } from "react";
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

/** Everyday ranges stay in view; the long ones wait behind "More". */
const COMMON: readonly PresetWindow[] = ["15m", "1h", "8h", "1d", "7d", "30d"];

/**
 * The one time control for charts. A custom span is a draft until Apply, so
 * nothing loads while a date is half typed.
 */
export function RangePicker({
  common = COMMON,
  label = "Time range",
  maxDays = 3_650,
  onChange,
  value,
}: {
  /** Ranges to keep in view, for narrow places. */
  common?: readonly PresetWindow[];
  label?: string;
  /** Longest custom span the data source accepts. */
  maxDays?: number;
  onChange: (range: ChartRange) => void;
  value: ChartRange;
}) {
  const [open, setOpen] = useState(false);
  const timeZone = getPreferredTimeZone();
  const inView = RANGE_OPTIONS.filter((option) =>
    common.includes(option.value),
  );
  const rest = RANGE_OPTIONS.filter((option) => !common.includes(option.value));
  const tucked = !inView.some((option) => option.value === value.window);
  // With no pinned presets, one menu shows the selected range. A long
  // custom span stays readable in the open form and the accessible name.
  const compact = inView.length === 0;
  const triggerText = compact
    ? (RANGE_OPTIONS.find((option) => option.value === value.window)?.label ??
      "Custom")
    : tucked
      ? rangeName(value, timeZone)
      : "More";
  const pick = (range: ChartRange) => {
    setOpen(false);
    onChange(range);
  };
  return (
    <div aria-label={label} className="rangePicker" role="group">
      {!compact && (
        <div className="segmented">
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
        label="More time ranges"
        onOpenChange={setOpen}
        open={open}
        trigger={
          <Button
            aria-label={
              compact
                ? `${triggerText}, ${rangeName(value, timeZone)}`
                : undefined
            }
            icon={tucked ? CalendarRange : undefined}
            iconRight={ChevronDown}
            pressed={tucked || undefined}
          >
            {triggerText}
          </Button>
        }
      >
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
