import { expect, test } from "@playwright/test";
import { sourceProblemText } from "../src/sourceProblems";

const DOWN = "The database does not answer.";

test("one failure is told once, however many lists it concerns", () => {
  expect(sourceProblemText([])).toBeNull();
  expect(
    sourceProblemText([
      { reason: DOWN, what: null },
      { reason: DOWN, what: "alerts" },
      { reason: DOWN, what: "traffic" },
    ]),
  ).toBe(DOWN);
  // Whichever is reported first.
  expect(
    sourceProblemText([
      { reason: DOWN, what: "alerts" },
      { reason: DOWN, what: null },
      { reason: DOWN, what: "traffic" },
    ]),
  ).toBe(DOWN);
});

test("what is missing is named, and counted when it is much", () => {
  const all = ["alerts", "past alerts", "traffic", "webhooks", "uptime"];
  const problems = (count: number) =>
    sourceProblemText(
      all.slice(0, count).map((what) => ({ reason: DOWN, what })),
    );
  expect(problems(1)).toBe(`Alerts: ${DOWN}`);
  expect(problems(2)).toBe(`Alerts and past alerts: ${DOWN}`);
  expect(problems(4)).toBe(
    `Alerts, past alerts, traffic and webhooks: ${DOWN}`,
  );
  expect(problems(5)).toBe(`Alerts, past alerts, traffic and 2 more: ${DOWN}`);
});

test("two lists behind one name are one name, two reasons are two sentences", () => {
  expect(
    sourceProblemText([
      { reason: DOWN, what: "alerts" },
      { reason: DOWN, what: "alerts" },
      { reason: "timed out", what: "uptime" },
    ]),
  ).toBe(`Alerts: ${DOWN} Uptime: timed out.`);
});
