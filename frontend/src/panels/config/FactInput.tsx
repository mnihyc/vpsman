import { useMemo, type ReactNode } from "react";
import { InterfacesInput } from "../../components/InterfacesInput";
import { useConsole } from "../../console/ConsoleContext";
import { useParts } from "../../hooks/useParts";
import { MONTHS } from "../../schedules/cadence";
import { Select, TextInput } from "../../ui/controls";
import { formatMoment } from "../../utils";
import type { VpsRuleKey } from "../../vpsRules";
import {
  nextReset,
  OFF,
  PERIODS,
  pricePeriod,
  readAmount,
  readPrice,
  readRenewal,
  readReset,
  renewalDate,
  writeAmount,
  writePrice,
  writeRenewal,
  writeReset,
} from "./factParts";

/** What belongs to the first control: the label points at it. */
type First = {
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  "aria-label"?: string;
  autoFocus?: boolean;
  id?: string;
};

type Shared = {
  first: First;
  label: string;
  onChange: (text: string) => void;
  /** The value is complete for now: the focus left it. */
  onLeave: () => void;
  /** "Not set" is one of the choices, unless there is a "Clear" beside. */
  optional: boolean;
  /** Another value of the same form. Null when the form does not know it. */
  other: (key: VpsRuleKey) => string | null;
  value: string;
};

/** An example would look like a value beside a unit that is always there. */
const NOT_SET = "Not set";

/** One value of "Traffic & billing" in the parts people think in. */
export function FactInput({
  clientId,
  label,
  name,
  onChange,
  onLeave,
  optional = false,
  other,
  value,
  ...first
}: First &
  Omit<Shared, "first" | "optional"> & {
    /** Whose interfaces are offered. Without it, those of all servers. */
    clientId?: string;
    name: VpsRuleKey;
    optional?: boolean;
  }) {
  const shared = { first, label, onChange, onLeave, optional, other, value };
  switch (name) {
    case "billing.price":
      return <PriceInput {...shared} />;
    case "billing.cycle":
      return <RenewalInput {...shared} />;
    case "network.port_speed":
      return (
        <AmountInput {...shared} units={["Mbps", "Gbps"]} usualUnit="Gbps" />
      );
    case "traffic.quota.rx":
    case "traffic.quota.total":
    case "traffic.quota.tx":
      return (
        <AmountInput
          {...shared}
          off="Unlimited"
          units={["GB", "TB", "GiB", "TiB"]}
          usualUnit="TB"
        />
      );
    case "traffic.reset_day":
      return <ResetInput {...shared} />;
    case "network.interfaces":
    case "network.rate.interfaces":
    case "traffic.selectors":
      return (
        <InterfacesInput
          {...first}
          clientId={clientId}
          kind={INTERFACES[name].kind}
          label={label}
          modes={INTERFACES[name].modes.filter(
            (mode) => optional || mode.value !== "",
          )}
          onChange={onChange}
          used={other("network.interfaces")}
          value={value}
        />
      );
    default:
      return (
        <TextInput
          {...first}
          autoComplete="off"
          onBlur={onLeave}
          onChange={(event) => onChange(event.target.value)}
          placeholder={optional ? NOT_SET : "Name"}
          spellCheck={false}
          value={value}
        />
      );
  }
}

/** Controls that make up one value. */
function Row({
  children,
  onLeave,
}: {
  children: ReactNode;
  onLeave: () => void;
}) {
  return (
    <span
      className="valueParts"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onLeave();
      }}
    >
      {children}
    </span>
  );
}

function options(values: readonly string[]) {
  return values.map((value) => ({ label: value, value }));
}

/* Amounts ---------------------------------------------------------------------------- */

function AmountInput({
  first,
  label,
  off,
  onLeave,
  optional,
  units,
  usualUnit,
  ...text
}: Shared & {
  /** What to call "no limit", for values that know one. */
  off?: string;
  units: readonly string[];
  usualUnit: string;
}) {
  const [{ amount, unit }, change] = useParts(
    text,
    (value) => readAmount(value, usualUnit),
    writeAmount,
  );
  const unlimited = unit === OFF;
  const known = unlimited || units.includes(unit);
  return (
    <Row onLeave={onLeave}>
      {!unlimited && (
        <TextInput
          {...first}
          autoComplete="off"
          inputMode="decimal"
          onChange={(event) => change({ amount: event.target.value })}
          placeholder={optional ? NOT_SET : "Amount"}
          value={amount}
        />
      )}
      <Select
        {...(unlimited ? first : { "aria-label": `${label}, unit` })}
        onChange={(event) => change({ unit: event.target.value })}
        options={[
          ...options(known ? units : [...units, unit]),
          ...(off ? [{ label: off, value: OFF }] : []),
        ]}
        value={unit}
      />
    </Row>
  );
}

/* Price ------------------------------------------------------------------------------------ */

const COMMON_CURRENCIES = ["USD", "EUR", "CNY", "GBP", "JPY", "HKD"];

/** Missing in the ES2020 types; every current browser has it. */
const valuesOf = (
  Intl as unknown as { supportedValuesOf?: (key: "currency") => string[] }
).supportedValuesOf;

/** The currencies of the other servers come first, the usual one on top. */
function useCurrencies() {
  const { vpsRuleValues } = useConsole().dashboard;
  return useMemo(() => {
    const uses = new Map<string, number>();
    for (const row of vpsRuleValues) {
      if (row.key !== "billing.price") continue;
      const { currency } = readPrice(row.value_raw, "");
      if (currency) uses.set(currency, (uses.get(currency) ?? 0) + 1);
    }
    const used = [...uses]
      .sort((left, right) => right[1] - left[1])
      .map(([currency]) => currency);
    const often = [...new Set([...used, ...COMMON_CURRENCIES])];
    const others = (valuesOf?.("currency") ?? []).filter(
      (currency) => !often.includes(currency),
    );
    return { often, others, usual: often[0] };
  }, [vpsRuleValues]);
}

function PriceInput({ first, label, onLeave, optional, ...text }: Shared) {
  const { often, others, usual } = useCurrencies();
  const [{ amount, currency, period }, change] = useParts(
    text,
    (value) => readPrice(value, usual),
    writePrice,
  );
  const hidden = period === OFF;
  const known = often.includes(currency) || others.includes(currency);
  return (
    <Row onLeave={onLeave}>
      {!hidden && (
        <>
          <TextInput
            {...first}
            autoComplete="off"
            inputMode="decimal"
            onChange={(event) => change({ amount: event.target.value })}
            placeholder={optional ? NOT_SET : "Amount"}
            value={amount}
          />
          <Select
            aria-label={`${label}, currency`}
            onChange={(event) => change({ currency: event.target.value })}
            value={currency}
          >
            <optgroup label="Often used">
              {(known ? often : [currency, ...often]).map((code) => (
                <option key={code}>{code}</option>
              ))}
            </optgroup>
            <optgroup label="All others">
              {others.map((code) => (
                <option key={code}>{code}</option>
              ))}
            </optgroup>
          </Select>
        </>
      )}
      <Select
        {...(hidden ? first : { "aria-label": `${label}, period` })}
        onChange={(event) => change({ period: event.target.value })}
        options={[...PERIODS, { label: "Hidden", value: OFF }]}
        value={period}
      />
    </Row>
  );
}

/* Days --------------------------------------------------------------------------------------- */

function DayInput({
  onChange,
  ...rest
}: First & { onChange: (day: string) => void; value: string }) {
  return (
    <TextInput
      {...rest}
      autoComplete="off"
      className="valueDay"
      inputMode="numeric"
      maxLength={2}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

const MONTH_OPTIONS = MONTHS.map((label, index) => ({
  label,
  value: String(index + 1).padStart(2, "0"),
}));

/**
 * A plan paid by the month renews on a day, a longer one on a day of a month.
 * Which of them it is depends on the price.
 */
function RenewalInput({ first, label, onLeave, other, ...text }: Shared) {
  const [{ day, month }, change] = useParts(text, readRenewal, writeRenewal);
  const price = other("billing.price");
  const period = price === null ? null : pricePeriod(price);
  if (price !== null && period === null && !text.value) {
    return (
      <TextInput {...first} disabled placeholder="Set a price first" value="" />
    );
  }
  const date = renewalDate(price, text.value);
  const note = date && (
    <span className="valueNote" aria-live="polite">
      Next renewal {date} UTC
    </span>
  );
  const wrongMonth = MONTH_OPTIONS.filter(({ value }) => value === month);
  const choices =
    period === null
      ? [{ label: "Every month", value: "" }, ...MONTH_OPTIONS]
      : period === "m"
        ? [{ label: "Every month", value: "" }, ...wrongMonth]
        : [{ disabled: true, label: "Month", value: "" }, ...MONTH_OPTIONS];
  const changeDay = (next: string) => change({ day: next });
  if (choices.length === 1) {
    return (
      <Row onLeave={onLeave}>
        <span>Day</span>
        <DayInput {...first} onChange={changeDay} value={day} />
        <span>of every month</span>
        {note}
      </Row>
    );
  }
  return (
    <Row onLeave={onLeave}>
      <Select
        {...first}
        onChange={(event) => change({ month: event.target.value })}
        options={choices}
        value={month}
      />
      <span>day</span>
      <DayInput aria-label={`${label}, day`} onChange={changeDay} value={day} />
      {note}
    </Row>
  );
}

const HOURS = Array.from({ length: 24 }, (_, hour) => {
  const value = String(hour).padStart(2, "0");
  return { label: `${value}:00 UTC`, value };
});

function ResetInput({ first, label, onLeave, ...text }: Shared) {
  const [{ day, hour, never }, change] = useParts(text, readReset, writeReset);
  const next = nextReset(text.value);
  return (
    <Row onLeave={onLeave}>
      <Select
        {...first}
        onChange={(event) => change({ never: event.target.value === "never" })}
        options={[
          { label: "Every month", value: "monthly" },
          { label: "Never", value: "never" },
        ]}
        value={never ? "never" : "monthly"}
      />
      {!never && (
        <>
          <span>day</span>
          <DayInput
            aria-label={`${label}, day`}
            onChange={(value) => change({ day: value })}
            value={day}
          />
          <span>at</span>
          <Select
            aria-label={`${label}, hour`}
            onChange={(event) => change({ hour: event.target.value })}
            options={HOURS}
            value={hour}
          />
        </>
      )}
      {next && (
        <span className="valueNote">
          Next: {formatMoment(next.toISOString())} your time
        </span>
      )}
    </Row>
  );
}

/* Interfaces ------------------------------------------------------------------------------------ */

const INTERFACES = {
  "network.interfaces": {
    kind: "any",
    modes: [
      { label: "Network cards, such as eth0 or wlan0", value: "" },
      { label: "All, tunnels included", value: "*" },
    ],
  },
  "network.rate.interfaces": {
    kind: "host",
    modes: [
      { label: "The same as counted", value: "" },
      { label: "All", value: "*" },
      { label: "None", value: "[]" },
    ],
  },
  "traffic.selectors": {
    kind: "counted",
    modes: [
      { label: "None, traffic is not counted", value: "" },
      { label: "All", value: "*" },
    ],
  },
} as const;
