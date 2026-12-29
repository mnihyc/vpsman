import { X, type LucideIcon } from "lucide-react";
import { VpsCombobox } from "../../components/VpsCombobox";
import { useConsole } from "../../console/ConsoleContext";
import { useServers } from "../../console/navigation";
import { Button, Field, Popover, TextInput } from "../../ui/controls";
import { NO_FILTERS, shortDay, type ActivityFilters } from "./activityLog";

/** The filters that are needed now and then. Active ones show as chips. */
export function ActivityFilterMenu({
  filters,
  icon,
  onChange,
}: {
  filters: ActivityFilters;
  icon: LucideIcon;
  onChange: (filters: ActivityFilters) => void;
}) {
  const { agents } = useConsole();
  const set = (change: Partial<ActivityFilters>) =>
    onChange({ ...filters, ...change });
  return (
    <Popover
      label="Filters"
      trigger={<Button icon={icon}>Filters</Button>}
    >
      <div className="stack">
        <div className="field">
          <span className="fieldLabel">Server</span>
          <VpsCombobox
            agents={agents}
            allowUnknownId
            ariaLabel="Server"
            onChange={(server) => set({ server })}
            placeholder="Any server"
            value={filters.server}
          />
        </div>
        <div className="formGrid">
          <Field label="From">
            <TextInput
              max={filters.to || undefined}
              onChange={(event) => set({ from: event.target.value })}
              type="date"
              value={filters.from}
            />
          </Field>
          <Field label="To">
            <TextInput
              min={filters.from || undefined}
              onChange={(event) => set({ to: event.target.value })}
              type="date"
              value={filters.to}
            />
          </Field>
        </div>
        <Field label="IP address">
          <TextInput
            code
            onChange={(event) => set({ ip: event.target.value })}
            value={filters.ip}
          />
        </Field>
        <Field
          hint="Of a sign-in, a terminal or a connection."
          label="Session ID"
        >
          <TextInput
            code
            onChange={(event) => set({ session: event.target.value })}
            value={filters.session}
          />
        </Field>
        <div className="formActions">
          <Button
            disabled={chipsOf(filters, (id) => id).length === 0}
            onClick={() =>
              onChange({
                ...NO_FILTERS,
                person: filters.person,
                result: filters.result,
              })
            }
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

export function FilterChips({
  filters,
  onChange,
}: {
  filters: ActivityFilters;
  onChange: (filters: ActivityFilters) => void;
}) {
  const { name } = useServers();
  return chipsOf(filters, name).map((chip) => (
    <Button
      aria-label={`Remove the filter ${chip.label}`}
      iconRight={X}
      key={chip.label}
      onClick={() => onChange({ ...filters, ...chip.clear })}
      pressed
      size="sm"
    >
      {chip.label}
    </Button>
  ));
}

function chipsOf(
  filters: ActivityFilters,
  serverName: (clientId: string) => string,
): Array<{ clear: Partial<ActivityFilters>; label: string }> {
  const chips: Array<{ clear: Partial<ActivityFilters>; label: string }> = [];
  if (filters.server) {
    chips.push({ clear: { server: "" }, label: serverName(filters.server) });
  }
  if (filters.from || filters.to) {
    chips.push({
      clear: { from: "", to: "" },
      label:
        filters.from && filters.to
          ? filters.from === filters.to
            ? shortDay(filters.from)
            : `${shortDay(filters.from)} to ${shortDay(filters.to)}`
          : filters.from
            ? `Since ${shortDay(filters.from)}`
            : `Until ${shortDay(filters.to)}`,
    });
  }
  if (filters.ip) chips.push({ clear: { ip: "" }, label: `IP ${filters.ip}` });
  if (filters.session) {
    chips.push({
      clear: { session: "" },
      label: `Session ${filters.session.slice(0, 8)}`,
    });
  }
  return chips;
}
