import { expect, test, type Page } from "@playwright/test";
import { withoutBackgroundSteps } from "../src/panels/jobs/jobQuery";
import type { JobHistoryRecord } from "../src/types";
import { unlockPrivilegeFromTop } from "./support/consoleNavigation";
import { fleetOf, JOB_IDS, jobStories } from "./support/jobFixtures";
import {
  answerWith,
  goTo,
  holdRequests,
  openAt,
  postedBodies,
  recordPosts,
  requestCount,
  sendEvents,
  submittedJobs,
} from "./support/runHelpers";

const FLEET = fleetOf(24);
const stories = () => ({
  agentListOverride: FLEET as never,
  ...jobStories(FLEET.map(({ id }) => id)),
});

const SEARCH = /^\/api\/v1\/jobs\/search$/;
type Search = {
  cursor: string | null;
  limit: number;
  q: string;
  sort: Array<{ desc: boolean; id: string }>;
};

const lastSearch = async (page: Page) =>
  (await postedBodies<Search>(page)).at(-1);
const tab = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Job filters" })
    .getByRole("link", { name });
const list = (page: Page) =>
  page.getByRole("group", { name: "Jobs data grid" });
const row = (page: Page, name: RegExp) => list(page).getByRole("row", { name });

test("a tab, the search box and the switch are one question", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the search does not depend on the width");
  const hidden = withoutBackgroundSteps();
  await openAt(page, "#/settings/preferences", stories());
  await recordPosts(page, SEARCH);
  await goTo(page, "#/jobs");
  await expect(row(page, /Failed/)).toBeVisible();
  expect(await lastSearch(page)).toEqual({
    cursor: null,
    limit: 50,
    q: hidden,
    sort: [{ desc: true, id: "age" }],
  });

  await tab(page, "Failed").click();
  await expect(page).toHaveURL(/#\/jobs\/failed$/);
  await expect(row(page, / Succeeded/)).toHaveCount(0);
  const failed =
    "status in [failed, partial_success, agent_timeout, control_timeout, rejected]";
  await expect(row(page, /Failed/).first()).toBeVisible();
  expect((await lastSearch(page))?.q).toBe(`(${failed}) && (${hidden})`);

  // "or" in what a person types must not reach over the filters.
  const search = page.getByRole("combobox", { name: "Search jobs" });
  await search.fill("target = v-106 || target = v-113");
  await expect
    .poll(async () => (await lastSearch(page))?.q)
    .toBe(
      `(target = v-106 || target = v-113\n) && ((${failed}) && (${hidden}))`,
    );
  // Hidden steps are found by whoever asks for them.
  await search.fill("runtime_config");
  await expect
    .poll(async () => (await lastSearch(page))?.q)
    .toBe(`(runtime_config\n) && (${failed})`);
  await search.fill("");

  await tab(page, "All").click();
  await page.getByRole("switch", { name: "Show background steps" }).click();
  await expect.poll(async () => (await lastSearch(page))?.q).toBe("");
  // Nothing is left out of what a schedule did, so there is no switch.
  await tab(page, "Scheduled").click();
  await expect
    .poll(async () => (await lastSearch(page))?.q)
    .toBe("source = schedule");
  await expect(
    page.getByRole("switch", { name: "Show background steps" }),
  ).toHaveCount(0);
});

test("copy selected job IDs across pages even after the search returns no matches", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => {
          Object.assign(window, { copiedJobs: text });
        },
      },
    });
  });
  await openAt(page, "#/jobs", { jobsOverride: probeJobs() });
  const grid = list(page);
  const selected = grid.getByRole("toolbar", { name: "Selection" });
  const pick = (n: number) =>
    grid
      .locator(`[data-row-id="${probeJob(n).id}"]`)
      .getByRole("checkbox")
      .check();
  await pick(1);
  await grid.getByRole("button", { name: "Next page" }).click();
  await pick(55);
  await expect(selected).toContainText("1 outside this page");
  await grid
    .getByRole("combobox", { name: "Search jobs" })
    .fill("status = failed");
  await expect(selected).toContainText("2 outside this page");
  await expect(grid.getByText("No matching jobs")).toBeVisible();
  await selected.getByRole("button", { name: "Copy job IDs" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as Window & { copiedJobs?: string }).copiedJobs,
      ),
    )
    .toBe([probeJob(1).id, probeJob(55).id].join("\n"));
});

test("live results change rows in place and never read them one by one", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the paged list does not depend on the width");
  await openAt(page, "#/jobs", { jobsOverride: probeJobs() });
  const count = list(page).locator(".gridCount");
  await expect(count).toHaveText("60 jobs");
  await list(page).getByRole("button", { name: "Next page" }).click();
  await expect(row(page, /History probe 55/)).toContainText("Running");
  await expect(row(page, /History probe 1 /)).toHaveCount(0);
  // Back from a job leads to this page again.
  await row(page, /History probe 55/).getByRole("link").first().click();
  await expect(page).toHaveURL(new RegExp(`#/job/${probeJob(55).id}$`));
  await page.goBack();
  await expect(row(page, /History probe 55/)).toContainText("Running");
  await expect(row(page, /History probe 1 /)).toHaveCount(0);
  const reads = async () => ({
    list: await requestCount(page, "GET", /^\/api\/v1\/jobs$/),
    single: await requestCount(page, "GET", /^\/api\/v1\/jobs\/[^/]+$/),
  });
  const before = await reads();

  const done = { ...probeJob(55), status: "completed" as const };
  await setJobs(
    page,
    probeJobs().map((job) => (job.id === done.id ? done : job)),
  );
  await sendEvents(page, [
    { job_id: done.id, status: "completed", type: "job_finished" },
  ]);
  await expect(row(page, /History probe 55/)).toContainText("Succeeded");
  // Still the same page, and the row was not fetched by itself.
  await expect(row(page, /History probe 1 /)).toHaveCount(0);
  expect((await reads()).single).toBe(before.single);
  expect((await reads()).list - before.list).toBeLessThanOrEqual(1);

  // A job nobody knew yet counts at once.
  const added = { ...probeJob(99), status: "rejected" as const };
  await setJobs(page, [added, ...probeJobs()]);
  await sendEvents(page, [
    { job_id: added.id, status: "rejected", type: "job_rejected" },
  ]);
  await expect(count).toHaveText("61 jobs");
  expect((await reads()).single).toBe(before.single);
  await expect(row(page, /History probe 55/)).toBeVisible();
});

test("a burst of events cannot hold back the list that was already read", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "reading does not depend on the width");
  await openAt(page, "#/jobs", { jobsOverride: probeJobs() });
  await expect(row(page, /History probe 2 /)).toContainText("Running");
  // Every answer takes longer than the time between two events.
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const answer = await original(input, init);
      if (url.includes("/api/v1/jobs/search")) {
        await new Promise((resolve) => window.setTimeout(resolve, 400));
      }
      return answer;
    };
  });
  const done = { ...probeJob(2), status: "completed" as const };
  await setJobs(
    page,
    probeJobs().map((job) => (job.id === done.id ? done : job)),
  );
  await page.evaluate((jobId) => {
    const socket = (
      window as unknown as { __vpsmanTestWebSockets: EventTarget[] }
    ).__vpsmanTestWebSockets.at(-1);
    const data = JSON.stringify({
      job_id: jobId,
      status: "completed",
      type: "job_finished",
    });
    const send = () => socket?.dispatchEvent(new MessageEvent("message", { data }));
    send();
    window.setInterval(send, 100);
  }, done.id);
  await expect(row(page, /History probe 2 /)).toContainText("Succeeded");
});

test("distinguish repeated jobs by ID, authorization, targets and creation time without reading commands", async ({
  page,
}) => {
  const first: JobHistoryRecord = {
    ...probeJob(1),
    command_type: "shell_argv",
    privileged: true,
    preview_target_client_ids: ["agent-sfo-01"],
  };
  const second: JobHistoryRecord = {
    ...first,
    id: probeJob(2).id,
    privileged: false,
    preview_target_client_ids: ["gone-vps"],
  };
  const fleet: JobHistoryRecord = {
    ...second,
    id: "33333333-aaaa-4bbb-8aaa-aaaaaaaaaaaa",
    target_count: 1002,
    preview_target_client_ids: ["agent-fra-02", "gone-vps"],
  };
  await openAt(page, "#/jobs", { jobsOverride: [first, second, fleet] });
  const item = (job: JobHistoryRecord) =>
    list(page).locator(`[data-row-id="${job.id}"]`);
  await expect(item(first)).toContainText("edge-sfo-01");
  await expect(item(first)).toContainText("Privileged");
  await expect(item(second)).not.toContainText("Privileged");
  await expect(item(second)).toContainText("gone-vps");
  await expect(item(first).getByTitle(first.id)).toHaveText("10000000…0001");
  await expect(item(second).getByTitle(second.id)).toHaveText("10000000…0002");
  await expect(item(first).locator("time")).toHaveAttribute(
    "datetime",
    first.created_at,
  );
  await expect(item(fleet)).toContainText("1,002 servers");
  await expect(item(fleet)).toContainText("core-fra-02");
  await expect(item(fleet)).toContainText("gone-vps…");
  expect(
    await requestCount(
      page,
      "GET",
      /^\/api\/v1\/jobs\/[^/]+\/(?:targets|request)$/,
    ),
  ).toBe(0);
});

test("commands are read when they are wanted, once, and never become tooltips", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "reading does not depend on the width");
  await openAt(page, "#/jobs", stories());
  await expect(row(page, /Failed/)).toBeVisible();
  const request = /^\/api\/v1\/jobs\/[^/]+\/request$/;
  expect(await requestCount(page, "GET", request)).toBe(0);

  const show = page.getByRole("switch", { name: "Show commands" });
  await show.click();
  await expect(row(page, /docker compose/)).toBeVisible();
  await expect(row(page, /systemctl reload nginx/)).toBeVisible();
  // "List processes" says it all, so its request is not read.
  await expect(row(page, /List processes/)).toBeVisible();
  const reads = await requestCount(page, "GET", request);
  expect(reads).toBe(7);
  await expect(
    page.locator('.gridRow [title*="nginx"], .gridRow [title*="docker"]'),
  ).toHaveCount(0);

  await show.click();
  await show.click();
  await expect(row(page, /docker compose/)).toBeVisible();
  expect(await requestCount(page, "GET", request)).toBe(reads);
});

test("a job that waits for a person says so in the list", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the state is the same on a phone");
  await openAt(page, "#/settings/preferences", stories());
  await recordPosts(page, /jobs\/search$/);
  await goTo(page, "#/jobs");
  await expect(row(page, /Waiting for you/)).toContainText("stage 1 of 3");
  await tab(page, "In stages").click();
  await expect(page).toHaveURL(/#\/jobs\/staged$/);
  await expect(row(page, /Command/)).toHaveCount(1);
  const jobs = await postedBodies<{ q: string }>(page);
  expect(jobs[jobs.length - 1].q).toContain("rollout != none");
  expect(await requestCount(page, "GET", /job-rollouts/)).toBe(0);
  await row(page, /Waiting for you/)
    .getByRole("link")
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`#/job/${JOB_IDS.staged}$`));
  await expect(page.getByRole("region", { name: "Stages" })).toBeVisible();
});

test("nothing is said to be missing before it was read", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "loading does not depend on the width");
  await openAt(page, "#/settings/preferences", stories());
  const release = await holdRequests(page, {
    method: "POST",
    path: /^\/api\/v1\/jobs\/search$/,
  });
  await goTo(page, "#/jobs/staged");
  await expect(
    page.getByRole("status", { name: "Loading jobs" }),
  ).toBeVisible();
  await expect(page.getByText("No job has run in stages yet")).toHaveCount(0);
  await release();
  await expect(row(page, /Waiting for you/)).toBeVisible();
});

test("approval history does not show an empty queue before its first answer", async ({
  page,
}) => {
  await openAt(page, "#/settings/preferences", stories());
  const releaseApprovals = await holdRequests(page, {
    method: "POST",
    path: /^\/api\/v1\/job-approvals\/search$/,
  });
  await goTo(page, "#/jobs/approvals");
  await expect(
    page.getByRole("status", { name: "Loading requests" }),
  ).toBeVisible();
  const none = page.getByText("Nothing has been requested for approval");
  await expect(none).toHaveCount(0);
  await releaseApprovals();
  await expect(page.getByText(/^Restart app service/)).toBeVisible();
  // It is a page of its own, without the filters of the jobs.
  await expect(
    page.getByRole("navigation", { name: "Job filters" }),
  ).toHaveCount(0);
  await goTo(page, "#/jobs/staged");
  await expect(list(page)).toContainText("Waiting for you");
  await expect(list(page)).toContainText("stage 1 of 3");
});

test("what waits for approval is said above the jobs, and only while it waits", async ({
  page,
}) => {
  await openAt(page, "#/jobs", stories());
  const main = page.getByRole("main");
  await expect(main).toContainText("1 request waits for approval.");
  await main.getByRole("link", { name: "Show approvals" }).click();
  await expect(page).toHaveURL(/#\/jobs\/approvals$/);
  await page.getByText("Restart app service during maintenance window").click();
  const sheet = page.getByRole("dialog", { name: "Command" });
  await sheet.getByLabel("Note").fill("window closed");
  await sheet.getByRole("button", { name: "Reject" }).click();
  await expect(sheet).toBeHidden();
  await goTo(page, "#/jobs");
  await expect(list(page)).toContainText("Succeeded");
  await expect(main.getByText(/waits? for approval/)).toHaveCount(0);
});

test("a job can be run again right from the list, on the same servers", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the rules do not depend on the width");
  await openAt(page, "#/jobs", stories());
  await unlockPrivilegeFromTop(page);
  await row(page, /Stopped/).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Run again" }).click();
  const review = page.getByRole("dialog", { name: "Run on 3 servers?" });
  await expect(review).toContainText("rsync");
  await review.getByRole("button", { name: "Run on 3 servers" }).click();
  await expect(page).toHaveURL(/#\/job\//);
  expect((await submittedJobs(page))[0]).toMatchObject({
    operation: {
      argv: ["rsync", "-a", "/srv/data/", "/mnt/archive/data/"],
      type: "shell",
    },
    target_client_ids: ["v-101", "v-102", "v-103"],
  });
});

test("an approval shows what it runs, and rejecting it needs a reason", async ({
  isMobile,
  page,
}) => {
  await openAt(page, "#/jobs/approvals");
  const decisions = () =>
    page.evaluate(
      () =>
        (
          window as unknown as {
            __vpsmanTestRequests: { jobApprovalDecisions: unknown[] };
          }
        ).__vpsmanTestRequests.jobApprovalDecisions,
    );
  await page.getByText("Restart app service during maintenance window").click();
  const sheet = page.getByRole("dialog", { name: "Command" });
  await expect(sheet).toContainText("noc-operator (operator)");
  await expect(sheet).toContainText("Destructive");
  await expect(sheet.getByText('["systemctl","restart","app"]')).toBeVisible();

  // What is missing comes into sight, however long the request is.
  await page.setViewportSize({ height: 520, width: isMobile ? 390 : 1280 });
  await sheet.getByRole("button", { name: "Reject" }).click();
  await expect(sheet.getByRole("alert")).toHaveText("Say why it is rejected");
  await expect(sheet.getByRole("alert")).toBeInViewport();
  await expect(sheet.getByLabel("Note")).toBeFocused();
  expect(await decisions()).toEqual([]);
  await sheet.getByLabel("Note").fill(" maintenance window closed ");
  await sheet.getByRole("button", { name: "Reject" }).click();
  await expect(sheet).toBeHidden();
  expect(await decisions()).toEqual([
    expect.objectContaining({
      body: { confirmed: true, reason: "maintenance window closed" },
      decision: "reject",
    }),
  ]);
  await expect(
    page.locator("[data-row-id]").filter({ hasText: "Rejected" }).first(),
  ).toBeVisible();
});

test("approval filters keep the complete request visible inside a server selection", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the selector lives in the phone menu");
  await openAt(page, "#/jobs/approvals");
  await expect(
    page.getByText("Restart app service during maintenance window"),
  ).toBeVisible();
  await recordPosts(page, /job-approvals\/search$/);
  await page.getByRole("button", { name: /^Showing All servers/ }).click();
  await page.getByRole("combobox", { name: "Servers to show" }).fill("sfo");
  await page.keyboard.press("Escape");
  await page
    .getByLabel("Status", { exact: true })
    .selectOption("state = awaiting_dispatch");
  await expect(page.getByText("No matching requests")).toBeVisible();
  await page
    .getByLabel("Status", { exact: true })
    .selectOption("state in [pending, awaiting_dispatch]");
  await page.getByText("Restart app service during maintenance window").click();
  const sheet = page.getByRole("dialog", { name: "Command" });
  await expect(sheet).toContainText("edge-sfo-01");
  await expect(sheet).toContainText("backup-nyc-03");
  const calls = await postedBodies<{ q: string; client_ids: string[] }>(page);
  expect(calls[calls.length - 1]).toMatchObject({
    q: "state in [pending, awaiting_dispatch]",
    client_ids: ["agent-sfo-01"],
  });
});

test("after a lost decision and status response only a status check is offered", async ({
  isMobile,
  page,
}) => {
  await openAt(page, "#/jobs/approvals");
  await page.getByText("Restart app service during maintenance window").click();
  const sheet = page.getByRole("dialog", { name: "Command" });
  const [approval] = await page.evaluate(async () =>
    (await fetch("/api/v1/job-approvals")).json(),
  );
  const post = { method: "POST", path: /\/approve$/ };
  const read = { method: "POST", path: /job-approvals\/search$/ };
  await answerWith(page, post, { status: 503, body: { error: "unavailable" } });
  await answerWith(page, read, { status: 503, body: { error: "unavailable" } });
  await recordPosts(page, post.path);
  const confirm = sheet.getByRole("button", { name: "Approve and run" });
  await page.setViewportSize({ height: 520, width: isMobile ? 390 : 1280 });
  await confirm.click();
  const check = sheet.getByRole("button", { name: "Check status" });
  await expect(check).toBeInViewport();
  await expect(confirm).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "Reject" })).toHaveCount(0);
  await answerWith(page, read, {
    status: 200,
    body: {
      total: 1,
      rows: [
        {
          ...approval,
          job_recorded: true,
          status: "approved",
          decision_username: "approver",
          decided_at: new Date().toISOString(),
        },
      ],
      fields: [],
    },
  });
  await check.click();
  await expect(
    sheet.getByRole("button", { name: "Open the job" }),
  ).toBeVisible();
  await expect(
    sheet.getByRole("button", { name: "Retry dispatch" }),
  ).toHaveCount(0);
  await expect(confirm).toHaveCount(0);
  await expect(check).toHaveCount(0);
  expect(await postedBodies(page)).toHaveLength(1);
});

test("fleet status readers do not load approval lists or stage details", async ({
  page,
}) => {
  await openAt(page, "#/jobs/approvals", {
    operatorRoleOverride: "viewer",
    operatorScopesOverride: ["fleet:read"],
  });
  await expect(page.getByText("No access to approvals")).toBeVisible();
  await goTo(page, "#/jobs/staged");
  await expect(page.getByText("No access to staged jobs")).toBeVisible();
  await goTo(page, "#/jobs");
  await expect(list(page)).toContainText("Command");
  expect(
    await requestCount(page, "POST", /job-approvals\/(counts|search)$/),
  ).toBe(0);
  expect(await requestCount(page, "GET", /job-rollouts/)).toBe(0);
});

test("a saved approval can retry dispatch after the first attempt failed", async ({
  page,
}) => {
  await openAt(page, "#/jobs/approvals");
  await page.getByText("Restart app service during maintenance window").click();
  const sheet = page.getByRole("dialog", { name: "Command" });
  const approvals = await page.evaluate(async () =>
    (await fetch("/api/v1/job-approvals")).json(),
  );
  const approval = approvals.find(
    (item: { status: string }) => item.status === "pending",
  );
  await answerWith(
    page,
    { method: "POST", path: /\/approve$/ },
    {
      status: 400,
      body: { error: "job_max_timeout_secs_exceeds_limit" },
    },
  );
  await answerWith(
    page,
    { method: "POST", path: /\/job-approvals\/search$/ },
    {
      status: 200,
      body: {
        rows: [
          {
            ...approval,
            job_recorded: false,
            status: "approved",
            decided_at: new Date().toISOString(),
            decision_username: "operator",
          },
        ],
        total: 1,
        fields: [],
      },
    },
  );
  await sheet.getByRole("button", { name: "Approve and run" }).click();
  await expect(sheet).toContainText("Approved, not started");
  await expect(sheet.getByText("Open the job")).toHaveCount(0);
  await sheet.getByRole("button", { name: "Retry dispatch" }).click();
  await expect(page).toHaveURL(new RegExp(approval.job_id + "$"));
});

test("approving starts the job and opens it", async ({ isMobile, page }) => {
  test.skip(isMobile, "the decision does not depend on the width");
  await openAt(page, "#/jobs/approvals");
  await page.getByText("Restart app service during maintenance window").click();
  const sheet = page.getByRole("dialog", { name: "Command" });
  await sheet.getByRole("button", { name: "Approve and run" }).click();
  await expect(page).toHaveURL(/#\/job\/[0-9a-f-]{36}$/);
});

/* A long list ------------------------------------------------------------------ */

function probeJob(number: number): JobHistoryRecord {
  return {
    actor_id: null,
    command_type: `history_probe_${number}`,
    completed_at: null,
    created_at: new Date(
      Date.parse("2026-06-02T10:00:00Z") - number * 1000,
    ).toISOString(),
    id: `10000000-0000-4000-8000-${String(number).padStart(12, "0")}`,
    max_timeout_secs: 60,
    payload_hash: String(number).padStart(64, "0"),
    privileged: false,
    source_schedule_id: null,
    status: "running",
    target_count: 1,
  };
}

const probeJobs = () =>
  Array.from({ length: 60 }, (_, index) => probeJob(index + 1));

/** What the control plane finds and lists from now on. */
async function setJobs(page: Page, jobs: JobHistoryRecord[]) {
  await page.evaluate((rows) => {
    Object.assign(window, { __vpsmanJobHistorySearchRows: rows });
  }, jobs);
  await answerWith(
    page,
    { method: "GET", path: /^\/api\/v1\/jobs$/, times: 99 },
    { body: jobs, status: 200 },
  );
}
