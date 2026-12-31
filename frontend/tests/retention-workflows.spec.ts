import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { openAt } from "./support/runHelpers";
import { pageProblems } from "./support/pageChecks";
import { reads, received } from "./support/accessHelpers";

async function select(page: Page, ...domains: string[]) {
  for (const domain of domains)
    await page
      .locator(`[data-row-id="${domain}"]`)
      .getByRole("checkbox")
      .check();
  return page.getByRole("toolbar", { name: "Selection" });
}

test("active settings tab remains visible after permission loading and a width change", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openAt(page, "#/settings/retention");
  const tab = page.locator('.pageHead > .tabs [aria-current="page"]');
  await expect(tab).toHaveText("Retention");
  await expect(tab).toBeInViewport({ ratio: 0.99 });
  await page.setViewportSize({ width: 320, height: 700 });
  await expect(tab).toBeInViewport({ ratio: 0.99 });
});

test("only edited policy fields change when manual cleanup is suspended", async ({
  page,
}) => {
  await openAt(page, "#/settings/retention/job_outputs");
  const sheet = page.getByRole("dialog", { name: "Job output" });
  await sheet.getByText("Advanced", { exact: false }).first().click();
  await sheet.getByLabel("Allow manual cleanup").uncheck();
  await sheet.getByLabel("Policy note").fill("Keep until reconciliation");
  await sheet.getByRole("button", { name: "Save changes" }).click();
  await expect(sheet).toBeHidden();
  expect(await received(page, "historyRetentionPolicies")).toEqual([
    {
      domain: "job_outputs",
      enabled: false,
      notes: "Keep until reconciliation",
      confirmed: true,
    },
  ]);
  await page
    .locator('[data-row-id="job_outputs"]')
    .getByText("Job output", { exact: true })
    .click();
  await expect(sheet.getByLabel("Allow manual cleanup")).not.toBeChecked();
  await expect(sheet.getByLabel("Policy note")).toHaveValue(
    "Keep until reconciliation",
  );
  await expect(sheet).toContainText("cleanup off, with a note");
  await expect(sheet.getByText("Keep until reconciliation")).toHaveCount(0);
  expect(await pageProblems(page)).toEqual([]);
});

test("a server and job export never includes unrelated kinds", async ({
  page,
}) => {
  await openAt(page, "#/settings/retention");
  const bar = await select(page, "audit_logs", "job_outputs");
  await bar.getByRole("button", { name: "Export selected…" }).click();
  const form = page.getByRole("dialog", { name: "Export history" });
  await form.getByText("Limit and filters", { exact: false }).first().click();
  await form.getByLabel("Entries per list").fill("61");
  await form.getByLabel("Server ID").fill("agent-sfo-01");
  const job = "77777777-aaaa-4bbb-8ccc-dddddddddddd";
  await form.getByLabel("Job ID").fill(job);
  await expect(
    form.getByRole("button", { name: "Export 2 kinds" }),
  ).toHaveAttribute("aria-disabled", "true");
  expect(await reads(page, "/api/v1/history/export")).toEqual([]);
  await form.getByRole("button", { name: "Remove these kinds" }).click();
  const download = page.waitForEvent("download");
  await form.getByRole("button", { name: "Export 1 kind" }).click();
  const selected = JSON.parse(
    await readFile(await (await download).path(), "utf8"),
  );
  expect(selected).toMatchObject({
    client_id: "agent-sfo-01",
    job_id: job,
    limit: 61,
    domains: ["job_outputs"],
  });
  expect(Object.keys(selected.data)).toEqual(["job_outputs"]);
});

test("one review, one accepted cleanup and only the changed type is reviewed again", async ({
  page,
}) => {
  await openAt(page, "#/settings/retention");
  await page.evaluate(() => {
    const mock = window.fetch.bind(window);
    let changed = false;
    const commits: { domain: string; preview_hash: string }[] = [];
    Object.assign(window, { __receipts: commits });
    window.fetch = async (input, init) => {
      const path = input instanceof Request ? input.url : String(input);
      if (!path.includes("/history/retention-prune")) return mock(input, init);
      const { domain, dry_run, preview_hash, metadata_only } = JSON.parse(
        String(init?.body),
      );
      const reply = (value: unknown, status = 200) =>
        new Response(JSON.stringify(value), {
          status,
          headers: { "content-type": "application/json" },
        });
      if (!dry_run) {
        commits.push({ domain, preview_hash });
        if (domain === "job_outputs" && !changed) {
          changed = true;
          return reply(
            { error: "history_retention_prune_preview_hash_mismatch" },
            409,
          );
        }
      }
      const count = domain === "job_outputs" ? (changed ? 4 : 6) : 8;
      return reply({
        dry_run,
        metadata_only_requested: metadata_only,
        preview_hash: (domain === "job_outputs"
          ? changed
            ? "b"
            : "a"
          : "c"
        ).repeat(64),
        domains: [
          {
            domain,
            enabled: true,
            metadata_only,
            retention_days: 30,
            cutoff_unix: 1_780_000_000,
            matched_rows: count,
            pruned_rows: dry_run ? 0 : count,
            status: dry_run ? "dry_run" : "pruned",
            object_keys: [],
            object_delete_errors: [],
            object_delete_attempted: false,
          },
        ],
      });
    };
  });
  const bar = await select(
    page,
    "audit_logs",
    "job_outputs",
    "telemetry_rollups",
  );
  await bar.getByRole("button", { name: "Clean up selected…" }).click();
  const form = page.getByRole("dialog", { name: /^Delete/ });
  await expect(form).toContainText("Server metrics");
  await form.getByRole("button", { name: "Delete 14 entries" }).click();
  await expect(form).toContainText("The entries changed");
  await expect(form).toContainText("8 entries deleted");
  expect(await pageProblems(page)).toEqual([]);
  await form.getByRole("button", { name: "Delete 4 entries" }).click();
  await expect(form).toBeHidden();
  const commits = await page.evaluate(
    () =>
      (
        window as unknown as {
          __receipts: { domain: string; preview_hash: string }[];
        }
      ).__receipts,
  );
  expect(commits.filter((item) => item.domain === "audit_logs")).toEqual([
    { domain: "audit_logs", preview_hash: "c".repeat(64) },
  ]);
  expect(
    commits
      .filter((item) => item.domain === "job_outputs")
      .map((item) => item.preview_hash),
  ).toEqual(["a".repeat(64), "b".repeat(64)]);
  expect(commits).toHaveLength(3);
});

test("a retained cleanup receipt can be checked again without deleting anything", async ({
  page,
}) => {
  await openAt(page, "#/settings/retention", {
    auditLogsOverride: [
      {
        id: "aaaaaaa1-3456-4567-9567-000000000001",
        actor_id: null,
        created_at: new Date().toISOString(),
        action: "history_retention.pruned",
        target: "history",
        command_hash: null,
        metadata: {
          result: "partial",
          component: "history-retention-controller",
          origin_kind: "operator_request",
          domains: [
            { domain: "job_outputs", pruned_rows: 83, status: "partial_error" },
          ],
        },
      },
    ],
  });
  await page.getByRole("button", { name: "Cleanup history" }).click();
  const sheet = page.getByRole("dialog", { name: "Cleanup history" });
  await expect(sheet).toContainText("83 entries deleted");
  await sheet.getByRole("button", { name: "Check remaining" }).click();
  await expect(
    page.getByRole("dialog", { name: "Nothing to clean up" }),
  ).toBeVisible();
  const checked = await received<{ domain: string; dry_run: boolean }>(
    page,
    "historyRetentionPrunes",
  );
  expect(checked).toHaveLength(1);
  expect(checked[0]).toMatchObject({ domain: "job_outputs", dry_run: true });
});

test("overflowing tabs stay reachable by name and the extra menu retires when they fit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await openAt(page, "#/jobs");
  const more = page.getByRole("button", { name: "Show all tabs for Jobs" });
  await expect(more).toBeVisible();
  await more.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu", { name: "Jobs" });
  await expect(
    menu.getByRole("menuitem", { name: "Approval", exact: false }),
  ).toContainText("Approvals (1)");
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("End");
  // Roving focus is applied on the next task. Verify the destination
  // before invoking it, including on a touch device with a keyboard.
  await expect(menu.getByRole("menuitem", { name: /^Approvals/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/jobs\/approvals$/);
  const selected = page
    .getByRole("navigation", { name: "Jobs" })
    .locator('[aria-current="page"]');
  await expect(selected).toBeInViewport({ ratio: 0.99 });
  const [tab, button] = await Promise.all([
    selected.boundingBox(),
    more.boundingBox(),
  ]);
  expect(tab!.x + tab!.width).toBeLessThanOrEqual(button!.x + 1);
  // The underline marks the bottom of the touch target. The adjacent menu
  // must not add a dead strip below the tabs when it appears.
  expect(tab!.height).toBeGreaterThanOrEqual(button!.height);
  await more.click();
  await menu.getByRole("menuitem", { name: "In stages" }).click();
  await expect(page).toHaveURL(/#\/jobs\/staged$/);
  await expect(selected).toHaveText("In stages");
  await expect(selected).toBeInViewport({ ratio: 0.99 });
  await page.setViewportSize({ width: 1420, height: 840 });
  await expect(more).toHaveCount(0);
  await expect(selected).toBeInViewport({ ratio: 0.99 });
  await selected.focus();
  await page.setViewportSize({ width: 320, height: 700 });
  await expect(more).toBeVisible();
  await expect(selected).toBeFocused();
  await expect(selected).toBeInViewport({ ratio: 0.99 });
  expect(await pageProblems(page)).toEqual([]);
});
