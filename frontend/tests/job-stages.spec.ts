import { expect, test, type Page } from "@playwright/test";
import { unlockPrivilegeFromTop } from "./support/consoleNavigation";
import {
  answerWith,
  chooseServers,
  openAt,
  openReview,
  submittedJobs,
} from "./support/runHelpers";

const JOB_ID = "11111111-2222-4333-8444-555555555555";
/** Waits after its first server in the mock's history. */
const WAITING_JOB_ID = "55555555-aaaa-4bbb-8ccc-dddddddddddd";

const stages = (page: Page) => page.getByRole("region", { name: "Stages" });

/** Pause, continue and stop, as the API received them. */
const decisions = (page: Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as {
          __vpsmanTestRequests: {
            jobRolloutActions: Array<{ action: string; body: unknown }>;
          };
        }
      ).__vpsmanTestRequests.jobRolloutActions,
  );

test("a job in stages starts with one server and goes on when told to", async ({
  isMobile,
  page,
}) => {
  test.slow();
  await openAt(page, "#/run");
  await unlockPrivilegeFromTop(page);
  await page.getByLabel("Command", { exact: true }).fill("/bin/echo staged");
  await chooseServers(page, "id:*");
  await page.getByText(/^Options/).click();
  await page.getByRole("button", { name: "In stages" }).click();
  await page
    .getByLabel("First server", { exact: true })
    .selectOption({ label: "edge-sfo-01 (fo01)" });
  await page.getByLabel("Then at a time").fill("1");
  await page.getByLabel("Failures allowed").fill("0");
  await page.getByLabel("Wait in between").fill("30");
  await expect(
    page.getByLabel("Wait for me after the first server"),
  ).toBeChecked();

  const review = await openReview(page, /^Run on 3 servers\?$/);
  await expect(review).toContainText(
    "edge-sfo-01 (fo01) first, then waits for you. Then 1 at a time, 30 s apart.",
  );
  await review.getByRole("button", { name: "Run on 3 servers" }).click();
  await expect(page).toHaveURL(new RegExp(`#/job/${JOB_ID}$`));
  expect((await submittedJobs(page))[0]).toMatchObject({
    rollout: {
      batch_delay_secs: 30,
      batch_size: 1,
      canary_client_ids: ["agent-sfo-01"],
      max_failures: 0,
      pause_after_canary: true,
    },
    selector_expression: "id:*",
    target_client_ids: ["agent-fra-02", "agent-nyc-03", "agent-sfo-01"],
  });

  // The page of the job says what it waits for, and takes the decision.
  await expect(stages(page).getByRole("listitem")).toHaveText([
    /First server\s*1 of 1/,
    /Stage 1\s*0 of 1/,
    /Stage 2\s*0 of 1/,
  ]);
  await expect(stages(page)).toContainText("Look at it, then continue.");
  await stages(page).getByRole("button", { name: "Continue" }).click();
  const question = page.getByRole("dialog", { name: "Continue with stage 1?" });
  await expect(question).toContainText("Everything so far has succeeded.");
  await question
    .getByRole("button", { name: "Continue on 1 server" })
    .dblclick({ delay: 50 });
  await expect(question).toBeHidden();
  expect(await decisions(page)).toEqual([
    expect.objectContaining({
      action: "resume",
      body: { confirmed: true, reason: "operator_reviewed_stage" },
    }),
  ]);

  // Pausing takes nothing away, so it happens at once, and once.
  const pause = stages(page).getByRole("button", { name: "Pause" });
  await pause.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(
    stages(page).getByRole("button", { name: "Continue" }),
  ).toBeVisible();
  expect((await decisions(page)).slice(1)).toEqual([
    expect.objectContaining({
      action: "pause",
      body: { confirmed: false, reason: "operator_requested" },
    }),
  ]);

  await page.reload();
  await expect(
    stages(page).getByRole("button", { name: "Continue" }),
  ).toBeVisible();
  await page.getByRole("button", { exact: true, name: "Stop" }).click();
  await page
    .getByRole("dialog", { name: /^Stop this job/ })
    .getByRole("button", { name: "Stop job" })
    .click();
  await expect(stages(page)).toContainText(
    "The remaining servers did not get the command.",
  );
  await expect(
    stages(page).getByRole("button", { name: "Continue" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { exact: true, name: "Stop" }),
  ).toHaveCount(0);
  expect((await decisions(page)).at(-1)).toMatchObject({
    action: "abort",
    body: { confirmed: true, reason: "operator_aborted_rollout" },
  });
  if (isMobile) return;
  // The next page starts where this job stands, not on another list.
  await page.goto("/#/automation/rollouts");
  await expect(page).toHaveURL(/#\/jobs\/staged$/);
});

test("a refused decision stays where it was made", async ({ page }) => {
  await openAt(page, `#/job/${WAITING_JOB_ID}`);
  await answerWith(
    page,
    { method: "POST", path: /\/job-rollouts\/[^/]+\/resume$/ },
    {
      body: {
        error: "rollout_state_changed",
        message: "The job went on after this stage was reviewed.",
        recovery: "Look at the current stage before you continue.",
      },
      status: 409,
    },
  );
  await stages(page).getByRole("button", { name: "Continue" }).click();
  const question = page.getByRole("dialog", { name: /^Continue with/ });
  await question.getByRole("button", { name: /^Continue on/ }).click();
  await expect(question).toContainText("went on after this stage was reviewed");
  await expect(question).toContainText("Look at the current stage");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toBeHidden();
  await expect(stages(page)).toContainText(
    "went on after this stage was reviewed",
  );
});
