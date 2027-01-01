import { ListFilter } from "lucide-react";
import { useState } from "react";
import { VpsCombobox } from "../../components/VpsCombobox";
import { useConsole } from "../../console/ConsoleContext";
import {
  Button,
  Field,
  Popover,
  TextInput,
  ToolbarSelect,
} from "../../ui/controls";
import { getPreferredTimeZone } from "../../utils";
import { calendarDay, type ActivityFilters } from "./activityLog";

const DAY_MS = 86_400_000;
const PERIODS = [
  { days: 0, label: "Today" },
  { days: 1, label: "Since yesterday" },
  { days: 6, label: "Last 7 days" },
  { days: 29, label: "Last 30 days" },
];
const OWN = "own";

/** Which server and which days, next to the text, the person and the result. */
export function ActivityFilterFields({
  filters,
  onChange,
}: {
  filters: ActivityFilters;
  onChange: (filters: ActivityFilters) => void;
}) {
  const { agents } = useConsole();
  const set = (change: Partial<ActivityFilters>) =>
    onChange({ ...filters, ...change });
  return (
    <>
      <span className="actServer">
        <VpsCombobox
          agents={agents}
          allowUnknownId
          ariaLabel="Server"
          onChange={(server) => set({ server })}
          placeholder="Any server"
          value={filters.server}
        />
      </span>
      <Period filters={filters} onChange={set} />
      <RareFilters filters={filters} onChange={set} />
    </>
  );
}

type PartProps = {
  filters: ActivityFilters;
  onChange: (change: Partial<ActivityFilters>) => void;
};

/** The usual periods with one choice, any other days in two fields. */
function Period({ filters: { from, to }, onChange }: PartProps) {
  const timeZone = getPreferredTimeZone();
  const since = (days: number) =>
    calendarDay(new Date(Date.now() - days * DAY_MS).toISOString(), timeZone);
  const usual = PERIODS.find(({ days }) => !to && from === since(days));
  const [own, setOwn] = useState(false);
  const value =
    own || ((from || to) && !usual) ? OWN : usual ? String(usual.days) : "";
  return (
    <>
      <ToolbarSelect
        idle=""
        label="Period"
        onChange={(next) => {
          setOwn(next === OWN);
          if (next === OWN) return;
          onChange({ from: next ? since(Number(next)) : "", to: "" });
        }}
        options={[
          { label: "Any", value: "" },
          ...PERIODS.map(({ days, label }) => ({ label, value: String(days) })),
          { label: "Choose days", value: OWN },
        ]}
        value={value}
      />
      {value === OWN && (
        <span className="actDays">
          <TextInput
            aria-label="From"
            max={to || undefined}
            onChange={(event) => onChange({ from: event.target.value })}
            type="date"
            value={from}
          />
          <TextInput
            aria-label="To"
            min={from || undefined}
            onChange={(event) => onChange({ to: event.target.value })}
            type="date"
            value={to}
          />
        </span>
      )}
    </>
  );
}

/** Exact technical values, usually filled in by a link. */
function RareFilters({ filters: { ip, session }, onChange }: PartProps) {
  const chosen = [ip && `IP ${ip}`, session && `Session ${session.slice(0, 8)}`]
    .filter(Boolean)
    .join(", ");
  return (
    <Popover
      label="IP or session"
      trigger={
        <Button icon={ListFilter} pressed={chosen !== ""}>
          {chosen || "IP or session"}
        </Button>
      }
    >
      <div className="stack">
        <Field label="IP address">
          <TextInput
            code
            onChange={(event) => onChange({ ip: event.target.value })}
            value={ip}
          />
        </Field>
        <Field
          hint="Of a sign-in, a terminal or a connection."
          label="Session ID"
        >
          <TextInput
            code
            onChange={(event) => onChange({ session: event.target.value })}
            value={session}
          />
        </Field>
        <div className="formActions">
          <Button
            disabled={!chosen}
            onClick={() => onChange({ ip: "", session: "" })}
            size="sm"
            variant="quiet"
          >
            Clear
          </Button>
        </div>
      </div>
    </Popover>
  );
}
