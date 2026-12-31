import { expect, test, type Page } from "@playwright/test";
import {
  changeAnswer,
  confirmAndUnlock,
  openConsoleAt,
  sent,
} from "./support/configActions";
import { answerWith } from "./support/runHelpers";
import { pageProblems } from "./support/pageChecks";
import {
  activation,
  consoleBuild,
  deploymentCheck,
  updateCommand,
} from "../src/panels/settings/deployment";
import { isReleaseTag } from "../src/releaseTag";

const path = "#/settings/control-plane";
const FILE = "/api/v1/admin/suite-config";
const setting = (page: Page, name: string) =>
  page.getByLabel(name, { exact: true });
const review = (page: Page) =>
  page.getByRole("button", { name: "Review changes" });
const sheet = (page: Page) => page.getByRole("dialog", { name: "Deployment" });
const db = "Database connections of the API";

test("the settings receipt keeps exactly the affected services through the deployment drawer", async ({
  page,
}) => {
  await openConsoleAt(page, path);
  await setting(page, db).fill("45");
  await setting(page, "Database connections of the worker").fill("10");
  await review(page).click();
  const dialog = page.getByRole("dialog", { name: /^Change 2 settings/ });
  await expect(dialog).toContainText("the API and the worker");
  await confirmAndUnlock(page, dialog, "Change 2 settings");
  const command = "./update.sh restart api worker";
  const copy = page.getByRole("button", { name: /Copy restart command/ });
  await expect(copy).toContainText(command);
  const [request] = await sent<{ expected_revision: string }>(
    page,
    "suiteConfigs",
  );
  expect(request.expected_revision).toBe("1".padStart(64, "0"));
  await page.getByRole("button", { name: "Check deployment" }).click();
  await expect(sheet(page)).toContainText(command);
  await expect(sheet(page)).toContainText("Changed since the API started");
  await expect(
    sheet(page).getByRole("link", { name: "Agent updates" }),
  ).toHaveAttribute("href", "#/automation/agent-updates");
  expect(await pageProblems(page)).toEqual([]);
  await sheet(page).getByRole("button", { name: "Close" }).click();
  await expect(copy).toContainText(command);
  await setting(page, "Servers worked on at once").fill("80");
  await review(page).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Change 1 setting" })
    .click();
  await expect(copy).toContainText(command);
});

test("environment-managed API values need an environment change", async ({
  page,
}) => {
  await openConsoleAt(page, path, {}, () =>
    changeAnswer(page, FILE, {
      change: {
        api_environment: {
          "capacity.api_db_pool": "VPSMAN_API_DB_MAX_CONNECTIONS",
        },
      },
    }),
  );
  await setting(page, db).fill("48");
  await review(page).click();
  const dialog = page.getByRole("dialog", { name: /^Change 1 setting/ });
  await expect(dialog).toContainText("VPSMAN_API_DB_MAX_CONNECTIONS");
  await expect(dialog).not.toContainText("Takes effect after a restart");
  await confirmAndUnlock(page, dialog, "Change 1 setting");
  await expect(
    page.getByText("Saved. Check environment overrides"),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Copy restart command/ }),
  ).toHaveCount(0);
});

test("a host edit after the last read keeps the draft for comparison", async ({
  page,
}) => {
  await openConsoleAt(page, path);
  await setting(page, db).fill("42");
  await review(page).click();
  const dialog = page.getByRole("dialog", { name: /^Change 1 setting/ });
  await expect(dialog).toBeVisible();
  await page.evaluate((file) => {
    const send = window.fetch.bind(window);
    let first = true;
    window.fetch = async (input, init) => {
      if (first && String(input).endsWith(file) && init?.method === "PUT") {
        first = false;
        const { revision, toml } = await (await send(file)).json();
        await send(file, {
          method: "PUT",
          body: JSON.stringify({
            expected_revision: revision,
            toml: toml.replace("tick_secs = 30", "tick_secs = 44"),
          }),
        });
      }
      return send(input, init);
    };
  }, FILE);
  await confirmAndUnlock(page, dialog, "Change 1 setting");
  await expect(dialog).toContainText("Somebody else changed the file");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(setting(page, db)).toHaveValue("42");
  await page.getByRole("button", { name: "Put my changes into it" }).click();
  await review(page).click();
  await dialog.getByRole("button", { name: "Change 1 setting" }).click();
  await expect(dialog).toHaveCount(0);
  const content = await page.evaluate(
    async (file) => (await (await fetch(file)).json()).toml,
    FILE,
  );
  expect(content).toContain("api_db_pool = 42");
  expect(content).toContain("tick_secs = 44");
});

test("a mixed deployment, a stale tab and safe exact release commands are distinct", async ({
  page,
}) => {
  await openConsoleAt(page, path);
  await answerWith(
    page,
    { method: "GET", path: /^\/build-info\.json$/ },
    {
      status: 200,
      body: {
        component: "frontend",
        build_number: "200002",
        release_tag: "v9.8.8",
      },
    },
  );
  await page.getByRole("button", { name: "Deployment", exact: true }).click();
  const deployment = sheet(page);
  await expect(deployment).toContainText("Different release tags");
  await expect(deployment).toContainText(
    "This tab has an older or different console",
  );
  await deployment.getByText("Prepare a release command").click();
  const tag = deployment.getByLabel("Release tag", { exact: true });
  await tag.fill("v1.2.3-rc.3");
  await expect(deployment).toContainText("./update.sh v1.2.3-rc.3");
  expect(await pageProblems(page)).toEqual([]);
  await tag.fill("v1.2.3 invalid");
  await expect(
    deployment.getByRole("button", { name: "Copy release command" }),
  ).toHaveCount(0);
  await deployment.getByRole("button", { name: "Latest" }).click();
  await expect(deployment).toContainText("./update.sh latest");
  await deployment.getByRole("button", { name: "Roll back" }).click();
  await expect(deployment).toContainText("./update.sh rollback");
  expect(await sent(page, "suiteConfigs")).toHaveLength(0);
});
test("release comparisons use tags across components and builds within a component", () => {
  const tab = { release_tag: "v1.2.3", build_number: "3" };
  const api = { release_tag: "v1.2.3", version: "1.2.3", build_number: 900 };
  expect(deploymentCheck(api, tab, tab)).toMatchObject({
    match: true,
    drift: false,
    oldTab: false,
  });
  expect(deploymentCheck(api, null, tab)).toMatchObject({
    match: false,
    drift: false,
    oldTab: false,
  });
  expect(
    deploymentCheck(api, { ...tab, build_number: "4" }, tab),
  ).toMatchObject({ match: true, oldTab: true });
  expect(consoleBuild({ component: "server", ...tab })).toBeNull();
  for (const bad of [
    "v01.0.0",
    "v1.2.3-00",
    "1.2.3",
    "v1.2.3-rc.1 extra",
    "v1.2.3\necho",
  ]) {
    expect(isReleaseTag(bad)).toBe(false);
    expect(updateCommand(bad)).toBeNull();
  }
  const steps = activation(
    ["api.bind", "gateway.bind", "database.postgres_url"],
    new Map([
      ["API", ["api.bind", "database.postgres_url"]],
      ["gateway", ["gateway.bind"]],
      ["worker", ["database.postgres_url"]],
    ]),
    null,
  );
  expect(steps.command).toBeNull();
  expect(steps.bundled).toHaveLength(3);
  expect(steps.custom.size).toBe(3);
});
