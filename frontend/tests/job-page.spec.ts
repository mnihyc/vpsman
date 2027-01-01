import { expect, test, type Page } from "@playwright/test";
import {
  unlockPrivilegeFromTop,
  waitForConsoleShell,
} from "./support/consoleNavigation";
import { fleetOf, JOB_IDS, jobStories } from "./support/jobFixtures";
import {
  answeredBodies,
  answerWith,
  goTo,
  openAt,
  requestCount,
  sendEvents,
  submittedJobs,
} from "./support/runHelpers";

/** Two dozen servers, each story with its results and output. */
const FLEET = fleetOf(24);
const stories = () => ({
  agentListOverride: FLEET as never,
  ...jobStories(FLEET.map(({ id }) => id)),
});

const results = (page: Page) =>
  page.getByRole("group", { name: "Results by server" });

test("a job keeps its address through Back, Forward and reload", async ({
  page,
}) => {
  await openAt(page, "#/jobs", stories());
  const address = new RegExp(`#/job/${JOB_IDS.read}$`);
  const operation = page.getByRole("link", { name: /^List processes\b/ });
  await expect(operation).toHaveAttribute("href", address);
  await operation.click();
  const heading = page.getByRole("heading", { level: 1 });
  await expect(page).toHaveURL(address);
  await expect(heading).toContainText("List processes");
  await page.goBack();
  await expect(page).toHaveURL(/#\/jobs$/);
  await page.goForward();
  await expect(heading).toContainText("List processes");
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForConsoleShell(page);
  await expect(page).toHaveURL(address);
  await expect(heading).toContainText("List processes");

  // Bookmarks from before still lead here.
  await page.evaluate((id) => {
    window.location.hash = `#/jobs/history/${id}`;
  }, JOB_IDS.failed);
  await expect(page).toHaveURL(new RegExp(`#/job/${JOB_IDS.failed}$`));
  await expect(heading).toContainText("docker compose");
});

test("failures come first, and equal results share one line", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the two panes are a desktop layout");
  await openAt(page, `#/job/${JOB_IDS.mixed}`, stories());
  const list = results(page);
  await expect(list.getByRole("heading")).toHaveText([
    "Failed1",
    "No answer1",
    "Timed out1",
    "Succeeded21",
  ]);
  // The reason is there without a click, in the words of the server.
  await expect(list.getByRole("region", { name: "Failed" })).toContainText(
    /Exit code 127\s*sh: 2: free: not found/,
  );
  await expect(page.getByRole("region", { name: /^Output of/ })).toContainText(
    "free: not found",
  );

  // Equal output stands together once every server is done.
  const succeeded = list.getByRole("region", { name: "Succeeded" });
  await expect(
    succeeded.getByRole("button", { name: /^\d servers.*vda1/ }),
  ).toHaveCount(5);
  await succeeded
    .getByRole("button", { name: /-edge-/ })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`#/job/${JOB_IDS.mixed}/v-\\d+$`));
  await expect(page.getByRole("region", { name: /^Output of/ })).toContainText(
    "/dev/vda1",
  );

  await page.getByLabel("Compare", { exact: true }).selectOption("text");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __vpsmanTestRequests: {
                jobOutputComparisons: Array<{ mode: string }>;
              };
            }
          ).__vpsmanTestRequests.jobOutputComparisons.at(-1)?.mode,
      ),
    )
    .toBe("text");
});

test("running it again on the failed servers is reviewed and sent to them only", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the rules do not depend on the width");
  const mock = stories();
  await openAt(page, `#/job/${JOB_IDS.mixed}`, {
    ...mock,
    jobsOverride: mock.jobsOverride.map((job) =>
      job.id === JOB_IDS.mixed ? { ...job, has_rollout: false } : job,
    ),
  });
  await unlockPrivilegeFromTop(page);
  await page.getByRole("button", { name: "Run again on 3 failed" }).click();
  const review = page.getByRole("dialog", { name: "Run on 3 servers?" });
  await expect(review).toContainText("df -h / | tail -1");
  expect(await requestCount(page, "GET", /job-rollouts/)).toBe(0);
  // Two of them gave no answer, so nobody knows whether it ran there.
  await expect(review).toContainText(/It may already have run on/);
  await review.getByRole("button", { name: "Run on 3 servers" }).click();
  await expect(page).not.toHaveURL(new RegExp(JOB_IDS.mixed));
  const [job] = await submittedJobs(page);
  expect(job).toMatchObject({
    command: "shell_script",
    confirmed: true,
    operation: {
      script: "df -h / | tail -1\nfree -m | sed -n 2p\n",
      type: "shell_script",
    },
    selector_expression: "id:v-106 || id:v-113 || id:v-118",
    target_client_ids: ["v-106", "v-113", "v-118"],
  });
  expect(job.max_timeout_secs).toBe(3600);
});

test("a staged job runs again without the server that is suspended by now", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the rules do not depend on the width");
  const mock = stories();
  const [gone, left] = ["v-110", "v-101"]; // The first one is suspended.
  const [stages] = mock.jobRolloutsOverride;
  const results = mock.jobTargetsOverride[JOB_IDS.mixed].filter(
    ({ client_id }) => client_id === gone || client_id === left,
  );
  await openAt(page, `#/job/${JOB_IDS.mixed}`, {
    ...mock,
    jobRolloutsOverride: [
      {
        ...stages,
        batch_count: 2,
        canary_client_ids: [gone],
        completed_at: "2026-06-02T10:00:00Z",
        job_id: JOB_IDS.mixed,
        status: "completed",
      },
    ],
    jobTargetsOverride: { ...mock.jobTargetsOverride, [JOB_IDS.mixed]: results },
    jobsOverride: mock.jobsOverride.map((job) =>
      job.id === JOB_IDS.mixed
        ? { ...job, has_rollout: true, status: "completed", target_count: 2 }
        : job,
    ),
  });
  await unlockPrivilegeFromTop(page);
  await page.getByRole("button", { name: /^Run again/ }).first().click();
  const review = page.getByRole("dialog", { name: /^Run on .+\?$/ });
  await expect(review).toContainText("suspended");
  await review.getByRole("button", { name: /^Run on / }).click();
  await expect(page).not.toHaveURL(new RegExp(JOB_IDS.mixed));
  expect((await submittedJobs(page))[0]).toMatchObject({
    rollout: null,
    target_client_ids: [left],
  });
});

test("failed servers can be tried again while others still work", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the rules do not depend on the width");
  await openAt(page, `#/job/${JOB_IDS.running}`, stories());
  await unlockPrivilegeFromTop(page);
  await page.getByRole("button", { name: "Run again on 1 failed" }).click();
  await page
    .getByRole("dialog", { name: "Run on 1 server?" })
    .getByRole("button", { name: "Run on 1 server" })
    .click();
  await expect(page).not.toHaveURL(new RegExp(JOB_IDS.running));
  const [job] = await submittedJobs(page);
  expect(job.target_client_ids).toEqual(["v-104"]);
  // The rest is still at it, so running it everywhere again is not offered.
  await page.goBack();
  await expect(
    page.getByRole("button", { name: "Change and run" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Run again on all/ }),
  ).toHaveCount(0);
});

test("everything to do with a finished job and each exit code is in sight", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the two panes are a desktop layout");
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAt(page, `#/job/${JOB_IDS.mixed}`, stories());
  for (const name of [
    "Change and run",
    "Run again on all 24",
    "Run again on 3 failed",
    "Download all",
  ]) {
    await expect(page.getByRole("button", { name })).toBeInViewport({
      ratio: 1,
    });
  }
  await expect(
    results(page).getByRole("region", { name: "Failed" }).getByRole("button"),
  ).toContainText(/exit 127, \d/);
  await expect(page.getByRole("region", { name: /^Result on/ })).toContainText(
    /Exit code 127.*took .+started/,
  );
});

test("the results as a table keep the search, the page and the choice", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the table is a desktop layout");
  await openAt(page, `#/job/${JOB_IDS.mixed}`, stories());
  await page.getByLabel("Find a server or output").fill("127");
  await expect(results(page).getByRole("region")).toHaveCount(1);
  await page.getByRole("button", { exact: true, name: "Table" }).click();
  const table = page.getByRole("group", { name: "Job results data grid" });
  await expect(table.locator("[data-row-id]")).toHaveCount(1);
  await expect(table).toContainText("Exit code 127");

  // The result opens over the table, and closing it leads back to the row.
  await table.locator("[data-row-id]").click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("free: not found");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(table.locator("[data-row-id]")).toHaveCount(1);

  // The next job opens the same way.
  await goTo(page, `#/job/${JOB_IDS.running}`);
  await expect(
    page.getByRole("button", { exact: true, name: "Table" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { exact: true, name: "By result" }).click();
  await expect(results(page)).toBeVisible();
});

test("files from several servers are compared where files are collected", async ({
  page,
}) => {
  const mock = stories();
  await openAt(page, `#/job/${JOB_IDS.mixed}`, {
    ...mock,
    jobsOverride: mock.jobsOverride.map((job) =>
      job.id === JOB_IDS.mixed
        ? { ...job, command_type: "file_download" }
        : job,
    ),
  });
  await expect(
    page.getByRole("link", { name: "Compare files" }),
  ).toHaveAttribute("href", `#/run/files/${JOB_IDS.mixed}`);
});

test("why it failed is on top, and what was written can be kept", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "downloads do not depend on the width");
  await openAt(page, `#/job/${JOB_IDS.failed}`, stories());
  const output = page.getByRole("region", { name: /^Output of/ });
  await expect(output).toContainText("is already in use");
  await expect(output.getByRole("tab", { selected: true })).toHaveText(
    "Errors",
  );
  const [errors] = await Promise.all([
    page.waitForEvent("download"),
    output.getByRole("button", { name: "Download" }).click(),
  ]);
  expect(errors.suggestedFilename()).toMatch(
    /^job-output-a1000000-.+-stderr\.bin$/,
  );
  await output.getByRole("tab", { name: "Output" }).click();
  await expect(output).toContainText("Network app_default");
  const [everything] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download all" }).click(),
  ]);
  expect(everything.suggestedFilename()).toBe("job-a1000000.tar");
});

test("a structured result is a table, not JSON", async ({ page }) => {
  await openAt(page, `#/job/${JOB_IDS.read}`, stories());
  const output = page.getByRole("region", { name: /^Output of/ });
  await expect(output.getByRole("columnheader")).toHaveText([
    "Command",
    "Name",
    "PID",
    "Parent PID",
    "Memory",
    "State",
    "UID",
  ]);
  await expect(output).not.toContainText('"pid"');
});

test("stopping is asked once and says who did not confirm", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the rules do not depend on the width");
  await openAt(page, `#/job/${JOB_IDS.running}`, stories());
  await answerWith(
    page,
    { method: "POST", path: /\/cancel$/ },
    {
      body: {
        cancel_acks: [
          {
            accepted: true,
            acked: true,
            applied: false,
            client_id: "v-101",
            message: "backup cannot be interrupted",
          },
        ],
        job_id: JOB_IDS.running,
        pending_canceled: 2,
        requested_targets: 9,
        status: "running",
      },
      status: 200,
    },
  );
  await page.getByRole("button", { exact: true, name: "Stop" }).click();
  const question = page.getByRole("dialog", { name: /^Stop this job on/ });
  await expect(question).toContainText(
    "what it has already changed there stays",
  );
  await question.getByRole("button", { name: "Stop job" }).click();
  await expect(question).toBeHidden();
  await expect(page.getByText(/backup cannot be interrupted/)).toBeVisible();
  expect(await answeredBodies(page)).toEqual([
    { confirmed: true, reason: "operator_stopped_job" },
  ]);
});

test("bursts of events cause one read and one more, and one comparison at the end", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the refresh contract does not depend on the width");
  await openAt(page, `#/job/${JOB_IDS.running}`, stories());
  await expect(results(page)).toBeVisible();
  await expect(page.getByRole("region", { name: /^Output of/ })).toBeVisible();
  await holdJobReads(page, JOB_IDS.running);

  const changed = (others: number) => ({
    job_ids: [
      JOB_IDS.running,
      ...Array.from({ length: others }, (_, index) => `other-job-${index}`),
    ],
    type: "job_details_invalidated",
  });
  await sendEvents(page, [changed(200)]);
  await expect.poll(() => jobReads(page)).toMatchObject({ targets: 1 });
  await sendEvents(
    page,
    Array.from({ length: 100 }, () => changed(1)),
  );
  expect(await jobReads(page)).toMatchObject({
    atOnce: 1,
    comparison: 0,
    targets: 1,
  });
  // The results stay on screen while they are read again.
  await expect(results(page)).toContainText("Failed");

  await releaseJobReads(page);
  await expect
    .poll(() => jobReads(page))
    .toMatchObject({
      atOnce: 1,
      comparison: 0,
      targets: 2,
    });
  // Output events are no reason to read the list of jobs.
  expect(await requestCount(page, "GET", /^\/api\/v1\/jobs$/)).toBe(1);

  await finishJob(page);
  const finished = {
    job_id: JOB_IDS.running,
    status: "completed",
    type: "job_finished",
  };
  await sendEvents(page, [finished, finished]);
  await expect.poll(async () => (await jobReads(page)).comparison).toBe(1);
  await sendEvents(page, [
    { job_ids: ["other-job"], type: "job_details_invalidated" },
  ]);
  await page.waitForTimeout(100);
  expect(await jobReads(page)).toMatchObject({ atOnce: 1, comparison: 1 });
});

test("a queued job says what it waits for, and leads there", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the words do not depend on the width");
  await openAt(page, `#/job/${JOB_IDS.held}`, stories());
  const notice = page.getByText(/is busy/);
  await expect(notice).toHaveText(
    /^fra-edge-02 .*is busy: Terminal, opened by you 12 min ago\. This job starts when it ends\.$/,
  );
  const searches = await requestCount(page, "POST", /\/jobs\/search$/);
  // It asks when the job changes, not by the clock.
  await page.waitForTimeout(1500);
  expect(await requestCount(page, "POST", /\/jobs\/search$/)).toBe(searches);
  await notice.getByRole("link", { name: "Terminal" }).click();
  await expect(page).toHaveURL(/#\/remote\/terminal\/v-102/);
});

test("a job that is gone says so and leads back", async ({ page }) => {
  await openAt(page, "#/jobs", stories());
  const gone = "deadbeef-0000-4000-8000-000000000000";
  await answerWith(
    page,
    { method: "GET", path: new RegExp(`/jobs/${gone}$`), times: 9 },
    { body: { error: "job_not_found", message: "Job not found" }, status: 404 },
  );
  await page.evaluate((id) => {
    window.location.hash = `#/job/${id}`;
  }, gone);
  await expect(page.getByText("This job cannot be shown")).toBeVisible();
  await page
    .getByRole("main")
    .getByRole("link", { exact: true, name: "All jobs" })
    .last()
    .click();
  await expect(page).toHaveURL(/#\/jobs$/);
});

/* Reads of one job, counted and held back ------------------------------------ */

type JobReads = {
  atOnce: number;
  comparison: number;
  outputs: number;
  targets: number;
};

type HeldWindow = Window & {
  __vpsmanFinishJob: () => void;
  __vpsmanJobReads: JobReads;
  __vpsmanReleaseJob: () => void;
};

async function holdJobReads(page: Page, jobId: string) {
  await page.evaluate((id) => {
    const original = window.fetch.bind(window);
    const counts = { atOnce: 0, comparison: 0, outputs: 0, targets: 0 };
    const waiting: Array<() => void> = [];
    let holding = true;
    let active = 0;
    let finished = false;
    Object.assign(window, {
      __vpsmanFinishJob: () => {
        finished = true;
      },
      __vpsmanJobReads: counts,
      __vpsmanReleaseJob: () => {
        holding = false;
        waiting.splice(0).forEach((go) => go());
      },
    });
    window.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const { pathname } = new URL(url, window.location.href);
      const prefix = `/api/v1/jobs/${id}/`;
      const kind = pathname.startsWith(prefix)
        ? pathname.slice(prefix.length)
        : null;
      if (kind === "output-comparison") counts.comparison += 1;
      if (kind === "outputs") counts.outputs += 1;
      if (kind !== "targets") return original(input, init);
      counts.targets += 1;
      active += 1;
      counts.atOnce = Math.max(counts.atOnce, active);
      try {
        if (holding) await new Promise<void>((go) => waiting.push(go));
        const response = await original(input, init);
        if (!finished) return response;
        const targets = (await response.json()) as Array<
          Record<string, unknown>
        >;
        return new Response(
          JSON.stringify(
            targets.map((target) => ({
              ...target,
              completed_at: new Date().toISOString(),
              exit_code: 0,
              status: "completed",
            })),
          ),
          { headers: { "Content-Type": "application/json" }, status: 200 },
        );
      } finally {
        active -= 1;
      }
    };
  }, jobId);
}

function releaseJobReads(page: Page) {
  return page.evaluate(() =>
    (window as unknown as HeldWindow).__vpsmanReleaseJob(),
  );
}

/** From now on every server of the job has a result. */
function finishJob(page: Page) {
  return page.evaluate(() =>
    (window as unknown as HeldWindow).__vpsmanFinishJob(),
  );
}

function jobReads(page: Page): Promise<JobReads> {
  return page.evaluate(() => ({
    ...(window as unknown as HeldWindow).__vpsmanJobReads,
  }));
}

test("when a socket misses completion, the parent and results catch up together", async ({
  page,
}) => {
  const id = "11111111-2222-4333-8444-555555555555";
  const then = new Date(Date.now() - 10000).toISOString();
  const job = {
    actor_id: null,
    id,
    command_type: "shell_argv",
    completed_at: null,
    created_at: then,
    max_timeout_secs: 60,
    payload_hash: "1".repeat(64),
    privileged: true,
    status: "running",
    target_count: 1,
  };
  const target = {
    job_id: id,
    client_id: "agent-sfo-01",
    status: "running",
    started_at: then,
    completed_at: null,
    exit_code: null,
    message: "running",
  };
  await openAt(page, "#/job/" + id, {
    jobsOverride: [job],
    jobTargetsOverride: { [id]: [target] },
  });
  await page.locator(".jobSummary").waitFor();

  await expect(
    page.getByRole("button", { name: "Stop", exact: true }),
  ).toBeVisible();
  const ended = new Date().toISOString();
  await answerWith(
    page,
    { method: "GET", path: /\/jobs\/[^/]+$/, times: 8 },
    { body: { ...job, status: "completed", completed_at: ended }, status: 200 },
  );
  await answerWith(
    page,
    { method: "GET", path: /\/jobs$/, times: 8 },
    {
      body: [{ ...job, status: "completed", completed_at: ended }],
      status: 200,
    },
  );
  await answerWith(
    page,
    { method: "GET", path: /\/jobs\/[^/]+\/targets$/, times: 8 },
    {
      body: [
        {
          ...target,
          status: "completed",
          message: "success",
          exit_code: 0,
          completed_at: ended,
        },
      ],
      status: 200,
    },
  );
  await page.evaluate(() =>
    window.__vpsmanTestWebSockets.at(-1).dispatchEvent(new Event("error")),
  );

  await expect(page.locator(".jobSummary")).toContainText("Succeeded");
  await expect(
    page.getByRole("button", { name: "Stop", exact: true }),
  ).toHaveCount(0);
});

test("a fleet reader can investigate a mixed job and download statuses without asking for output", async ({
  page,
  isMobile,
}) => {
  await openAt(page, `#/job/${JOB_IDS.mixed}`, {
    ...stories(),
    operatorRoleOverride: "viewer",
    operatorScopesOverride: ["fleet:read"],
  });
  await expect(
    results(page).getByRole("region", { name: "Failed" }),
  ).toContainText("Exit code 127");
  await expect(page.getByRole("button", { name: "Download all" })).toHaveCount(
    0,
  );
  await expect(page.getByLabel("Compare", { exact: true })).toHaveCount(0);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download statuses" }).click();
  expect((await download).suggestedFilename()).toBe(
    `job-status-${JOB_IDS.mixed.slice(0, 8)}.tar`,
  );
  await page.getByRole("button", { exact: true, name: "Table" }).click();
  const view = page.getByRole("group", { name: "Job results data grid" });
  await expect(view).toContainText("Exit code 127");
  await expect(view.getByRole("button", { name: /^Load all/ })).toHaveCount(0);
  await page.getByRole("button", { exact: true, name: "By result" }).click();
  if (isMobile)
    await results(page)
      .getByRole("region", { name: "Failed" })
      .getByRole("button")
      .first()
      .click();
  await expect(page.getByText(/Your account can see job status/)).toBeVisible();
  expect(
    await requestCount(page, "GET", /job-rollouts|\/output|\/schedules/),
  ).toBe(0);
});
