import { nextRenewal } from "../home/renewals";

/**
 * The control plane keeps every value of "Traffic & billing" as one text, such
 * as "29.90 CNY/m". People fill in its parts instead. A value whose main part
 * is empty is not set.
 */

/** Unlimited, never or hidden: what -1 means depends on the value. */
export const OFF = "-1";

/* Amounts: quotas and the port speed ------------------------------------------- */

export type AmountParts = { amount: string; unit: string };

export function readAmount(text: string, usualUnit: string): AmountParts {
  const value = text.trim();
  if (value === OFF) return { amount: "", unit: OFF };
  if (!value) return { amount: "", unit: usualUnit };
  const [, amount, unit] = /^(.*?)\s*([A-Za-z]*)$/.exec(value)!;
  // A size without a unit is a number of bytes.
  return { amount, unit: unit || "B" };
}

export function writeAmount({ amount, unit }: AmountParts): string {
  if (unit === OFF) return OFF;
  return amount.trim() ? `${amount.trim()} ${unit}` : "";
}

/* Price ----------------------------------------------------------------------------- */

export type PriceParts = { amount: string; currency: string; period: string };

export const PERIODS: ReadonlyArray<{ label: string; value: string }> = [
  { label: "per month", value: "m" },
  { label: "per quarter", value: "q" },
  { label: "per half year", value: "hy" },
  { label: "per year", value: "y" },
];

export function readPrice(text: string, usualCurrency: string): PriceParts {
  const value = text.trim();
  if (value === OFF) {
    return { amount: "", currency: usualCurrency, period: OFF };
  }
  const parts = /^(.*?)\s*([^\d\s./]+)\s*\/\s*([a-z]+)$/i.exec(value);
  return parts
    ? { amount: parts[1], currency: parts[2], period: parts[3] }
    : { amount: "", currency: usualCurrency, period: "m" };
}

export function writePrice({ amount, currency, period }: PriceParts): string {
  if (period === OFF) return OFF;
  return amount.trim() ? `${amount.trim()} ${currency}/${period}` : "";
}

/** How often a price is due, or null when there is none. */
export function pricePeriod(text: string): string | null {
  const { amount, period } = readPrice(text, "");
  return amount && period !== OFF ? period : null;
}

/* Days ---------------------------------------------------------------------------------- */

/** An empty month is every month. */
export type RenewalParts = { day: string; month: string };

/** The renewal is a UTC date. It is independent of the traffic reset hour. */
export function renewalDate(
  price: string | null,
  cycle: string,
  now = new Date(),
): string | null {
  const period = price && pricePeriod(price);
  if (!period) return null;
  return (
    nextRenewal(
      { cycle, period_code: period === "h" ? "hy" : period, disabled: false },
      now,
    )
      ?.toISOString()
      .slice(0, 10) ?? null
  );
}

export function readRenewal(text: string): RenewalParts {
  const [first, second] = text.trim().split("-");
  return second === undefined
    ? { day: first, month: "" }
    : { day: second.replace(/^0(?=\d)/, ""), month: first };
}

export function writeRenewal({ day, month }: RenewalParts): string {
  if (!day.trim()) return "";
  return month ? `${month}-${day.trim()}` : day.trim();
}

export type ResetParts = { day: string; hour: string; never: boolean };

export function readReset(text: string): ResetParts {
  const [day = "", time = "00:00"] = text.trim().split(/\s+/);
  return day === OFF
    ? { day: "", hour: "00", never: true }
    : { day, hour: time.slice(0, 2), never: false };
}

export function writeReset({ day, hour, never }: ResetParts): string {
  if (never) return OFF;
  return day.trim() ? `${day.trim()} ${hour}:00` : "";
}

/**
 * When counting starts again, the way the control plane works it out: the 31st
 * is the last day of a shorter month. Null while the day is missing or wrong.
 */
export function nextReset(text: string, now = new Date()): Date | null {
  const { day, hour } = readReset(text);
  const wanted = /^\d{1,2}$/.test(day) ? Number(day) : 0;
  if (wanted < 1 || wanted > 31 || !/^([01]\d|2[0-3])$/.test(hour)) return null;
  const year = now.getUTCFullYear();
  const inMonth = (month: number) => {
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return new Date(
      Date.UTC(year, month, Math.min(wanted, last), Number(hour)),
    );
  };
  const here = inMonth(now.getUTCMonth());
  return now >= here ? inMonth(now.getUTCMonth() + 1) : here;
}
