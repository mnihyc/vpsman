import { expect, test } from "@playwright/test";
import {
  daysUntil,
  nextRenewal,
  planCosts,
  renewalText,
} from "../src/panels/home/renewals";

function renewal(
  period_code: string,
  cycle: string | null,
  now: string,
  disabled = false,
): string | null {
  const date = nextRenewal({ cycle, disabled, period_code }, new Date(now));
  return date?.toISOString().slice(0, 10) ?? null;
}

test("a monthly plan renews on its day, today included", () => {
  expect(renewal("m", "15", "2026-06-01T12:00:00Z")).toBe("2026-06-15");
  expect(renewal("m", "15", "2026-06-15T23:59:00Z")).toBe("2026-06-15");
  expect(renewal("m", "15", "2026-06-16T00:00:00Z")).toBe("2026-07-15");
  expect(renewal("m", "5", "2026-12-20T00:00:00Z")).toBe("2027-01-05");
});

test("a day that a month does not have becomes its last day", () => {
  expect(renewal("m", "31", "2026-04-10T00:00:00Z")).toBe("2026-04-30");
  expect(renewal("m", "31", "2026-02-10T00:00:00Z")).toBe("2026-02-28");
  expect(renewal("m", "31", "2028-02-10T00:00:00Z")).toBe("2028-02-29");
  expect(renewal("y", "02-29", "2026-02-10T00:00:00Z")).toBe("2026-02-28");
  // Coming from a short month does not shorten the following one.
  expect(renewal("m", "31", "2026-03-01T00:00:00Z")).toBe("2026-03-31");
});

test("longer plans repeat from their month and day", () => {
  expect(renewal("q", "01-15", "2026-06-01T00:00:00Z")).toBe("2026-07-15");
  expect(renewal("q", "11-15", "2026-06-01T00:00:00Z")).toBe("2026-08-15");
  expect(renewal("hy", "03-01", "2026-06-01T00:00:00Z")).toBe("2026-09-01");
  expect(renewal("y", "03-15", "2026-06-01T00:00:00Z")).toBe("2027-03-15");
  expect(renewal("y", "12-31", "2026-06-01T00:00:00Z")).toBe("2026-12-31");
});

test("nothing is claimed when the renewal day is not known", () => {
  expect(renewal("m", null, "2026-06-01T00:00:00Z")).toBeNull();
  expect(renewal("m", "soon", "2026-06-01T00:00:00Z")).toBeNull();
  expect(renewal("m", "15", "2026-06-01T00:00:00Z", true)).toBeNull();
  // A day alone does not say in which month a yearly plan is paid.
  expect(renewal("y", "15", "2026-06-01T00:00:00Z")).toBeNull();
  expect(renewal("weekly", "15", "2026-06-01T00:00:00Z")).toBeNull();
  expect(renewal("m", "04-15", "2026-03-01T00:00:00Z")).toBeNull();
  expect(renewal("q", "02-30", "2026-03-01T00:00:00Z")).toBeNull();
  expect(renewal("hy", "04-31", "2026-03-01T00:00:00Z")).toBeNull();
  expect(nextRenewal(null)).toBeNull();
});

test("the days left are counted in whole days", () => {
  const today = new Date("2026-06-01T22:00:00Z");
  const days = (value: string) => daysUntil(new Date(value), today);
  expect(renewalText(days("2026-06-01T00:00:00Z"))).toBe("today");
  expect(renewalText(days("2026-06-02T00:00:00Z"))).toBe("tomorrow");
  expect(renewalText(days("2026-06-15T00:00:00Z"))).toBe("in 14 days");
});

test("costs are added up for each currency on its own", () => {
  const plan = (price: string | null, currency_display: string | null) => ({
    currency_display,
    price,
  });
  expect(
    planCosts([
      plan("4.51", "€"),
      plan("12", "$"),
      plan("10.00", "€"),
      plan(null, "€"),
    ]),
  ).toBe("14.51 €, 12 $");
  expect(planCosts([plan("500", "¥"), plan("1200", "¥")])).toBe("1700 ¥");
  expect(planCosts([plan(null, null)])).toBe("");
});
