import { test, expect, type Page } from "@playwright/test";
import { openConsoleAt, goTo } from "./support/configActions";

const updates = "#/automation/agent-updates/releases";
const files = "#/settings/maintenance/files";
const jobs = "/api/v1/server-jobs";
const releases = "/api/v1/agent-update-releases";
const lastID = "00000000-0000-4000-8000-000000001001";

/** Newest-first visits miss the only release that can be rolled back and
 * the only job the worker has yet to claim. */
async function inventory(page: Page) {
  await page.addInitScript(
    ({ jobs, releases, lastID }) => {
      const send = window.fetch.bind(window);
      const visits: string[] = [];
      Object.assign(window, { visits });
      let canceled = false;
      window.fetch = async (input, init) => {
        const url = new URL(
          input instanceof Request ? input.url : String(input),
          location.origin,
        );
        const { pathname, searchParams } = url;
        const cancel = pathname === jobs + "/" + lastID + "/cancel";
        if (pathname !== jobs && pathname !== releases && !cancel)
          return send(input, init);
        visits.push(pathname + url.search);
        if (cancel) canceled = true;
        const records = Array.from({ length: 1001 }, (_, i) => {
          const id =
            "00000000-0000-4000-8000-" + String(i + 1).padStart(12, "0");
          const created_at = new Date(
            Date.UTC(2026, 0, 1) - i * 60000,
          ).toISOString();
          const older = id === lastID;
          return pathname === releases
            ? {
                id,
                actor_id: null,
                created_at,
                name: "agent",
                channel: "stable",
                version: older ? "0.2.0" : "1.0." + i,
                artifact_sha256_hex: "a".repeat(64),
                artifact_url_sha256_hex: "b".repeat(64),
                size_bytes: 1024,
                status: "published_external",
                notes: null,
                rollback_artifact_sha256_hex: older ? "f".repeat(64) : null,
                rollback_artifact_url_sha256_hex: older ? "e".repeat(64) : null,
                rollback_size_bytes: older ? 1024 : null,
              }
            : {
                id,
                created_at,
                created_by: null,
                job_type: "artifact_cleanup",
                matched_count: 7,
                matched_bytes: 4200,
                deleted_bytes: 0,
                deleted_count: 0,
                status: older
                  ? canceled
                    ? "canceled"
                    : "queued"
                  : "completed",
                metadata: { domains: ["job_output"] },
                canceled_at:
                  older && canceled ? new Date().toISOString() : null,
                completed_at: older ? null : created_at,
                started_at: older ? null : created_at,
                error: null,
                expression: older
                  ? 'artifact.client_id = "older-host"'
                  : "artifact.size_bytes > 0",
                preview_hash: "5".repeat(64),
              };
        });
        if (cancel) return Response.json(records.at(-1));
        const after = searchParams.get("after_id") ?? "";
        return Response.json(
          records
            .filter((r) => r.id > after)
            .slice(0, Number(searchParams.get("limit")) || 100),
        );
      };
    },
    { jobs, releases, lastID },
  );
}

test("search older builds and use the registered rollback digest in Run", async ({
  page,
}) => {
  await openConsoleAt(page, updates, { requireRegisteredUpdates: true }, () =>
    inventory(page),
  );
  const grid = page.getByRole("group", { name: "Registered builds data grid" });
  await expect(page.getByText(/1001 registered builds/)).toBeVisible();
  await grid
    .getByPlaceholder("Filter by version, channel or SHA-256")
    .fill("0.2.0");
  await grid.getByRole("link", { name: "agent 0.2.0" }).click();
  await page.getByRole("button", { name: "Use on servers" }).click();
  await page
    .getByRole("menuitem", { name: /Roll servers back from it/ })
    .click();
  const run = page.getByRole("form", { name: "Run" });
  await expect(run.getByLabel(/SHA-256/)).toHaveValue("f".repeat(64));
  await expect(
    run.getByLabel("Use the rollback file registered with"),
  ).toHaveValue(lastID);
});

test("cancel an older queue entry by condition without waiting for the worker", async ({
  page,
}) => {
  await openConsoleAt(page, files, {}, () => inventory(page));
  const grid = page.getByRole("group", { name: "Earlier clean-ups data grid" });
  await grid
    .getByPlaceholder("Filter by ID, state, file type or condition")
    .fill("older-host");
  const row = grid.locator("[data-row-id='" + lastID + "']");
  await expect(row).toContainText("7 files to check");
  await row.getByRole("button").last().click();
  await page.getByRole("menuitem", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Cancel clean-up" }).click();
  await expect(row).toContainText("Nothing deleted");
  expect(
    await page.evaluate(
      () => (window as unknown as { visits: string[] }).visits,
    ),
  ).toContain(jobs + "/" + lastID + "/cancel");
});

test("a job issuer without a registry grant never attempts to read it", async ({
  page,
}) => {
  await openConsoleAt(
    page,
    updates,
    { operatorScopesOverride: ["jobs:write", "fleet:read"] },
    () => inventory(page),
  );
  await expect(page.getByRole("main")).toContainText(
    "Your account may not read registered builds",
  );
  await goTo(page, "#/automation/agent-updates");
  await expect(
    page.getByRole("button", { name: /Update agents \(/ }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as unknown as { visits: string[] }).visits,
    ),
  ).toEqual([]);
});
