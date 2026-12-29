import { expect, test, type Page } from "@playwright/test";
import type { CreateJobRequest } from "../src/types";
import { answeredBodies, answerWith } from "./support/runHelpers";
import {
  chooseForSelection,
  chooseForServer,
  expectSigned,
  fleetSnapshotEvent,
  forgetRequests,
  goTo,
  openConsole,
  readsOf,
  selectServers,
  sendEvent,
  sent,
  serverRow,
  signatureOf,
  toast,
  unlockAndGoOn,
} from "./support/serverHelpers";
import { unlockPrivilegeFromTop } from "./support/consoleNavigation";

/** Suspending, deleting, restarting and stopping servers, from the list. */

const SFO = "agent-sfo-01";
const FRA = "agent-fra-02";
const NYC = "agent-nyc-03";

type Deletion = {
  bulk: boolean;
  confirmed: boolean;
  items: Array<{ client_id: string; privilege_assertion: unknown }>;
  reason: string;
};

test.beforeEach(({ isMobile }) => {
  test.skip(isMobile, "the same dialogs and requests on every width");
});

test("deleting a server asks for its name, unlocks on the way, and it does not come back", async ({
  page,
}) => {
  await openConsole(page, "#/servers");
  const before = await fleetSnapshotEvent(page);
  await chooseForServer(page, NYC, "Delete…");
  await unlockAndGoOn(page);

  const review = page.getByRole("dialog", {
    name: "Delete backup-nyc-03 (yc03)?",
  });
  await expect(review).toContainText("Its tunnels are removed");
  const confirm = review.getByRole("button", { name: "Delete server" });
  await expect(confirm).toBeDisabled();
  await review.getByRole("button", { name: "Cancel" }).click();
  await expect(review).toHaveCount(0);
  expect(await sent(page, "agentDeletes")).toHaveLength(0);
  await expect(serverRow(page, NYC)).toBeVisible();

  await chooseForServer(page, NYC, "Delete…");
  await review.getByRole("textbox").fill("backup-nyc-03");
  await confirm.click();
  await expect(serverRow(page, NYC)).toHaveCount(0);
  await expect(toast(page)).toContainText("backup-nyc-03 (yc03) deleted");

  const [request] = await sent<Deletion>(page, "agentDeletes");
  expect(request).toMatchObject({
    bulk: true,
    confirmed: true,
    items: [{ client_id: NYC }],
    reason: "Deleted from fleet inventory selection action",
  });
  expectSigned(request.items[0]);

  // An answer that was on its way before the deletion still lists the server.
  await sendEvent(page, before);
  await expect(serverRow(page, SFO)).toBeVisible();
  await expect(serverRow(page, NYC)).toHaveCount(0);
});

test("the question stays open until the control plane answers, and shows a refusal", async ({
  page,
}) => {
  await openConsole(page, "#/servers", {
    agentDeleteDelayMs: 600,
    agentDeleteRequestFailure: true,
  });
  await unlockPrivilegeFromTop(page);
  await chooseForServer(page, FRA, "Delete…");
  const review = page.getByRole("dialog", { name: /^Delete core-fra-02/ });
  await review.getByRole("textbox").fill("core-fra-02");
  await review.getByRole("button", { name: "Delete server" }).click();
  await expect(review.getByRole("button", { name: "Cancel" })).toBeDisabled();
  await expect(review.getByRole("alert")).toContainText(
    "Fixture refused the VPS deletion",
  );
  await expect(serverRow(page, FRA)).toBeVisible();
  // Nothing is lost: the same question can be answered again.
  await expect(
    review.getByRole("button", { name: "Delete server" }),
  ).toBeEnabled();
});

test("several servers are deleted one by one, and what failed can be repeated", async ({
  page,
}) => {
  await openConsole(page, "#/servers", {
    agentDeleteRequestFailureClientIds: [FRA],
  });
  await unlockPrivilegeFromTop(page);
  await selectServers(page, [SFO, FRA]);
  await chooseForSelection(page, "Delete servers…");
  const review = page.getByRole("dialog", { name: "Delete 2 servers?" });
  await expect(review).toContainText("edge-sfo-01");
  await expect(review).toContainText("core-fra-02");
  await review.getByRole("textbox").fill("2");
  await review.getByRole("button", { name: "Delete 2 servers" }).click();

  await expect(serverRow(page, SFO)).toHaveCount(0);
  await expect(serverRow(page, FRA)).toBeVisible();
  const result = page
    .getByRole("alert")
    .filter({ hasText: "1 deleted, 1 not" });
  await expect(result).toContainText("core-fra-02");
  await expect(result).toContainText("Fixture refused the VPS deletion");

  const requests = await sent<Deletion>(page, "agentDeletes");
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    confirmed: true,
    reason: "Deleted from fleet inventory selection action",
  });
  expect(requests[0].items.map((item) => item.client_id).sort()).toEqual([
    FRA,
    SFO,
  ]);
  // One signature for each server, over exactly that server.
  expect(new Set(requests[0].items.map(signatureOf)).size).toBe(2);

  await result.getByRole("button", { name: "Try again for 1" }).click();
  await expect(
    page.getByRole("dialog", { name: /^Delete core-fra-02/ }),
  ).toBeVisible();
});

test("a tunnel that could not be cleaned up is named after the deletion", async ({
  page,
}) => {
  await openConsole(page, "#/servers", {
    agentDeleteFailedClientIds: [FRA],
    agentDeleteSyncJobIds: [],
  });
  await unlockPrivilegeFromTop(page);
  await chooseForServer(page, NYC, "Delete…");
  const review = page.getByRole("dialog", { name: /^Delete backup-nyc-03/ });
  await review.getByRole("textbox").fill("backup-nyc-03");
  await review.getByRole("button", { name: "Delete server" }).click();
  const result = page
    .getByRole("status")
    .filter({ hasText: "backup-nyc-03 (yc03) deleted" });
  await expect(result).toContainText("core-fra-02");
  await expect(result).toContainText(/tunnel/i);
});

test("what is left to do by hand stays after the rest was repeated", async ({
  page,
}) => {
  await openConsole(page, "#/servers", {
    agentDeleteFailedClientIds: [FRA],
    agentDeleteRequestFailureClientIds: [SFO],
    agentDeleteSyncJobIds: [],
  });
  await unlockPrivilegeFromTop(page);
  await selectServers(page, [SFO, NYC]);
  await chooseForSelection(page, "Delete servers…");
  const several = page.getByRole("dialog", { name: "Delete 2 servers?" });
  await several.getByRole("textbox").fill("2");
  await several.getByRole("button", { name: "Delete 2 servers" }).click();
  const result = page
    .getByRole("alert")
    .filter({ hasText: "1 deleted, 1 not" });
  await expect(result).toContainText("Fixture refused the VPS deletion");
  await expect(result).toContainText(/core-fra-02.*tunnel/);

  await result.getByRole("button", { name: "Try again for 1" }).click();
  const one = page.getByRole("dialog", { name: /^Delete edge-sfo-01/ });
  await one.getByRole("textbox").fill("edge-sfo-01");
  await answerWith(
    page,
    { method: "POST", path: /^\/api\/v1\/agents\/deletions$/ },
    {
      body: {
        outcomes: [
          {
            client_id: SFO,
            result: {
              client_id: SFO,
              deleted: true,
              deleted_at: "2026-06-02T10:08:00Z",
              post_commit: [],
              runtime_sync: [],
            },
            status: "succeeded",
          },
        ],
      },
      status: 200,
    },
  );
  await one.getByRole("button", { name: "Delete server" }).click();
  await expect(toast(page)).toContainText("edge-sfo-01");
  await expect(result).toHaveCount(0);
  const left = page
    .getByRole("status")
    .filter({ hasText: "backup-nyc-03 (yc03) deleted" });
  await expect(left).toContainText(/core-fra-02.*tunnel/);
  await expect(left.getByRole("button", { name: /Try again/ })).toHaveCount(0);
});

test("agents are stopped and restarted by one signed job over the chosen servers", async ({
  page,
}) => {
  await openConsole(page, "#/servers");
  await unlockPrivilegeFromTop(page);
  await selectServers(page, [SFO, FRA]);
  await chooseForSelection(page, "Stop agents…");
  const stop = page.getByRole("dialog", {
    name: "Stop the agent on 2 servers?",
  });
  await expect(stop).toContainText("service vpsman-agent");
  await stop.getByRole("button", { name: "Stop 2 agents" }).click();

  const outcome = page.getByRole("group", { name: "Stop 2 agents" });
  await expect(outcome).toContainText("2 succeeded");
  const jobs = await sent(page, "jobs");
  expect(jobs).toHaveLength(1);
  expect(jobs[0]).toMatchObject({
    argv: [],
    command: "agent_stop",
    confirmed: true,
    destructive: true,
    force_unprivileged: false,
    max_timeout_secs: 120,
    operation: { type: "agent_stop" },
    privileged: true,
    target_client_ids: [FRA, SFO],
  });
  expectSigned(jobs[0]);
  await expect(outcome.getByRole("link", { name: "Open job" })).toHaveAttribute(
    "href",
    /#\/job\//,
  );
  await outcome.getByRole("button", { name: "Dismiss" }).click();
  await expect(outcome).toHaveCount(0);

  await chooseForSelection(page, "Restart agents…");
  const restart = page.getByRole("dialog", {
    name: "Restart the agent on 2 servers?",
  });
  await expect(restart).toContainText(
    "shows Online again when its agent is back",
  );
  await restart.getByRole("button", { name: "Restart 2 agents" }).click();
  await expect(
    page.getByRole("group", { name: "Restart 2 agents" }),
  ).toBeVisible();
  const last = (await sent(page, "jobs")).at(-1);
  expect(last).toMatchObject({
    command: "agent_restart",
    confirmed: true,
    destructive: true,
    operation: { type: "agent_restart" },
    target_client_ids: [FRA, SFO],
  });
  expectSigned(last);
});

test("suspending needs no unlock, takes a reason, and one read brings the new state", async ({
  page,
}) => {
  await openConsole(page, "#/servers");
  await expect(serverRow(page, NYC)).toBeVisible();
  await forgetRequests(page);
  await chooseForServer(page, NYC, "Suspend…");
  const suspend = page.getByRole("dialog", { name: /^Suspend backup-nyc-03/ });
  await expect(suspend).toContainText("waiting jobs are skipped");
  await suspend
    .getByLabel("Reason")
    .fill("Planned cold storage until the next project phase");
  await suspend.getByRole("button", { name: "Suspend server" }).click();

  await expect(serverRow(page, NYC)).toContainText("Suspended");
  await expect(toast(page)).toContainText("suspended");
  await expect(toast(page)).toContainText("1 waiting job skipped");
  await expect(toast(page)).toContainText("1 alert closed");
  const suspensions = await bulkSuspensions(page);
  expect(suspensions).toHaveLength(1);
  expect(suspensions[0]).toMatchObject({
    action: "suspend",
    client_ids: [NYC],
    confirmed: true,
    reason: "Planned cold storage until the next project phase",
  });
  await expect.poll(async () => (await fullSnapshots(page)).length).toBe(1);
  for (const path of [
    "/api/v1/runtime-config/apply-state",
    "/api/v1/runtime-config/patch-generators",
    "/api/v1/tags/order",
  ]) {
    expect(await readsOf(page, path), path).toEqual([]);
  }

  // Suspending again is not offered, lifting is.
  await chooseForServer(page, NYC, "Lift suspension…");
  const lift = page.getByRole("dialog", {
    name: /^Lift the suspension of backup-nyc-03/,
  });
  await expect(lift).toContainText("are not run again");
  await lift.getByRole("button", { name: "Lift suspension" }).click();
  await expect(serverRow(page, NYC)).not.toContainText("Suspended");
  expect((await bulkSuspensions(page)).at(-1)).toMatchObject({
    action: "unsuspend",
    client_ids: [NYC],
    confirmed: true,
  });
});

test("a mixed selection goes ahead and names who is left out", async ({
  page,
}) => {
  await openConsole(page, "#/servers");
  await selectServers(page, [SFO, NYC]);
  await chooseForSelection(page, "Suspend servers…");
  const review = page.getByRole("dialog", { name: /^Suspend backup-nyc-03/ });
  await expect(review).toContainText("Left out");
  await expect(review).toContainText("edge-sfo-01");
  await review.getByRole("button", { name: "Suspend server" }).click();
  await expect(serverRow(page, NYC)).toContainText("Suspended");
  expect(await bulkSuspensions(page)).toMatchObject([{ client_ids: [NYC] }]);
});

test("a question can wait, because it is signed when it is answered", async ({
  page,
}) => {
  await page.clock.install({ time: new Date() });
  await openConsole(page, "#/servers");
  await unlockPrivilegeFromTop(page);
  await chooseForServer(page, SFO, "Restart agent…");
  const review = page.getByRole("dialog", {
    name: /^Restart the agent on edge/,
  });
  await expect(review).toBeVisible();
  // Longer than a signature is good for.
  await page.clock.fastForward("30:00");
  await review.getByRole("button", { name: "Restart agent" }).click();
  await expect(
    page.getByRole("group", { name: /^Restart the agent on edge/ }),
  ).toBeVisible();
  const [job] = await sent<CreateJobRequest>(page, "jobs");
  const now = await page.evaluate(() => Date.now() / 1000);
  expect(job.privilege_assertion?.expires_unix).toBeGreaterThan(now);
});

test("trying again never does it twice, and is signed anew", async ({
  page,
}) => {
  const toJobs = { method: "POST", path: /^\/api\/v1\/jobs$/ };
  await openConsole(page, "#/servers");
  await unlockPrivilegeFromTop(page);
  await chooseForServer(page, SFO, "Stop agent…");
  const review = page.getByRole("dialog", { name: /^Stop the agent on edge/ });
  const stop = review.getByRole("button", { name: "Stop agent" });

  // The control plane may have started it: the same job is sent once more,
  // twice without asking and then when somebody wants it.
  await answerWith(page, { ...toJobs, times: 3 }, "no connection");
  await stop.click();
  await expect(review.getByRole("alert")).toBeVisible();
  await answerWith(page, toJobs, {
    body: { error: "fixed_target_unavailable", message: "It is gone" },
    status: 409,
  });
  await stop.click();
  await expect(review.getByRole("alert")).toContainText("It is gone");
  const tries = await answeredBodies<CreateJobRequest>(page);
  expect(tries).toHaveLength(4);
  expect(new Set(tries.map((job) => job.job_id)).size).toBe(1);

  // That was a clear no, which is kept under this id, so now it is a new job.
  await stop.click();
  await expect(
    page.getByRole("group", { name: /^Stop the agent on edge/ }),
  ).toBeVisible();
  const [job] = await sent<CreateJobRequest>(page, "jobs");
  expect(job.job_id).not.toBe(tries[0].job_id);
  // The control plane accepts a signature only once.
  expect(new Set([...tries, job].map(signatureOf)).size).toBe(5);
});

test("a deletion without an answer is signed anew when it is tried again", async ({
  page,
}) => {
  await openConsole(page, "#/servers");
  await unlockPrivilegeFromTop(page);
  await chooseForServer(page, FRA, "Delete…");
  const review = page.getByRole("dialog", { name: /^Delete core-fra-02/ });
  await review.getByRole("textbox").fill("core-fra-02");
  await answerWith(
    page,
    { method: "POST", path: /^\/api\/v1\/agents\/deletions$/ },
    "no connection",
  );
  const remove = review.getByRole("button", { name: "Delete server" });
  await remove.click();
  await expect(review.getByRole("alert")).toBeVisible();
  await remove.click();
  await expect(serverRow(page, FRA)).toHaveCount(0);
  const [lost] = await answeredBodies<Deletion>(page);
  const [request] = await sent<Deletion>(page, "agentDeletes");
  expect(request.items[0].client_id).toBe(lost.items[0].client_id);
  expect(signatureOf(request.items[0])).not.toBe(signatureOf(lost.items[0]));
});

test("the focus stays in the question and goes back where it came from", async ({
  page,
}) => {
  await openConsole(page, "#/servers");
  await serverRow(page, NYC)
    .getByRole("button", { name: /^Actions for / })
    .focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Suspend…" }).focus();
  await page.keyboard.press("Enter");
  const review = page.getByRole("dialog", { name: /^Suspend/ });
  await expect(review).toBeVisible();
  // It starts in the only field, and Tab goes around without leaving.
  const reason = review.getByLabel("Reason");
  await expect(reason).toBeFocused();
  let steps = 0;
  do {
    await page.keyboard.press("Tab");
    steps += 1;
    expect(
      await review.evaluate((dialog) =>
        dialog.contains(document.activeElement),
      ),
      `Tab ${steps}`,
    ).toBe(true);
  } while (
    steps < 10 &&
    !(await reason.evaluate((field) => field === document.activeElement))
  );
  await expect(reason).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(review).toHaveCount(0);
  await expect(
    serverRow(page, NYC).getByRole("button", { name: /^Actions for / }),
  ).toBeFocused();
  expect(await bulkSuspensions(page)).toHaveLength(0);
});

test("an account that may only look says so instead of failing", async ({
  page,
}) => {
  await openConsole(page, "#/servers", {
    operatorRoleOverride: "operator",
    operatorScopesOverride: ["fleet:read", "backups:read", "jobs:read"],
  });
  await expect(page.getByRole("button", { name: "Add server" })).toHaveCount(0);
  await serverRow(page, SFO)
    .getByRole("button", { name: /^Actions for / })
    .click();
  const remove = page.getByRole("menuitem", { name: "Delete…" });
  await expect(remove).toHaveAttribute("data-disabled", "");
  await expect(remove).toContainText("not change them");
  await page.keyboard.press("Escape");
  await goTo(page, `#/server/${SFO}`);
  await expect(
    page.getByRole("button", { name: "Run command" }),
  ).toHaveAttribute("aria-disabled", "true");
});

function bulkSuspensions(page: Page) {
  return sent<{ bulk?: boolean }>(page, "agentSuspensions").then((requests) =>
    requests.filter((request) => request.bulk),
  );
}

async function fullSnapshots(page: Page): Promise<string[]> {
  return (await readsOf(page, "/api/v1/fleet/snapshot")).filter((query) =>
    query.includes("mode=full"),
  );
}
