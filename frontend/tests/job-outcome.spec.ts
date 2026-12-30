import { expect, test, type Page } from "@playwright/test";
import { unlockPrivilegeFromTop } from "./support/consoleNavigation";
import { answeredQueries, answerWith, openAt } from "./support/runHelpers";
import { chooseForSelection, selectServers } from "./support/serverHelpers";

/** The line that follows a job on the page where it was started. */

const SFO = "agent-sfo-01";
const FRA = "agent-fra-02";
const NYC = "agent-nyc-03";

const TARGETS = /^\/api\/v1\/jobs\/[^/]+\/targets$/;
const OUTPUTS = /^\/api\/v1\/jobs\/[^/]+\/outputs$/;

type End = { exitCode: number | null; status: string };

const result = (client_id: string, { exitCode, status }: End) => ({
  client_id,
  completed_at: exitCode === null ? null : "2026-06-02T10:00:05Z",
  deadline_at: null,
  exit_code: exitCode,
  job_id: "job",
  message: null,
  started_at: "2026-06-02T10:00:00Z",
  status,
});

const wrote = (client_id: string, text: string) => ({
  client_id,
  created_at: "2026-06-02T10:00:05Z",
  data_base64: Buffer.from(text).toString("base64"),
  done: true,
  exit_code: 1,
  job_id: "job",
  seq: 1,
  storage: "inline",
  stream: "stderr",
});

const FAILED = { exitCode: 1, status: "failed" };

async function restartAgents(page: Page, ids: readonly string[]) {
  await openAt(page, "#/servers");
  await unlockPrivilegeFromTop(page);
  await selectServers(page, ids);
  await chooseForSelection(page, "Restart agents…");
}

const answerTargets = (page: Page, times: number, ends: Record<string, End>) =>
  answerWith(
    page,
    { method: "GET", path: TARGETS, times },
    {
      body: Object.entries(ends).map(([id, end]) => result(id, end)),
      status: 200,
    },
  );

test("a failure is explained where the job was started", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the line is the same on every width");
  await restartAgents(page, [SFO, FRA, NYC]);
  // The answers given last come first: one round is still running.
  await answerTargets(page, 99, {
    [FRA]: FAILED,
    [NYC]: { exitCode: 0, status: "completed" },
    [SFO]: FAILED,
  });
  await answerTargets(page, 1, {
    [FRA]: FAILED,
    [NYC]: { exitCode: null, status: "running" },
    [SFO]: { exitCode: null, status: "running" },
  });
  await answerWith(
    page,
    { method: "GET", path: OUTPUTS, times: 99 },
    {
      body: {
        has_more: false,
        items: [
          wrote(FRA, "Restarting\nFailed to connect to bus\nSee the log\n"),
          wrote(SFO, "Failed to connect to bus\n"),
        ],
        limit: 1000,
        next_cursor: null,
      },
      status: 200,
    },
  );
  await page.getByRole("button", { name: "Restart 3 agents" }).click();

  const outcome = page.getByRole("group", { name: "Restart 3 agents" });
  await expect(outcome).toContainText("1 failed, 2 running");
  await expect(outcome.getByRole("listitem")).toHaveText([
    /^core-fra-02.*: Exit code 1 Failed to connect to bus$/,
  ]);
  // Equal errors are one problem, and only a new failure is read.
  await expect(outcome).toContainText("2 failed, 1 succeeded");
  await expect(outcome.getByRole("listitem")).toHaveText([
    /^2 servers: Exit code 1 Failed to connect to bus$/,
  ]);
  const reads = (await answeredQueries(page, OUTPUTS)).map((query) => {
    const asked = new URLSearchParams(query);
    return [asked.get("client_id"), asked.get("stream")];
  });
  expect(reads).toEqual([
    [FRA, "stderr"],
    [SFO, "stderr"],
  ]);
  const link = outcome.getByRole("link", { name: "Open job" });
  await expect(link).toBeVisible();
  // The link is a separate action next to Dismiss, even while text wraps.
  const dismiss = outcome.getByRole("button", { name: "Dismiss" });
  expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(
    (await dismiss.boundingBox())!.height,
  );
});

test("results that cannot be read are asked for again", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the line is the same on every width");
  await restartAgents(page, [SFO, FRA]);
  await answerTargets(page, 99, {
    [FRA]: { exitCode: 0, status: "completed" },
    [SFO]: { exitCode: 0, status: "completed" },
  });
  await answerWith(
    page,
    { method: "GET", path: TARGETS, times: 4 },
    { body: { error: "database_unavailable" }, status: 503 },
  );
  await page.getByRole("button", { name: "Restart 2 agents" }).click();
  const outcome = page.getByRole("group", { name: "Restart 2 agents" });
  await expect(outcome).toContainText("Result not known yet");
  await expect(outcome).toContainText("Still trying");
  await expect(outcome).toContainText("2 succeeded");
  await expect(outcome).not.toContainText("Still trying");
});
