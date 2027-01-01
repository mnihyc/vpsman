import { expect, test } from "@playwright/test";
import { openConsoleAt, changeAnswer } from "./support/configActions";
import { pageProblems } from "./support/pageChecks";

const common = {
  client_id: "agent-sfo-01",
  job_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
  job_available: true,
  kind: "command",
  sequence: 4,
  queued_unix: 1780600400,
  updated_unix: 1780600500,
  failed_attempts: 1,
  http_status: 413,
  cause: "too_large",
  outcome: "refused",
};
const issues = [
  common,
  {
    ...common,
    client_id: "agent-fra-02",
    kind: "terminal",
    sequence: 21,
    http_status: 503,
    failed_attempts: 3,
    cause: "api_response",
    outcome: "recovered",
  },
  {
    ...common,
    job_id: "cccccccc-3333-4999-8888-222222222222",
    sequence: 8,
    cause: "job_missing",
    http_status: 404,
    job_available: false,
  },
  {
    ...common,
    job_id: null,
    job_available: false,
    sequence: null,
    outcome: "retrying",
    cause: "connection",
    http_status: null,
  },
];
const change = {
  current: {
    gateway_events: {
      refused_outputs: 2,
      retry_attempts: 3,
      output_history: { capacity: 50, issues },
    },
  },
  series: [
    {
      label: "Outputs refused",
      metric: "gateway_events.refused_outputs",
      unit: "events",
      points: [0, 2].map((latest_value, index) => ({
        avg_value: latest_value,
        bucket_start: new Date(1780600000000 + 300000 * index).toISOString(),
        latest_value,
        max_value: latest_value,
        sample_count: 1,
      })),
    },
  ],
};

test("gateway delivery separates refusal, recovery, pending output and missing jobs", async ({
  page,
}) => {
  await openConsoleAt(page, "#/settings/health/gateway", {}, () =>
    changeAnswer(page, "/api/v1/system/dashboard", { change }),
  );
  const gateway = page.getByRole("region", { name: "Gateway", exact: true });
  await expect(gateway).toContainText("The API refused 2 events");
  await gateway
    .getByRole("button", { name: "Output delivery · 4 recent issues" })
    .click();
  const sheet = page.getByRole("dialog", { name: "Output delivery" });
  await expect(sheet).toContainText("HTTP 413");
  await expect(sheet).toContainText("Output too large");
  await expect(sheet).toContainText("No such job for this server");
  await expect(sheet.getByRole("link", { name: "Open job" })).toHaveCount(2);
  await expect(
    sheet.getByRole("button", { name: /Copy unavailable job ID/ }),
  ).toHaveCount(1);
  expect(await pageProblems(page)).toEqual([]);
  await expect(sheet.getByRole("button", { name: "All 4" })).toBeVisible();
  await sheet.getByRole("button", { name: "Recovered 1" }).click();
  await expect(sheet).toContainText("Terminal · #21");
  await expect(sheet).toContainText("HTTP 503");
  await expect(sheet).not.toContainText("Output too large");
  await sheet.getByRole("button", { name: "Waiting 1" }).click();
  await expect(sheet).toContainText("No API response");
  await expect(sheet).toContainText("Retrying");
  await sheet.getByRole("button", { name: "Lost 2" }).click();
  await expect(sheet).not.toContainText("Retrying");
  await sheet.getByRole("link", { name: "Open job" }).click();
  await expect(page).toHaveURL(/#\/job\/aaaaaaaa-/);
  await page.goBack();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Lost" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});
test("a fleet-only operator can see counters without job history", async ({
  page,
}) => {
  await openConsoleAt(
    page,
    "#/settings/health/gateway",
    { operatorScopesOverride: ["fleet:read"] },
    () => changeAnswer(page, "/api/v1/system/dashboard", { change }),
  );
  const gateway = page.getByRole("region", { name: "Gateway", exact: true });
  await expect(gateway).toContainText("The API refused 2 events");
  await expect(
    gateway.getByRole("button", { name: /Output delivery/ }),
  ).toHaveCount(0);
});
