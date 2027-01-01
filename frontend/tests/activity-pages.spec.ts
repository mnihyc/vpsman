import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import type { AuditLogRecord, JsonValue } from "../src/types";
import {
  answerWith,
  problemsAtRest,
  reads,
  received,
} from "./support/accessHelpers";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import {
  openListedPage,
  waitForConsoleShell,
  waitForPageReady,
} from "./support/consoleNavigation";

const ADMIN = "99999999-aaaa-4bbb-8ccc-000000000001";
const NOC = "99999999-aaaa-4bbb-8ccc-000000000002";
const JOB = "7a7a7a7a-aaaa-4bbb-8ccc-000000000001";

/** Entries of today, `minutes` ago, so that they share one day heading. */
function row(
  minutes: number,
  id: string,
  action: string,
  target: string,
  metadata: Record<string, JsonValue>,
  actorId: string | null = null,
): AuditLogRecord {
  return {
    action,
    actor_id: actorId,
    command_hash: null,
    created_at: new Date(NOON - minutes * 60_000).toISOString(),
    id,
    metadata,
    target,
  };
}

const NOON = Date.parse("2026-06-02T12:00:00Z");
const admin = { operator_role: "admin", operator_username: "console-admin" };
const noc = { operator_role: "operator", operator_username: "noc-operator" };

const LOG: AuditLogRecord[] = [
  row(2, "revoked", "client_key.revoked", "client:agent-fra-02", admin, ADMIN),
  row(
    6,
    "requested",
    "job.dispatch_requested",
    "api:/api/v1/jobs",
    {
      ...noc,
      client_ids: ["agent-sfo-01", "agent-fra-02"],
      command_type: "network_speed_test",
      job_id: JOB,
      result: "accepted",
      target_count: 2,
    },
    NOC,
  ),
  row(5, "sfo-done", "job.target_result", "client:agent-sfo-01", {
    client_id: "agent-sfo-01",
    exit_code: 0,
    job_id: JOB,
    message: "completed",
    status: "completed",
  }),
  row(4, "fra-failed", "job.target_result", "client:agent-fra-02", {
    client_id: "agent-fra-02",
    exit_code: 100,
    job_id: JOB,
    message: "Unable to locate package",
    status: "failed",
  }),
  ...[30, 31, 40].map((minutes) =>
    row(
      minutes,
      `wrong-${minutes}`,
      "operator_auth.login_failure",
      "operator-login:root",
      {
        attempted_username: "root",
        reason: "unknown_user",
        remote_ip: "203.0.113.9",
        result: "failure",
      },
    ),
  ),
  row(
    26 * 60,
    "settings",
    "history_retention.policy_updated",
    "history_retention:job_outputs",
    { ...admin, domain: "job_outputs", result: "succeeded" },
    ADMIN,
  ),
];

async function openActivity(
  page: Page,
  address = "#/activity",
  options: Parameters<typeof installConsoleApiMock>[1] = {},
) {
  await page.clock.setFixedTime(new Date(NOON));
  await installConsoleApiMock(page, {
    auditLogsOverride: LOG,
    storedAuthSession: true,
    ...options,
  });
  await page.goto(`/${address}`);
  await waitForConsoleShell(page);
  await waitForPageReady(page);
}

const main = (page: Page) => page.getByRole("main");
const line = (page: Page, name: RegExp | string) =>
  main(page).getByRole("link", { name });

test("copies the exact command hashes and event IDs from the selection", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const hash = "ab".repeat(32);
  await openActivity(page, "#/activity", {
    auditLogsOverride: [{ ...LOG[1], command_hash: hash }, LOG[0]],
  });
  const selected = page
    .locator("[data-row-id]")
    .filter({ hasText: "noc-operator" });
  await selected.getByRole("checkbox").first().check();
  const bar = page.getByRole("toolbar", { name: "Selection" });
  const copied = () => page.evaluate(() => navigator.clipboard.readText());
  await bar.getByRole("button", { name: "Copy command hashes" }).click();
  await expect.poll(copied).toBe(hash);
  await bar.getByRole("button", { name: "Copy event IDs" }).click();
  await expect.poll(copied).toBe("requested");
});

test("the log says who did what, day by day, and what went wrong", async ({
  page,
}) => {
  await openActivity(page);

  await expect(main(page)).toContainText("Today");
  await expect(main(page)).toContainText("Yesterday");
  // A job with its results, and equal failed sign-ins, are one line each.
  await expect(main(page)).toContainText("4 entries");
  await expect(line(page, /^Revoked the key of/)).toBeVisible();
  await expect(line(page, /^Speed test on/)).toBeVisible();
  await expect(main(page)).toContainText("1 of 2 failed");
  await expect(
    line(page, "Failed sign-in as root, 3 times, from 203.0.113.9"),
  ).toBeVisible();
  await expect(main(page)).toContainText("Unknown username");
  await expect(line(page, "Changed the retention of job output")).toBeVisible();
  // Reading never changes anything.
  await expect(
    main(page).getByRole("button", {
      name: /^(delete|revoke|create|dispatch|approve)\b/i,
    }),
  ).toHaveCount(0);
  expect(await problemsAtRest(page)).toEqual([]);
});

test("a job opens with its failures first and leads to the job", async ({
  page,
}) => {
  await openActivity(page);
  await line(page, /^Speed test on/).click();

  await expect(page).toHaveURL(/#\/activity\/event\/requested$/);
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("noc-operator, Operator");
  const steps = sheet.getByRole("region", { name: "Entries" }).locator("summary");
  await expect(steps).toHaveCount(3);
  await expect(steps.first()).toContainText("core-fra-02");
  await expect(steps.first()).toContainText(
    "Exit code 100, Unable to locate package",
  );
  await expect(steps.nth(1)).toContainText("Succeeded");
  await expect(steps.last()).toContainText("Requested");
  // The raw form of one entry unfolds in place.
  await steps.first().click();
  await expect(sheet).toContainText("job.target_result");
  await expect(sheet).toContainText("fra-failed");
  expect(await problemsAtRest(page)).toEqual([]);

  await sheet.getByRole("link", { name: "Open job" }).click();
  await expect(page).toHaveURL(new RegExp(`#/job/${JOB}`));
});

test("Back closes an entry and brings the former question back", async ({
  page,
}) => {
  await openActivity(page);
  const search = page.getByRole("searchbox", { name: "Search the activity log" });
  const result = page.getByLabel("Result", { exact: true });
  await search.fill("root");
  await result.selectOption("problem");
  await expect(main(page)).toContainText("1 of 4 entries");

  await line(page, /^Failed sign-in/).click();
  await expect(page.getByRole("dialog")).toContainText("203.0.113.9");
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/#\/activity$/);
  await expect(search).toHaveValue("root");
  await expect(result).toHaveValue("problem");

  // The close button goes back as well, instead of adding another step.
  await line(page, /^Failed sign-in/).click();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/#\/activity$/);
  await expect(search).toHaveValue("root");
});

test("an entry opened from one kind keeps that kind behind it", async ({
  page,
}) => {
  await openActivity(page, "#/activity/sign-ins");
  await expect(main(page)).toContainText("1 of 4 entries");
  await line(page, /^Failed sign-in/).click();
  await expect(page).toHaveURL(/#\/activity\/event\/wrong-30\/sign-ins$/);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/#\/activity\/sign-ins$/);
  await expect(
    main(page).getByRole("link", { name: "Sign-ins" }),
  ).toHaveAttribute("aria-current", "page");
});

test("one request finds the older entries of every kind on a tab", async ({
  page,
}) => {
  await openActivity(page, "#/activity/sign-ins");
  await expect(main(page)).toContainText("1 of 4 entries");
  const asked = (await reads(page, "/api/v1/audit"))
    .map((query) => new URLSearchParams(query))
    .filter((query) => query.has("action") || query.has("q"));
  expect([...new Set(asked.map(String))]).toEqual([
    expect.stringContaining(
      "action=operator_auth%2Coperator_session%2Cprivilege.unlock",
    ),
  ]);
});

test("the keyboard alone opens an entry, unfolds a step and comes back", async ({
  page,
}) => {
  await openActivity(page);
  const job = line(page, /^Speed test on/);
  await job.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  const step = sheet.locator("summary").first();
  await step.focus();
  await page.keyboard.press("Enter");
  await expect(sheet).toContainText("job.target_result");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(job).toBeFocused();
});

test("what people did can be seen without the system", async ({ page }) => {
  await openActivity(page, "#/activity", {
    auditLogsOverride: [
      row(1, "offline", "agent.status_offline", "client:agent-sfo-01", {
        result: "transitioned",
      }),
      ...LOG,
    ],
  });
  await expect(line(page, "edge-sfo-01 (fo01) went offline")).toBeVisible();
  await expect(main(page)).toContainText("5 entries");
  await page.getByLabel("Who", { exact: true }).selectOption("People only");
  await expect(main(page)).toContainText("4 of 5 entries");
  await expect(main(page)).not.toContainText("went offline");
});

test("a person's name opens everything they did", async ({ page }) => {
  await openActivity(page);
  await line(page, /^Revoked the key of/).click();
  await page
    .getByRole("dialog")
    .getByRole("link", { name: "Everything they did" })
    .click();
  await expect(page).toHaveURL(
    new RegExp(`#/activity/${encodeURIComponent(`person:${ADMIN}`)}$`),
  );
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByLabel("Who", { exact: true })).toHaveValue(ADMIN);
  await expect(main(page)).toContainText("2 of 4 entries");
  await expect(line(page, /^Speed test/)).toHaveCount(0);
  // The control plane is asked as well: only the newest entries are loaded.
  expect(await reads(page, "/api/v1/audit")).toContainEqual(
    expect.stringContaining(`actor=${ADMIN}`),
  );

  await page.getByLabel("Who", { exact: true }).selectOption("");
  await expect(main(page)).toContainText("4 entries");
  await expect(page).toHaveURL(/#\/activity$/);
});

test("filters for a period, a server and an address stand in the toolbar", async ({
  page,
}) => {
  await openActivity(page);
  const period = page.getByLabel("Period", { exact: true });
  await period.selectOption({ label: "Choose days" });
  await page.getByLabel("To", { exact: true }).fill("2026-06-01");
  await expect(main(page)).toContainText("1 of 4 entries");
  await period.selectOption({ label: "Any" });
  await expect(page.getByLabel("To", { exact: true })).toHaveCount(0);
  await expect(main(page)).toContainText("4 entries");

  // Exact technical values are rare, so only they wait behind a button.
  await page.getByRole("button", { exact: true, name: "IP or session" }).click();
  await page.getByLabel("IP address").fill("203.0.113");
  await page.keyboard.press("Escape");
  await expect(main(page)).toContainText("1 of 4 entries");
  await page.getByRole("button", { name: "IP 203.0.113" }).click();
  await page.getByRole("button", { exact: true, name: "Clear" }).click();
  await page.keyboard.press("Escape");
  await expect(main(page)).toContainText("4 entries");

  await page.evaluate(() => {
    window.location.hash = "#/activity/server:agent-sfo-01";
  });
  await expect(main(page)).toContainText("1 of 4 entries");
  await expect(line(page, /^Speed test on/)).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Server" })).toHaveValue(
    /edge-sfo-01/,
  );
});

test("the usual periods take one choice", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-06-02T12:00:00Z") });
  await openActivity(page);
  const period = page.getByLabel("Period", { exact: true });
  await period.selectOption({ label: "Today" });
  await expect(main(page)).toContainText(/[1-3] of 4 entries/);
  // Choosing days by hand starts from what was chosen.
  await period.selectOption({ label: "Choose days" });
  await expect(page.getByLabel("From", { exact: true })).toHaveValue(
    "2026-06-02",
  );
  await period.selectOption({ label: "Last 30 days" });
  await expect(main(page)).toContainText("4 entries");
});

test("another kind and a look at the sessions keep the question", async ({
  page,
}) => {
  await openActivity(page);
  const search = page.getByRole("searchbox", { name: "Search the activity log" });
  const result = page.getByLabel("Result", { exact: true });
  await search.fill("root");
  await result.selectOption("problem");
  await main(page).getByRole("link", { name: "Sign-ins" }).click();
  await expect(page).toHaveURL(/#\/activity\/sign-ins$/);
  await expect(search).toHaveValue("root");
  await expect(result).toHaveValue("problem");
  await openListedPage(page, "Terminal sessions");
  await expect(page).toHaveURL(/#\/activity\/sessions$/);
  await openListedPage(page, "Log");
  await expect(search).toHaveValue("root");
  await expect(result).toHaveValue("problem");
});

test("an entry that is not loaded is read by its own address", async ({
  page,
}) => {
  const id = "abababab-abab-4bab-8bab-abababababab";
  await openActivity(page, `#/activity/event/${id}`, {
    auditDetailOverride: row(0, id, "agent.suspended", "client:agent-sfo-01", {
      ...admin,
      result: "transitioned",
    }),
  });
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("Suspended edge-sfo-01");
  expect(await reads(page, `/api/v1/audit/${id}`)).not.toHaveLength(0);

  // There is nothing to go back to: closing stays in the log.
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/#\/activity$/);
  await expect(main(page)).toContainText("4 entries");
});

test("a missing entry says so without hiding the log", async ({ page }) => {
  await openActivity(
    page,
    "#/activity/event/cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd",
  );
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("This entry does not exist");
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(main(page)).toContainText("4 entries");
  await expect(main(page)).not.toContainText("does not exist");
});

test("a log that could not be loaded is not called empty", async ({ page }) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await answerWith(page, "GET", "/api/v1/audit", [
    {
      json: { error: "audit_store_unavailable", message: "Try later" },
      status: 503,
    },
  ]);
  await page.goto("/#/activity");
  await expect(main(page)).toContainText("Not everything could be loaded");
  await expect(main(page)).toContainText("Nothing could be loaded");
  await expect(main(page)).not.toContainText("Nothing has happened yet");
  await expect(main(page).getByRole("button", { name: "Try again" })).toBeEnabled();
  // Nor does a filter claim to have searched it.
  await page
    .getByRole("searchbox", { name: "Search the activity log" })
    .fill("olga");
  await expect(main(page)).not.toContainText("The whole log was searched");
});

test("a full page of entries admits that there are older ones", async ({
  page,
}) => {
  await openActivity(page, "#/activity", {
    auditLogsOverride: Array.from({ length: 1000 }, (_, index) =>
      row(
        index,
        `cap-${String(index).padStart(4, "0")}`,
        "schedule.updated",
        "schedule:1",
        { ...admin, name: `nightly-${index}` },
        ADMIN,
      ),
    ),
  });
  await expect(main(page)).toContainText(/1000 entries, back to /);
  await page.getByRole("button", { name: "Load older entries" }).click();
  await expect
    .poll(() => reads(page, "/api/v1/audit"))
    .toContainEqual(expect.stringMatching(/limit=500&offset=1000/));

  // Nothing among the loaded ones: the whole log can be searched instead.
  await page
    .getByRole("searchbox", { name: "Search the activity log" })
    .fill("no-such-thing");
  await expect(main(page)).toContainText("Older ones may match.");
  await page.getByRole("button", { name: "Search the whole log" }).click();
  await expect
    .poll(() => reads(page, "/api/v1/audit"))
    .toContainEqual(expect.stringContaining("q=no-such-thing"));
});

test("what is shown can be saved as a table", async ({ page }) => {
  await openActivity(page);
  await page.getByLabel("Result", { exact: true }).selectOption("problem");
  await page.getByRole("button", { name: "Export" }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "Shown entries as CSV" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("vpsman-activity-2026-06-02.csv");
  const csv = await readFile(await download.path(), "utf8");
  const lines = csv.split("\r\n");
  expect(lines[0]).toContain("Time,Who,What,Servers,Result");
  // Every entry behind the shown lines: one job with 3, one series with 3.
  expect(lines).toHaveLength(7);
  expect(csv).toContain("fra-failed");
  expect(csv).not.toContain("client_key.revoked");
});

test("background steps stay out of the log until somebody asks", async ({
  page,
}) => {
  const transfer = (minutes: number, id: string, type: string) =>
    row(
      minutes,
      id,
      "job.dispatch_requested",
      "api:/api/v1/jobs",
      {
        ...noc,
        client_ids: ["agent-sfo-01"],
        command_type: type,
        job_id: id,
        target_count: 1,
      },
      NOC,
    );
  await openActivity(page, "#/activity", {
    auditLogsOverride: [
      ...LOG,
      transfer(12, "upload", "file_transfer_start"),
      transfer(11, "part-1", "file_transfer_chunk"),
      transfer(10, "part-2", "file_transfer_chunk"),
    ],
  });
  await expect(line(page, /^Upload file on/)).toHaveCount(1);
  await expect(line(page, /^Upload: part on/)).toHaveCount(0);
  await expect(main(page)).toContainText(/5 entries/);
  const steps = main(page).getByRole("switch", {
    name: "Show background steps",
  });
  await expect(steps).not.toBeChecked();
  expect(await problemsAtRest(page)).toEqual([]);

  // Hidden is not lost: an export has them, and says so.
  await page.getByRole("button", { name: "Export" }).click();
  await expect(page.getByRole("menu")).toContainText(
    "With 2 hidden background steps",
  );
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "Shown entries as CSV" }).click(),
  ]);
  expect(await readFile(await download.path(), "utf8")).toContain("part-2");

  // Nor does a search claim that there is nothing.
  await page
    .getByRole("searchbox", { name: "Search the activity log" })
    .fill("Upload: part");
  await expect(main(page)).toContainText("Only background steps found");
  await main(page)
    .getByRole("button", { name: "Show background steps" })
    .click();
  await expect(line(page, /^Upload: part on/)).toHaveCount(2);
  await expect(steps).toBeChecked();
});

test("the log of one server knows its jobs and what only names it inside", async ({
  page,
}) => {
  const FRA = "agent-fra-02";
  const done = new Date(NOON - 580 * 60_000).toISOString();
  // Jobs from a time whose requests are not among the newest entries.
  const jobs = [
    { command_type: "file_transfer_chunk", id: "old-part" },
    { command_type: "agent_restart", id: "old-restart" },
  ];
  await page.addInitScript(
    (rows) => Object.assign(window, { __vpsmanJobHistorySearchRows: rows }),
    jobs.map(({ command_type, id }) => ({
      actor_id: ADMIN,
      command_type,
      completed_at: done,
      created_at: done,
      id,
      max_timeout_secs: 60,
      payload_hash: "0".repeat(64),
      privileged: true,
      source_schedule_id: null,
      status: "completed",
      target_count: 1,
    })),
  );
  await openActivity(page, `#/server/${FRA}/activity`, {
    auditLogsOverride: [
      ...LOG,
      ...jobs.map(({ id }) =>
        row(580, `${id}-done`, "job.target_result", `client:${FRA}`, {
          client_id: FRA,
          job_id: id,
          status: "completed",
        }),
      ),
      row(
        20,
        "replaced",
        "migration.linked_metadata_only",
        "migration_link:1",
        {
          ...admin,
          source_client_id: "agent-sfo-01",
          target_client_id: FRA,
        },
        ADMIN,
      ),
    ],
    jobTargetsOverride: Object.fromEntries(
      jobs.map(({ id }) => [
        id,
        [
          {
            client_id: FRA,
            completed_at: done,
            display_name: null,
            exit_code: 0,
            job_id: id,
            started_at: done,
            status: "completed" as const,
          },
        ],
      ]),
    ),
  });
  await page.getByRole("button", { name: "Everything" }).click();
  const log = page.getByRole("group", { name: /^Activity of this server/ });
  await expect(log).toContainText(/Recorded that core-fra-02.* replaces edge-/);
  await expect(log).toContainText("Restart agent on core-fra-02");
  await expect(log).not.toContainText("Upload: part");
  await expect(log).not.toContainText("Unknown");
  await expect(log).not.toContainText("Failed sign-in");
  // The job failed here, on one of its two servers.
  await expect(
    log.locator('[data-row-id="requested"]').getByText("Failed", {
      exact: true,
    }),
  ).toBeVisible();
  await log.getByRole("switch", { name: "Show background steps" }).click();
  await expect(log).toContainText("Upload: part on core-fra-02");
  // The control plane searches the addresses of entries, not their contents.
  const asked = await reads(page, "/api/v1/audit");
  const about = asked.map((query) => new URLSearchParams(query).get("target"));
  expect(new Set(about)).toEqual(
    new Set([null, `client:${FRA}`, `terminal:${FRA}:`]),
  );
  await log.locator('[data-row-id="requested"]').getByText(/Speed test on/).first().click();
  await expect(page.getByRole("link",{name:"Open job"})).toHaveAttribute("href",new RegExp(`#/job/${JOB}/${FRA}$`));
});

for (const scopes of [
  ["audit:read", "fleet:read", "terminal:read"],
  ["audit:read", "fleet:read"],
]) {
  const may = scopes.includes("terminal:read");
  test(`terminal sessions are ${may ? "" : "not "}shown to an account that ${may ? "may" : "may not"} read them`, async ({
    page,
  }) => {
    await openActivity(page, "#/activity/sessions", {
      operatorRoleOverride: "viewer",
      operatorScopesOverride: scopes,
    });
    await expect(
      main(page).getByRole("group", { name: /^Terminal session evidence/ }),
    ).toHaveCount(may ? 1 : 0);
    await expect(
      page.getByText("Your account may not read terminal recordings"),
    ).toHaveCount(may ? 0 : 1);
  });
}

test("without the permission the log stays closed", async ({ page }) => {
  await openActivity(page, "#/activity", {
    operatorRoleOverride: "viewer",
    operatorScopesOverride: ["fleet:read"],
  });
  await expect(main(page)).toContainText(
    "Your account may not open the activity log",
  );
  await expect(line(page, /^Revoked the key/)).toHaveCount(0);
});

/* Retention ----------------------------------------------------------------- */

function cleanup(change: Record<string, unknown> = {}) {
  return {
    json: {
      domains: [
        {
          cutoff_unix: 1_780_000_000,
          domain: "job_outputs",
          enabled: true,
          matched_rows: 1240,
          metadata_only: false,
          object_delete_attempted: false,
          object_delete_errors: [],
          object_keys: ["outputs/1", "outputs/2"],
          pruned_rows: 0,
          retention_days: 30,
          status: "dry_run",
          ...change,
        },
      ],
      dry_run: !change.status || change.status==="dry_run",
      metadata_only_requested: false,
      preview_hash: "a".repeat(64),
    },
  };
}

const PRUNE = "/api/v1/history/retention-prune";

test("retention lists every kind of history with its period", async ({
  page,
}) => {
  await openActivity(page, "#/settings/retention");
  for (const [name, period] of [
    ["Activity log", "1 year"],
    ["Job output", "30 days"],
    ["Traffic totals", "10 years"],
  ]) {
    await expect(line(page, name)).toBeVisible();
    await expect(main(page)).toContainText(period);
  }
  await expect(main(page)).toContainText("Deleted when you clean up");
  await expect(main(page)).toContainText("Deleted automatically");
  expect(await problemsAtRest(page)).toEqual([]);
});

test("a shorter period for measurements is confirmed, because it deletes", async ({
  page,
}) => {
  await openActivity(page, "#/settings/retention/network_observations");
  const sheet = page.getByRole("dialog", { name: "Network measurements" });
  const days = sheet.getByLabel("Keep for");
  await days.fill("0");
  await sheet.getByRole("button", { name: "Save changes" }).click();
  await expect(sheet).toContainText("Enter 1 to 3,650 days.");
  expect(await received(page, "historyRetentionPolicies")).toEqual([]);

  await days.fill("1");
  await sheet.getByRole("button", { name: "Save changes" }).click();
  const question = page.getByRole("dialog", {
    name: "Keep network measurements for 1 day only?",
  });
  await expect(question).toContainText("cannot be restored");
  expect(await received(page, "historyRetentionPolicies")).toEqual([]);
  await question.getByRole("button", { name: "Keep 1 day only" }).click();

  await expect(page.getByText("Network measurements: kept for 1 day")).toBeVisible();
  await expect(page).toHaveURL(/#\/settings\/retention$/);
  expect(await received(page, "historyRetentionPolicies")).toEqual([
    {
      confirmed: true,
      domain: "network_observations",
      retention_days: 1,
    },
  ]);
});

test("a kind that is cleaned up by hand is saved at once and offers the cleanup", async ({
  page,
}) => {
  await openActivity(page, "#/settings/retention/audit_logs");
  const sheet = page.getByRole("dialog", { name: "Activity log" });
  await sheet.getByLabel("Keep for").fill("90");
  // The cleanup would still use the saved period.
  await expect(
    sheet.getByRole("button", { name: "Clean up now" }),
  ).toHaveAttribute("aria-disabled", "true");
  await sheet.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Activity log: kept for 90 days")).toBeVisible();
  await expect(
    page.getByRole("button", { exact: true, name: "Clean up now" }),
  ).toBeVisible();
  expect(await received(page, "historyRetentionPolicies")).toMatchObject([
    { confirmed: true, domain: "audit_logs", retention_days: 90 },
  ]);
});

test("a cleanup shows what goes and deletes exactly that", async ({ page }) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  const prune = await answerWith(page,"POST",PRUNE,[cleanup(),cleanup({status:"pruned",pruned_rows:1240})]);
  await page.goto("/#/settings/retention/job_outputs");
  await waitForPageReady(page);
  const sheet = page.getByRole("dialog", { name: "Job output" });
  await expect(sheet.getByLabel("Keep for")).toHaveValue("30");
  expect(await problemsAtRest(page)).toEqual([]);
  await sheet.getByRole("button", { name: "Clean up now" }).click();

  const question = page.getByRole("dialog", {
    name: "Delete 1,240 entries of job output?",
  });
  await expect(question).toContainText("They are older than 30 days.");
  await expect(question).toContainText("2 stored files are deleted with them.");
  expect(await problemsAtRest(page)).toEqual([]);
  await question.getByRole("button", { name: "Delete 1,240 entries" }).click();
  await expect(question).toBeHidden();

  const bodies = await prune.bodies();
  expect(bodies.at(0)).toEqual({
    confirmed: false,
    domain: "job_outputs",
    dry_run: true,
    metadata_only: false,
    preview_hash: null,
  });
  expect(bodies.filter((body) => body.dry_run === false)).toEqual([
    {
      confirmed: true,
      domain: "job_outputs",
      dry_run: false,
      metadata_only: false,
      preview_hash: "a".repeat(64),
    },
  ]);
});

test("a cleanup whose entries changed is shown again before it runs", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/#/settings/retention/job_outputs");
  await waitForPageReady(page);
  // The first deletion is refused; from then on there are fewer entries.
  await page.evaluate(
    ({ first, path, second }) => {
      const mocked = window.fetch;
      let refused = false;
      const seen: unknown[] = [];
      Object.assign(window, { __deletions: seen });
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (!url.includes(path)) return mocked(input, init);
        const body = JSON.parse(String(init?.body));
        const answer = (json: unknown, status = 200) =>
          new Response(JSON.stringify(json), {
            headers: { "content-type": "application/json" },
            status,
          });
        if (body.dry_run) return answer(refused ? {
          ...second,dry_run:true,domains:second.domains.map(row=>({...row,pruned_rows:0,status:"dry_run"})),
        } : first);
        seen.push(body);
        if (!refused) {
          refused = true;
          return answer(
            { error: "history_retention_prune_preview_hash_mismatch" },
            409,
          );
        }
        return answer(second);
      };
    },
    {
      first: cleanup().json,
      path: PRUNE,
      second: {
        ...cleanup({ matched_rows: 1236, pruned_rows: 1236, status: "pruned" })
          .json,
        preview_hash: "b".repeat(64),
      },
    },
  );
  await page.getByRole("button", { name: "Clean up now" }).click();
  await page.getByRole("button", { name: "Delete 1,240 entries" }).click();
  const again = page.getByRole("dialog", {
    name: "Delete 1,236 entries of job output?",
  });
  await expect(again).toContainText("The entries changed while this was open.");
  await again.getByRole("button", { name: "Delete 1,236 entries" }).click();
  await expect(page.getByText("1,236 entries deleted")).toBeVisible();
  const deletions = await page.evaluate(
    () =>
      (window as unknown as { __deletions: Array<{ preview_hash: string }> })
        .__deletions,
  );
  expect(deletions.map((deletion) => deletion.preview_hash)).toEqual([
    "a".repeat(64),
    "b".repeat(64),
  ]);
});

test("a cleanup that stops at a file says so and stays readable", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.goto("/#/settings/retention/job_outputs");
  await waitForPageReady(page);
  await page.evaluate(
    ({ partial, path, preview }) => {
      const mocked = window.fetch;
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (!url.includes(path)) return mocked(input, init);
        const { dry_run: dryRun } = JSON.parse(String(init?.body));
        return new Response(JSON.stringify(dryRun ? preview : partial), {
          headers: { "content-type": "application/json" },
        });
      };
    },
    {
      partial: cleanup({
        object_delete_attempted: true,
        object_delete_errors: ["outputs/2: timeout"],
        pruned_rows: 812,
        status: "partial_error",
      }).json,
      path: PRUNE,
      preview: cleanup().json,
    },
  );
  await page.getByRole("button", { name: "Clean up now" }).click();
  await page.getByRole("button", { name: "Delete 1,240 entries" }).click();
  await expect(main(page)).toContainText(
    "Job output: cleanup stopped after 812 entries",
  );
  await main(page).getByText("Technical details").click();
  await expect(main(page)).toContainText("outputs/2: timeout");
});

test("nothing to clean up is an answer, not an empty question", async ({
  page,
}) => {
  await openActivity(page, "#/settings/retention/audit_logs");
  await page.getByRole("button", { name: "Clean up now" }).click();
  const answer = page.getByRole("dialog", { name: "Nothing to clean up" });
  await expect(answer).toContainText("No entry is older than 1 year.");
  await expect(answer.getByRole("button", { name: "Delete" })).toBeDisabled();
  await answer.getByRole("button", { name: "Close" }).last().click();
  const prunes = await received<{ dry_run: boolean }>(
    page,
    "historyRetentionPrunes",
  );
  expect(prunes.every((prune) => prune.dry_run)).toBe(true);
});

test("an export asks for the names the control plane knows", async ({
  page,
}) => {
  await openActivity(page, "#/settings/retention");
  await page.getByRole("button", { name: "Export history" }).click();
  const dialog = page.getByRole("dialog", { name: "Export history" });
  await dialog.getByLabel("Traffic totals").check();
  await dialog.getByLabel("Backup records").check();
  expect(await problemsAtRest(page)).toEqual([]);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("button", { name: "Export 2 kinds" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("vpsman-history-2026-06-02.json");
  await expect(dialog).toBeHidden();
  expect(await reads(page, "/api/v1/history/export")).toEqual([
    `?limit=1000&domains=${encodeURIComponent("traffic_counter_samples,backup_artifacts")}`,
  ]);
});

test("an account without the permission can look but not change", async ({
  page,
}) => {
  await openActivity(page, "#/settings/retention/job_outputs", {
    operatorRoleOverride: "operator",
    operatorScopesOverride: ["fleet:read", "jobs:read", "jobs:write"],
  });
  const sheet = page.getByRole("dialog", { name: "Job output" });
  await expect(sheet).toContainText("Your account may not change this.");
  await expect(sheet.getByLabel("Keep for")).toBeDisabled();
  await expect(sheet.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  await expect(
    sheet.getByRole("button", { name: "Clean up now" }),
  ).toHaveAttribute("aria-disabled", "true");
});
