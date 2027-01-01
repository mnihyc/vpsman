import { expect, test } from "@playwright/test";
import { newRun, withKind, withPreset } from "../src/panels/run/runState";
import { exactServerExpression, parseServerChoice } from "../src/serverChoice";
import { agentsMatchingExpression } from "../src/searchExpression";
import { isLeftOut, setChartExclusion } from "../src/monitoring/ranking";
import {
  fillUnlockDialog,
  rowBox,
  unlockPrivilegeFromTop,
} from "./support/consoleNavigation";
import { installRestoreMock, BACKUP_ID } from "./support/restoreMock";
import { selectServers } from "./support/serverHelpers";
import {
  chooseMetric,
  MONITORED,
  openMonitoring,
} from "./support/monitoringHistoryMock";
import { fleetOf, jobStories, JOB_IDS } from "./support/jobFixtures";
import {
  answerWith,
  chooseServers,
  openAt,
  submittedJobs,
} from "./support/runHelpers";

test("literal IDs stay distinct from patterns and similar IDs", () => {
  const ids = ["edge.a", "node:one"];
  const expression = exactServerExpression(ids);
  const servers = [...ids, "edgexa", "EDGE.A", "node:one2"].map((id) => ({
    ...fleetOf(1)[0],
    id,
  }));
  expect(parseServerChoice(expression)?.servers).toEqual(ids);
  expect(
    agentsMatchingExpression(servers as never, expression).map((s) => s.id),
  ).toEqual(ids);
  expect(
    agentsMatchingExpression(servers as never, "id:edge.a").map((s) => s.id),
  ).toEqual(["edge.a", "EDGE.A"]);
});

test("sharing filtered cards carries only the matching server to the final question", async ({
  page,
}) => {
  await openAt(page, "#/servers/cards");
  const search = page.getByPlaceholder("Name, ID, IP, tag, provider");
  const share = page.getByRole("button", {
    name: "Share these servers on a page for others",
  });
  await search.fill("unknown-site-456");
  await expect(share).toHaveCount(0);
  await search.fill("edge-sfo-01");
  await share.click();
  const sheet = page.getByRole("dialog", { name: "New shared page" });
  await sheet.getByLabel("Name", { exact: true }).fill("One site");
  await sheet.getByRole("button", { name: "Create page" }).click();
  const review = page.getByRole("dialog", { name: "Share One site?" });
  await expect(review).toContainText("1 server");
  await expect(review).toContainText("edge-sfo-01");
  await expect(review).not.toContainText("core-fra-02");
});

test("Run from Servers keeps the checked row through dispatch", async ({
  page,
}) => {
  const servers = fleetOf(2).map((server, i) => ({
    ...server,
    id: i ? "EDGE-A" : "edge-a",
  }));
  await openAt(page, "#/servers", { agentListOverride: servers as never });
  await unlockPrivilegeFromTop(page);
  await selectServers(page, ["edge-a"]);
  await page
    .getByRole("toolbar", { name: "Selection" })
    .getByRole("button", { name: "Run command" })
    .click();
  await page.getByLabel("Command", { exact: true }).fill("uptime");
  await page.getByRole("button", { name: "Review run on 1 server" }).click();
  const review = page.getByRole("dialog", { name: "Run on 1 server?" });
  await expect(review).not.toContainText("fra-edge");
  await review.getByRole("button", { name: "Run on 1 server" }).click();
  await expect.poll(() => submittedJobs(page)).toHaveLength(1);
  expect((await submittedJobs(page))[0]).toMatchObject({
    target_client_ids: ["edge-a"],
    rollout: null,
  });
});

test("ordinary pushes can opt into a canary and open the rollout controls", async ({
  page,
}) => {
  await openAt(page, "#/run/files");
  await unlockPrivilegeFromTop(page);
  await chooseServers(page, "id:*");
  const form = page.getByRole("form", { name: "Files on many servers" });
  await form.getByRole("button", { name: "Send a file", exact: true }).click();
  await form.locator("input[type=file]").setInputFiles({
    name: "app.conf",
    mimeType: "text/plain",
    buffer: Buffer.from("listen=9443\n"),
  });
  await form
    .getByLabel("Save it as", { exact: true })
    .fill("/srv/app/app.conf");
  await form.getByRole("button", { name: "In stages" }).click();
  await form
    .getByLabel("First server", { exact: true })
    .selectOption("agent-sfo-01");
  await form.getByLabel("Then at a time").fill("1");
  await form.locator("footer button[type=submit]").click();
  const question = page.getByRole("dialog", {
    name: "Send app.conf to 3 servers?",
  });
  await expect(question).toContainText("then waits for you");
  await question
    .getByRole("button", { name: "Send app.conf to 3 servers" })
    .click();
  await expect(page).toHaveURL(/#\/job\//);
  expect((await submittedJobs(page))[0]).toMatchObject({
    command: "file_push",
    rollout: {
      canary_client_ids: ["agent-sfo-01"],
      pause_after_canary: true,
      batch_size: 1,
    },
  });
  await expect(
    page.getByRole("button", { name: "Continue", exact: true }),
  ).toBeVisible();
});

test("distinct JSON output can be searched and compared across a fleet", async ({
  page,
}) => {
  const fleet = fleetOf(16),
    data = jobStories(fleet.map((s) => s.id)),
    id = JOB_IDS.mixed;
  data.jobsOverride.find((x) => x.id === id)!.status = "completed";
  const targets = data.jobTargetsOverride[id].map((t) => ({
    ...t,
    exit_code: 0,
    status: "completed" as const,
    message: "completed",
  }));
  data.jobTargetsOverride[id] = targets;
  data.jobOutputsOverride[id] = targets.map((t, i) => ({
    client_id: t.client_id,
    created_at: t.completed_at!,
    job_id: id,
    seq: 1,
    stream: "stdout",
    exit_code: 0,
    done: true,
    data_base64: Buffer.from(
      JSON.stringify({ version: "r" + (i + 1), quota: 200 + i }),
    ).toString("base64"),
  }));
  await openAt(page, "#/job/" + id, {
    agentListOverride: fleet as never,
    ...data,
  });
  await expect(page.getByText("16 different outputs")).toBeVisible();
  await page.getByLabel("Find a server or output").fill("r15");
  const visible = page.getByRole("group", { name: "Results by server" });
  await expect(visible).toContainText("r15");
  await expect(visible.locator("[data-server]")).toHaveCount(1);
  await page.getByRole("button", { exact: true, name: "Table" }).click();
  const table = page.getByRole("group", { name: "Job results data grid" });
  await expect(table.locator("[data-row-id]")).toHaveCount(1);
  await expect(table).toContainText("r15");
  await page
    .getByPlaceholder("Server, status, exit code, reason or output")
    .fill("");
  await expect(table).toContainText("r16");
  await page.getByRole("button", { name: "Load all output" }).click();
  await expect(
    page.getByRole("button", { name: "Refresh output" }),
  ).toBeVisible();
  await expect(table).toContainText("r15");
});

test("a restore draft can be saved on its source without copying or replacing", async ({
  page,
}) => {
  const mock = await installRestoreMock(page);
  await page.goto("/#/backups/restore/" + BACKUP_ID);
  const sheet = page.getByRole("dialog", { name: /Restore edge-sfo-01/ });
  await sheet.getByLabel("Draft note").fill("備".repeat(342));
  await expect(
    sheet.getByRole("button", { name: "Save restore draft" }),
  ).toBeDisabled();
  await sheet.getByLabel("Draft note").fill("Rehearse on Sunday");
  // The gateway in front of the API gives up; the API may have saved it.
  await answerWith(
    page,
    { method: "POST", path: /\/restore-plans$/ },
    { body: "<html>502</html>", status: 502 },
  );
  await sheet.getByRole("button", { name: "Save restore draft" }).click();
  await fillUnlockDialog(page);
  await expect(sheet).toContainText("the draft may have been saved");
  await sheet.getByRole("button", { name: "Save restore draft" }).click();
  await expect(page).toHaveURL(/#\/backups\/restore\/prepared$/);
  await page.getByText("Rehearse on Sunday").click();
  await expect(page).toHaveURL(
    new RegExp("/prepared/" + mock.plans[0].id + "$"),
  );
  await expect(sheet).toContainText("Rehearse on Sunday");
  expect(mock.planRequests).toHaveLength(1);
  expect(mock.linkRequests).toHaveLength(0);
  expect(mock.jobs).toHaveLength(0);
  expect(mock.servers.requests).toHaveLength(0);
});

test("chart inclusion keeps the rule covering every other server", () => {
  const [a, b] = fleetOf(2).map((server, i) => ({
    ...server,
    id: i ? "node-10" : "node-1",
  })) as never as import("../src/types").AgentView[];
  const one = setChartExclusion(a, [], true);
  expect(isLeftOut(a, one)).toBe(true);
  expect(isLeftOut(b, one)).toBe(false);
  const exception = setChartExclusion(b, ["id:node-1"], false);
  expect(exception).toEqual(["id:node-1", "keep:node-10"]);
  expect(isLeftOut(a, exception)).toBe(true);
  expect(isLeftOut(b, exception)).toBe(false);
  expect(setChartExclusion(b, exception, true)).toEqual(["id:node-1"]);
});

test("twelve resource lines are drawn and one exclusion affects one row", async ({
  page,
}) => {
  const servers = Array.from({ length: 12 }, (_, i) => ({
    ...MONITORED[0],
    name: "Node " + (i + 1),
    id: "node-" + (i + 1),
    cpu: (92 - i * 3) / 100,
  }));
  await openMonitoring(page, "#/monitoring", { servers });
  const shown = page.getByLabel("Servers in the chart", { exact: true });
  await shown.selectOption("12");
  await expect(page.locator(".monSwatch[style]")).toHaveCount(12);
  // Metrics that are added up have a number of their own.
  await chooseMetric(page, "Network");
  await page.getByRole("button", { name: "By server" }).click();
  await expect(shown).toHaveValue("8");
  await chooseMetric(page, "CPU");
  await expect(shown).toHaveValue("12");
  await page
    .locator(".monRow")
    .filter({ hasText: /^Node 1 / })
    .getByRole("button", { name: /^Options for/ })
    .click();
  await page.getByRole("menuitem", { name: /^Leave out of charts/ }).click();
  await expect(
    page.locator(".monRow").filter({ hasText: "Left out of charts" }),
  ).toHaveCount(1);
});

test("an operations bookmark retains the provider and time range in the export", async ({
  page,
}) => {
  await openAt(
    page,
    "?dashboard=fleet_operations&window=7d&scope_kind=provider&scope_value=alpha&group_by=providers#/observability/dashboards",
  );
  const sheet = page.getByRole("dialog", { name: "Fleet snapshot" });
  await expect(
    sheet.getByRole("table", { name: "Group health" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/window=7d/);
  const [exported] = await Promise.all([
    page.waitForEvent("download"),
    sheet.getByRole("button", { name: "Export JSON" }).click(),
  ]);
  const { readFile } = await import("node:fs/promises");
  const snapshot = JSON.parse(await readFile(await exported.path(), "utf8"));
  expect(snapshot.scope.value).toContain("alpha");
  expect(snapshot.window).toBe("7d");
  expect(snapshot.operations).toHaveProperty("running_jobs");
});

test("old investigation bookmarks open the combined lists", async ({
  page,
}) => {
  await openAt(page, "#/jobs/artifacts");
  const artifacts = page.getByRole("group", {
    name: "Job artifacts data grid",
  });
  await expect(artifacts).toContainText("vpsman-agent");
  await expect(artifacts).toContainText("payload.bin");
  await page.goto("/#/audit/sessions");
  const sessions = page.getByRole("group", {
    name: "Terminal session evidence data grid",
  });
  await expect(sessions).toContainText("edge-sfo-01");
  await sessions
    .getByPlaceholder(/Server, operator/)
    .fill("61616161-2222-4333-8444-555555555555");
  await expect(sessions.locator("[data-row-id]")).toHaveCount(1);
  await sessions.locator("[data-row-id]").first().click();
  const link = page.getByRole("link", { name: "Open terminal" });
  await expect(link).toHaveAttribute(
    "href",
    /#\/remote\/terminal\/agent-sfo-01\/61616161-/,
  );
  await link.click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (
          window as unknown as { __vpsmanFetchRequests: { url: string }[] }
        ).__vpsmanFetchRequests.some((r) =>
          r.url.includes(
            "/terminal-sessions/agent-sfo-01/61616161-2222-4333-8444-555555555555/replay",
          ),
        ),
      ),
    )
    .toBe(true);
  await page.goto(
    "/#/remote/terminal/agent-sfo-01/91919191-2222-4333-8444-555555555555",
  );
  await expect(
    page.getByText("This terminal is no longer available."),
  ).toBeVisible();
});

test("changing the speed of a staged send cannot silently start a simultaneous transfer", async ({
  page,
}) => {
  await openAt(page, "#/run/files");
  await chooseServers(page, "id:*");
  const form = page.getByRole("form", { name: "Files on many servers" });
  await form.getByRole("button", { name: "Send a file", exact: true }).click();
  await form.locator("input[type=file]").setInputFiles({
    name: "app.conf",
    mimeType: "text/plain",
    buffer: Buffer.from("listen=9443\n"),
  });
  await form
    .getByLabel("Save it as", { exact: true })
    .fill("/srv/app/app.conf");
  await form.getByRole("button", { name: "In stages" }).click();
  await form.getByLabel("Speed limit").fill("5");
  await expect(
    form.getByRole("button", { name: /^Review change/ }),
  ).toBeDisabled();
  await form.getByRole("button", { name: "Use all at once" }).click();
  await expect(
    form.getByRole("button", { name: /^Review change/ }),
  ).toBeEnabled();
  expect(await submittedJobs(page)).toHaveLength(0);
});

test("a new job starts with no rollout while a chosen or repeated one is kept", () => {
  const previous = newRun();
  previous.staged = true;
  previous.stages = { ...previous.stages, firstServer: "sfo" };
  const fresh = { requestId: "run", mode: "shell" as const };
  const next = withPreset(previous, fresh).state;
  expect(next?.staged).toBe(false);
  expect(next?.stages.firstServer).toBe("");
  // Another kind for the same draft: the order was chosen for these servers.
  expect(withKind(previous, "script")).toMatchObject({
    staged: true,
    stages: previous.stages,
  });
  expect(
    withPreset(previous, {
      ...fresh,
      stages: true,
      stageOptions: previous.stages,
    }).state,
  ).toMatchObject({ staged: true, stages: previous.stages });
});

test("registered-only policy blocks an unpinned rollback without blocking updates", async ({
  page,
}) => {
  await openAt(page, "#/automation/agent-updates", {
    requireRegisteredUpdates: true,
  });
  const grid = page.getByRole("group", { name: "Agent versions data grid" });
  await rowBox(grid, "agent-sfo-01").check();
  const toolbar = page.getByRole("toolbar", { name: "Selection" });
  await expect(
    toolbar.getByRole("button", { name: /Roll back/ }),
  ).toBeDisabled();
  await expect(
    toolbar.getByRole("button", { name: "Update agent" }),
  ).toBeEnabled();
});

test("Share in the header follows the checked servers after the search changes", async ({
  page,
}) => {
  await openAt(page, "#/servers");
  await selectServers(page, ["agent-sfo-01"]);
  const search = page.getByPlaceholder("Name, ID, IP, tag, provider");
  await search.fill("core-fra-02");
  await expect(page.getByText("1 outside this search")).toBeVisible();
  await page
    .getByRole("button", { name: /^Share .*on a page for others$/ })
    .click();
  const sheet = page.getByRole("dialog", { name: "New shared page" });
  await sheet.getByLabel("Name", { exact: true }).fill("Only checked");
  await sheet.getByRole("button", { name: "Create page" }).click();
  const review = page.getByRole("dialog", { name: "Share Only checked?" });
  await expect(review).toContainText("edge-sfo-01");
  await expect(review).not.toContainText("core-fra-02");
  await expect(review).not.toContainText("backup-nyc-03");
});

test("checking even the whole server list gives Share fixed members", async ({
  page,
}) => {
  await openAt(page, "#/servers/cards");
  await selectServers(page, ["agent-sfo-01"]);
  await page.getByRole("button", { name: "Select all 3" }).click();
  await page
    .getByRole("button", { name: /^Share .*on a page for others$/ })
    .click();
  const sheet = page.getByRole("dialog", { name: "New shared page" });
  await expect(sheet).toContainText("edge-sfo-01");
  await expect(sheet).toContainText("core-fra-02");
  await expect(sheet).toContainText("backup-nyc-03");
  await expect(sheet).not.toContainText("All servers");
});

test("All servers has a direct agent update for one row or several", async ({
  page,
}) => {
  await openAt(page, "#/servers");
  await unlockPrivilegeFromTop(page);
  const bar = page.getByRole("toolbar", { name: "Selection" });
  await selectServers(page, ["agent-sfo-01"]);
  await expect(bar.getByRole("button", { name: "Update agent" })).toBeVisible();
  await selectServers(page, ["agent-fra-02"]);
  await bar.getByRole("button", { name: "Update agents" }).click();
  const review = page.getByRole("dialog", {
    name: "Update the agent on 2 servers?",
  });
  await expect(review).toContainText("All at once");
  await expect(
    review.getByRole("button", { name: "Set up stages" }),
  ).toBeVisible();
  await expect(
    review.getByRole("button", { name: "Update options" }),
  ).toBeVisible();
  await expect(review).not.toContainText("backup-nyc-03");
  await review
    .getByRole("button", { name: "Update the agent on 2 servers" })
    .click();
  await expect.poll(() => submittedJobs(page)).toHaveLength(1);
  const [job] = await submittedJobs(page);
  expect(job).toMatchObject({
    command: "agent_update_check",
    operation: { activate: true, restart_agent: true },
    rollout: null,
  });
  expect(job.target_client_ids.slice().sort()).toEqual([
    "agent-fra-02",
    "agent-sfo-01",
  ]);
});
