import type { BillingPlanView } from "../../types";

const MONTHS_PER_PERIOD: Record<string, number> = {
  hy: 6,
  m: 1,
  q: 3,
  y: 12,
};

/**
 * The next date a server is paid for, as a UTC day. The billing cycle is a day
 * for monthly plans ("15") and a month and day for longer ones ("03-15"). Null
 * when no usable cycle is set: a day alone does not say which month a yearly
 * plan renews in.
 */
export function nextRenewal(
  billing: Pick<BillingPlanView, "cycle" | "disabled" | "period_code"> | null,
  now = new Date(),
): Date | null {
  const cycle = billing?.cycle?.trim();
  if (!cycle || billing?.disabled) return null;
  const months = MONTHS_PER_PERIOD[billing?.period_code ?? "m"];
  if (!months) return null;
  const match = /^(?:(\d{1,2})-)?(\d{1,2})$/.exec(cycle);
  if (!match) return null;
  if (Boolean(match[1]) !== months > 1) return null;
  const day = Number(match[2]);
  const anchorMonth = match[1] ? Number(match[1]) - 1 : now.getUTCMonth();
  if (day < 1 || day > 31 || anchorMonth < 0 || anchorMonth > 11) return null;
  // Check a calendar anchor against a leap year. A valid February 29
  // repeats on the last day in shorter years, while February 30 is invalid.
  if (match[1] && utcDay(2000, anchorMonth, day).getUTCDate() !== day)
    return null;
  const today = utcDay(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  // Start early enough that the first candidate is never after the answer.
  let month = now.getUTCFullYear() * 12 + anchorMonth - 12;
  for (let step = 0; step <= 24 / months + 1; step += 1) {
    const candidate = utcDay(Math.floor(month / 12), month % 12, day);
    if (candidate >= today) return candidate;
    month += months;
  }
  return null;
}

/** A calendar day; the 31st becomes the last day of a shorter month. */
function utcDay(year: number, month: number, day: number): Date {
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, lastDay)));
}

/** Whole days from today until a UTC day. */
export function daysUntil(date: Date, now = new Date()): number {
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  return Math.round((date.getTime() - today) / 86_400_000);
}

export function renewalText(days: number): string {
  if (days === 0) return "today";
  return days === 1 ? "tomorrow" : `in ${days} days`;
}

/**
 * What a group of plans costs together, one amount per currency because
 * nobody wants a made-up exchange rate: "38.50 €, 12 $".
 */
export function planCosts(
  plans: readonly Pick<BillingPlanView, "currency_display" | "price">[],
): string {
  const totals = new Map<string, { decimals: number; sum: number }>();
  for (const { currency_display: currency, price } of plans) {
    const amount = Number(price ?? Number.NaN);
    if (!currency || !Number.isFinite(amount)) continue;
    const total = totals.get(currency) ?? { decimals: 0, sum: 0 };
    totals.set(currency, {
      decimals: Math.max(total.decimals, price?.split(".")[1]?.length ?? 0),
      sum: total.sum + amount,
    });
  }
  return [...totals]
    .sort((left, right) => right[1].sum - left[1].sum)
    .map(
      ([currency, { decimals, sum }]) => `${sum.toFixed(decimals)} ${currency}`,
    )
    .join(", ");
}
