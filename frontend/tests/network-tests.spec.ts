import { expect, test, type Page } from "@playwright/test";
import {
  FRA,
  GRE,
  SFO,
  button,
  dialog,
  expectNoSecrets,
  field,
  sentJobs,
  unlockWhenAsked,
} from "./support/networkHelpers";
import {
  answeredBodies,
  answerWith,
  type SubmittedJob,
} from "./support/runHelpers";
import {
  expectSigned,
  openConsole,
  type MockOptions,
} from "./support/serverHelpers";
import { unlockPrivilegeFromTop } from "./support/consoleNavigation";

/** Ping, check and speed test on the page of a tunnel. */

const SFO_NAME = "edge-sfo-01 (fo01)";
const FRA_NAME = "core-fra-02 (ra02)";
const REVIEW = "Run a speed test on sfo-fra-gre?";

test.beforeEach(({ isMobile }) => {
  test.skip(isMobile, "the same requests on every width");
});

async function openTunnel(page: Page, options: MockOptions = {}) {
  await openConsole(page, `#/network/tunnel/${GRE.id}`, options);
}

function card(page: Page) {
  return page.locator(".netSide");
}

const SEND_JOB = { method: "POST", path: /\/api\/v1\/jobs$/ };

/** The same job under the same id, signed anew each time it was sent. */
function expectRepeats(tries: SubmittedJob[], count: number) {
  expect(tries).toHaveLength(count);
  const [first, ...rest] = tries.map(
    ({ privilege_assertion: _signature, ...job }) => job,
  );
  for (const job of rest) expect(job).toEqual(first);
  const signatures = tries.map((job) => {
    expectSigned(job);
    return job.privilege_assertion.assertion_hex;
  });
  expect(new Set(signatures).size).toBe(count);
}

async function openOptions(page: Page) {
  await card(page).locator("summary", { hasText: /^Options/ }).click();
}

test("checking works while locked, a ping asks for the unlock and is signed", async ({
  page,
}) => {
  await openTunnel(page);
  await card(page)
    .getByLabel("Test from")
    .selectOption({ label: `From ${SFO_NAME}` });
  await openOptions(page);
  await field(page, "Give up after").fill("90");
  await page.getByLabel("Pings", { exact: true }).fill("21");
  await button(card(page), "Check").click();
  await expect(card(page)).toContainText("Open job");
  const [check] = await sentJobs(page);
  expect(check).toMatchObject({
    argv: [],
    command: "network_status",
    confirmed: false,
    destructive: false,
    force_unprivileged: true,
    max_timeout_secs: 90,
    operation: {
      plan: GRE.plan,
      plan_id: GRE.id,
      side: "left",
      type: "network_status",
    },
    privilege_assertion: null,
    privileged: false,
    selector_expression: `id:${SFO}`,
    target_client_ids: [SFO],
  });

  // Wrong options of a ping stop the ping, not the check before.
  await expect(button(card(page), "Ping")).toBeEnabled();
  await button(card(page), "Ping").click();
  await expect(
    page.getByText("Enter a whole number from 1 to 20"),
  ).toBeVisible();
  expect(await sentJobs(page)).toHaveLength(1);
  await page.getByLabel("Pings", { exact: true }).fill("4");
  await field(page, "Time between pings").fill("700");
  await button(card(page), "Ping").click();
  await unlockWhenAsked(page);
  await expect.poll(async () => (await sentJobs(page)).length).toBe(2);
  const ping = (await sentJobs(page))[1];
  expect(ping).toMatchObject({
    command: "network_probe",
    confirmed: false,
    max_timeout_secs: 90,
    operation: {
      count: 4,
      interval_ms: 700,
      plan: GRE.plan,
      plan_id: GRE.id,
      side: "left",
      type: "network_probe",
    },
    privileged: true,
    target_client_ids: [SFO],
  });
  expectSigned(ping);
  expectNoSecrets(ping);
});

test("a tunnel that is off can still be checked, but not measured", async ({
  page,
}) => {
  await openTunnel(page);
  await button(page, "Turn off").click();
  await button(dialog(page, "Turn off sfo-fra-gre?"), "Turn off").click();
  await expect(button(page, "Turn on")).toBeVisible();
  const ping = button(card(page), "Ping");
  await expect(ping).toHaveAttribute("aria-disabled", "true");
  await expect(button(card(page), "Speed test")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await ping.hover();
  await expect(page.getByRole("tooltip")).toContainText(
    "Turn the tunnel on before you test it",
  );
  // Whether everything is gone from the servers is worth asking.
  await button(card(page), "Check").click();
  await expect.poll(async () => (await sentJobs(page)).length).toBe(2);
  expect(await sentJobs(page)).toMatchObject([
    { command: "network_status", target_client_ids: [SFO] },
    { command: "network_status", target_client_ids: [FRA] },
  ]);
});

test("a speed test says what it will do, runs one way after the other, and compares", async ({
  page,
}) => {
  await openTunnel(page);
  await unlockPrivilegeFromTop(page);
  await openOptions(page);
  await field(page, "Speed test runs for").fill("5");
  await field(page, "Send at most").fill("1.5");
  await field(page, "Not faster than").fill("1.0001");
  await button(card(page), "Speed test").click();
  await expect(page.getByText(/Enter a whole number from 1 to 256/)).toBeVisible();
  await expect(page.getByText(/in steps of 0\.001/)).toBeVisible();
  await field(page, "Send at most").fill("8");
  await field(page, "Not faster than").fill("1.234");
  await field(page, "Test port").fill("55201");
  await field(page, "Connect within").fill("2500");
  await button(card(page), "Speed test").click();
  const review = dialog(page, REVIEW);
  await expect(review).toContainText(
    `${SFO_NAME} to ${FRA_NAME}, then ${FRA_NAME} to ${SFO_NAME}`,
  );
  await expect(review).toContainText("5 s each way");
  await expect(review).toContainText("8.4 MB");
  await expect(review).toContainText("It sends up to 1.234 Mbps");
  await expect(review).not.toContainText("as fast as");
  await expect(review).toContainText("TCP 55201");
  await button(review, "Run speed test").click();
  await expect(review).toHaveCount(0);
  const results = card(page).locator(".netResult");
  await expect(results).toHaveCount(2);
  await expect(results.nth(1)).toContainText("% of the 100 Mbps set here");
  await expect(results.nth(1)).toContainText("test capped at 1.234 Mbps");

  const jobs = await sentJobs(page);
  expect(jobs).toHaveLength(2);
  // Data flows from left to right first, so the right server receives.
  expect(jobs.map(({ operation }) => operation.server_side)).toEqual([
    "right",
    "left",
  ]);
  for (const job of jobs) {
    expect(job).toMatchObject({
      command: "network_speed_test",
      confirmed: true,
      destructive: false,
      operation: {
        connect_timeout_ms: 2_500,
        duration_secs: 5,
        max_bytes: 8 * 1024 * 1024,
        plan: GRE.plan,
        plan_id: GRE.id,
        port: 55_201,
        rate_limit_kbps: 1_234,
        type: "network_speed_test",
      },
      privileged: true,
      selector_expression: `id:${SFO} || id:${FRA}`,
      target_client_ids: [SFO, FRA],
    });
    expectSigned(job);
    expectNoSecrets(job);
  }
});

test("the speed review explains the cost impact of a capped test", async ({ page }) => {
  const plan = { ...GRE, input: { ...GRE.input, dynamic_bandwidth: true } };
  await openTunnel(page, { adapterTunnelPlans: [plan] });
  await unlockPrivilegeFromTop(page);
  await openOptions(page);
  await field(page, "Not faster than").fill("5");
  await button(card(page), "Speed test").click();
  const review = dialog(page, REVIEW);
  await expect(review).toContainText("routing costs for 10 minutes");
  await expect(review).toContainText("lower the bandwidth used for routing");
});

test("changing an option while the review is being prepared throws that review away", async ({
  page,
}) => {
  await openTunnel(page);
  await unlockPrivilegeFromTop(page);
  await openOptions(page);
  const limit = field(page, "Give up after");
  await limit.fill("90");
  // Both in one step, before the review has a chance to appear.
  await page.evaluate(() => {
    const find = (text: string) =>
      [...document.querySelectorAll<HTMLButtonElement>(".netSide button")].find(
        (element) => element.textContent === text,
      );
    const field = [
      ...document.querySelectorAll<HTMLInputElement>(".netSide input"),
    ].find((input) => input.value === "90");
    find("Speed test")?.click();
    if (!field) throw new Error("The time limit is not there");
    const set = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    set?.call(field, "135");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(limit).toHaveValue("135");
  await page.waitForTimeout(300);
  await expect(dialog(page, REVIEW)).toHaveCount(0);
  await button(card(page), "Speed test").click();
  const review = dialog(page, REVIEW);
  await expect(review).toContainText("135 s in total");
  await button(review, "Run speed test").click();
  await expect.poll(async () => (await sentJobs(page)).length).toBe(2);
  for (const job of await sentJobs(page)) expect(job.max_timeout_secs).toBe(135);
});

test("what was measured stays when the way back cannot start", async ({
  page,
}) => {
  await openTunnel(page, { networkSpeedSecondDispatchFailure: true });
  await unlockPrivilegeFromTop(page);
  await button(card(page), "Speed test").click();
  await button(dialog(page, REVIEW), "Run speed test").click();
  await expect(card(page)).toContainText(
    "The speed test the other way may not have started",
  );
  await expect(card(page)).toContainText("could not be queued");
  const [, ...wayBack] = await sentJobs(page);
  expectRepeats(wayBack, 3);
  const results = card(page).locator(".netResult");
  await expect(results).toHaveCount(1);
  await expect(results).toContainText("Mbps");
  await expect(button(card(page), "Speed test")).toBeEnabled();
});

test("a test that nobody answered for is sent again as the same test", async ({
  page,
}) => {
  await openTunnel(page);
  await unlockPrivilegeFromTop(page);

  // One lost answer is nothing to bother a person with.
  await answerWith(page, SEND_JOB, "no connection");
  await card(page)
    .getByLabel("Test from")
    .selectOption({ label: `From ${SFO_NAME}` });
  await button(card(page), "Ping").click();
  await expect.poll(async () => (await sentJobs(page)).length).toBe(1);
  expectRepeats(
    [...(await answeredBodies<SubmittedJob>(page)), ...(await sentJobs(page))],
    2,
  );
  await expect(button(card(page), "Speed test")).toBeEnabled();

  // After more trouble the review stays and can be sent once more.
  await answerWith(
    page,
    { ...SEND_JOB, times: 3 },
    {
      body: { error: "gateway_unavailable", message: "The gateway restarts" },
      status: 503,
    },
  );
  await button(card(page), "Speed test").click();
  const review = dialog(page, REVIEW);
  await button(review, "Run speed test").click();
  await expect(review).toContainText("The gateway restarts");
  await button(review, "Run speed test").click();
  await expect(review).toHaveCount(0);
  await expect(card(page).locator(".netResult")).toHaveCount(2);
  const [, ...unanswered] = await answeredBodies<SubmittedJob>(page);
  const [, wayThere] = await sentJobs(page);
  expectRepeats([...unanswered, wayThere], 4);
});

test("a refused test closes the review, and the next one is another test", async ({
  page,
}) => {
  await openTunnel(page);
  await unlockPrivilegeFromTop(page);
  await answerWith(page, SEND_JOB, {
    body: { error: "fixed_target_unavailable", message: "A server is gone" },
    status: 409,
  });
  await button(card(page), "Speed test").click();
  const review = dialog(page, REVIEW);
  await button(review, "Run speed test").click();
  await expect(review).toHaveCount(0);
  await expect(card(page)).toContainText("The test did not start");
  await expect(card(page)).toContainText("A server is gone");
  await button(card(page), "Speed test").click();
  await expect(card(page)).not.toContainText("The test did not start");
  await button(review, "Run speed test").click();
  await expect.poll(async () => (await sentJobs(page)).length).toBeGreaterThan(0);
  const [refused] = await answeredBodies<SubmittedJob>(page);
  expect((await sentJobs(page))[0].job_id).not.toBe(refused.job_id);
});

test("a test that has to wait says for whom, and can be given up", async ({
  page,
}) => {
  await openTunnel(page);
  await answerWith(
    page,
    { method: "GET", path: /\/api\/v1\/jobs\/[^/]+\/targets$/, times: 1_000 },
    {
      body: [
        {
          client_id: SFO,
          completed_at: null,
          exit_code: null,
          job_id: "11111111-2222-4333-8444-555555555555",
          message: null,
          started_at: null,
          status: "queued",
        },
      ],
      status: 200,
    },
  );
  await card(page)
    .getByLabel("Test from")
    .selectOption({ label: `From ${SFO_NAME}` });
  await button(card(page), "Check").click();
  await expect(card(page)).toContainText("Checking");
  await expect(card(page)).toContainText("Waiting for its turn");
  const ping = button(card(page), "Ping");
  await expect(ping).toHaveAttribute("aria-disabled", "true");
  await ping.hover();
  await expect(page.getByRole("tooltip")).toContainText(
    `The last test still waits for ${SFO_NAME}`,
  );
  await button(card(page), "Stop waiting").click();
  await expect(card(page).locator(".netResult")).toHaveCount(0);
  await expect(ping).toBeEnabled();
});

test("a ping that fails gives its reason once, in words", async ({ page }) => {
  await openTunnel(page);
  await unlockPrivilegeFromTop(page);
  await card(page)
    .getByLabel("Test from")
    .selectOption({ label: `From ${SFO_NAME}` });
  const JOB = "11111111-2222-4333-8444-555555555555";
  const answered = async (message: string, report: string, exitCode: number) => {
    await answerWith(
      page,
      { method: "GET", path: /\/api\/v1\/jobs\/[^/]+\/targets$/, times: 1_000 },
      {
        body: [
          {
            client_id: SFO,
            completed_at: "2026-06-02T10:00:04Z",
            exit_code: exitCode,
            job_id: JOB,
            message,
            started_at: "2026-06-02T10:00:00Z",
            status: "failed",
          },
        ],
        status: 200,
      },
    );
    await answerWith(
      page,
      { method: "GET", path: /\/api\/v1\/jobs\/[^/]+\/outputs$/, times: 1_000 },
      {
        body: {
          has_more: false,
          items: [
            {
              client_id: SFO,
              created_at: "2026-06-02T10:00:04Z",
              data_base64: btoa(report),
              done: true,
              exit_code: exitCode,
              job_id: JOB,
              seq: 0,
              stream: "status",
            },
          ],
          limit: 1_000,
          next_cursor: null,
        },
        status: 200,
      },
    );
  };
  const result = card(page).locator(".netResult");
  const missing =
    "command failed: latency probe binary not found in configured argv or Linux preset candidates: /bin/ping, /usr/bin/ping";
  await answered(missing, missing, 127);
  await button(card(page), "Ping").click();
  await expect(result).toContainText(
    `${SFO_NAME} does not have the program "ping". Install the package iputils-ping there.`,
  );
  await expect(result).not.toContainText("binary not found");

  await answered(
    "tunnel_reachability: ping_exit:Some(1)",
    JSON.stringify({
      client_id: SFO,
      parsed: { healthy: false, received: 0, transmitted: 5 },
      reason: "ping_exit:Some(1)",
      success: false,
      target: "10.255.0.1",
      type: "tunnel_reachability",
    }),
    1,
  );
  await button(card(page), "Ping").click();
  await expect(result).toContainText("No reply");
  await expect(result).toContainText("0 of 5 answered");
  await expect(result).not.toContainText("Some(1)");
});
