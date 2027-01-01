import { test, expect, type Page } from "@playwright/test";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import { terminalSessions } from "./support/jobSessionFixtures";
import { openAt, postedBodies, recordPosts } from "./support/runHelpers";
import { pageProblems } from "./support/pageChecks";

async function openOlderInventory(page: Page) {
  await installConsoleApiMock(page, { storedAuthSession: true });
  // The searchable inventory is intact. Ordinary list reads have already
  // moved on to newer records. Follow the links as the operator would.
  await page.addInitScript(() => {
    const inner = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        location.href,
      );
      const path = url.pathname;
      if (
        /^\/api\/v1\/(backups|agent-update-releases|file-transfer-sources)$/.test(
          path,
        ) &&
        (!init?.method || init.method === "GET")
      )
        return new Response("[]", {
          headers: { "content-type": "application/json" },
        });
      return inner(input, init);
    };
  });
  await page.goto("/#/jobs/artifacts");
  await expect(
    page.getByRole("group", { name: "Job artifacts data grid" }),
  ).toContainText("payload.bin");
}

for (const [kind, action, name] of [
  ["Agent", "Open build", /vpsman-agent 0.1.0/],
  ["Saved file", "Open saved file", "Saved files"],
  ["Backup", "Open backup", /^Backup of edge-sfo-01/],
  ["Backup", "Restore", /^Restore edge-sfo-01/],
] as const) {
  test(`older ${kind} reaches ${action} without a recent-list match`, async ({
    page,
  }) => {
    await openOlderInventory(page);
    await page.getByLabel("Kind", { exact: true }).selectOption(kind);
    const grid = page.getByRole("group", { name: "Job artifacts data grid" });
    const rows = grid.locator("[data-row-id]");
    await expect(rows).toHaveCount(1);
    await rows.first().click();
    const sheet = page.getByRole("dialog", { name: "Artifact", exact: true });
    await expect(sheet).toContainText("SHA-256");
    expect(await pageProblems(page)).toEqual([]);
    await sheet.getByRole("link", { name: action, exact: true }).click();
    const item = page.getByRole("dialog", { name });
    await expect(item).toBeVisible();
    if (kind === "Saved file") await expect(item).toContainText("payload.bin");
    if (action === "Open backup")
      await expect(
        item.getByRole("button", { name: /Download/ }).first(),
      ).toBeVisible();
    expect(await pageProblems(page)).toEqual([]);
  });
}

test("paths, checksums and IDs of several artifacts are copied at once", async ({
  context,
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the actions do not depend on the width");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openAt(page, "#/jobs/artifacts");
  const boxes = page
    .getByRole("group", { name: "Job artifacts data grid" })
    .locator("[data-row-id] input[type=checkbox]");
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  const bar = page.getByRole("toolbar", { name: "Selection" });
  for (const [name, line] of [
    ["Copy paths in storage", /\S\/\S/],
    ["Copy SHA-256", /^[0-9a-f]{64}$/],
    ["Copy IDs", /^\S+$/],
  ] as const) {
    await bar.getByRole("button", { name }).click();
    await expect
      .poll(async () =>
        (await page.evaluate(() => navigator.clipboard.readText()))
          .split("\n")
          .filter((text) => line.test(text)),
      )
      .toHaveLength(2);
  }
});

test("the artifact grid follows the release registry permission independently", async ({
  page,
}) => {
  await openAt(page, "#/jobs/artifacts", {
    operatorRoleOverride: "viewer",
    operatorScopesOverride: ["fleet:read", "config:read"],
  });
  const grid = page.getByRole("group", { name: "Job artifacts data grid" });
  await expect(grid).toContainText("vpsman-agent");
  await expect(grid).not.toContainText("payload.bin");
  await expect(
    page.getByLabel("Kind", { exact: true }).locator("option"),
  ).toHaveText(["Any", "Agent", "Rollback"]);
});

test("old sessions have exact dispatch evidence with IP restricted to administrators", async ({
  page,
}) => {
  const session = terminalSessions[0];
  const opening = "ab777777-1234-4890-8acd-deadbeef0001";
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.addInitScript(
    ({ session, opening }) => {
      const inner = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = new URL(
          input instanceof Request ? input.url : String(input),
          location.href,
        );
        if (url.pathname === "/api/v1/terminal-sessions/search") {
          return new Response(
            JSON.stringify({
              total: 1,
              fields: [],
              rows: [
                {
                  session: {
                    ...session,
                    close_reason: "gateway_disconnected_timeout",
                    last_status: "closed",
                    output_dropped_bytes: null,
                    state: "closed",
                  },
                  actor: "night-operator",
                  events: 1,
                  opening_id: opening,
                  sign_in_at: "2026-05-30T12:00:00Z",
                  remote_ip: "192.0.2.19",
                  login_id: "session-history",
                },
              ],
            }),
            { headers: { "content-type": "application/json" } },
          );
        }
        if (url.pathname === "/api/v1/jobs/" + session.job_id + "/audit") {
          return new Response(
            JSON.stringify([
              {
                id: opening,
                actor_id: null,
                action: "job.dispatch_requested",
                target: "api:/api/v1/jobs",
                command_hash: null,
                created_at: "2026-05-30T12:05:00Z",
                metadata: {
                  job_id: session.job_id,
                  command_type: "terminal_open",
                  result: "requested",
                  operator_username: "night-operator",
                },
              },
            ]),
            { headers: { "content-type": "application/json" } },
          );
        }
        return inner(input, init);
      };
    },
    { session, opening },
  );
  await page.goto("/#/audit/sessions");
  const grid = page.getByRole("group", {
    name: "Terminal session evidence data grid",
  });
  await expect(grid).toContainText("night-operator");
  await recordPosts(page, /terminal-sessions\/search$/);
  await grid
    .getByPlaceholder(/Server, operator/)
    .fill("opened >= now-7d && actor = night-operator");
  await expect
    .poll(() => postedBodies(page))
    .toEqual([
      expect.objectContaining({
        q: expect.stringContaining("actor = night-operator"),
      }),
    ]);
  await grid.locator("[data-row-id]").first().click();
  const sheet = page.getByRole("dialog", { name: "Terminal session" });
  await expect(sheet).toContainText("192.0.2.19");
  await expect(sheet).toContainText("Unknown");
  await expect(sheet).toContainText(
    "Closed because the server was offline for too long.",
  );
  await expect(
    sheet.getByRole("link", { name: "View dispatch" }),
  ).toHaveAttribute("href", new RegExp(opening));
  await expect(
    sheet.getByRole("link", { name: "Open terminal" }),
  ).toHaveAttribute(
    "href",
    new RegExp(session.client_id + "/" + session.session_id),
  );
  expect(await pageProblems(page)).toEqual([]);
});

test("a failed saved file lookup can be retried without losing the artifact ID", async ({
  page,
}) => {
  await installConsoleApiMock(page, { storedAuthSession: true });
  await page.addInitScript(() => {
    const inner = window.fetch.bind(window);
    let fail = true;
    window.fetch = async (input, init) => {
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        location.href,
      );
      if (url.pathname === "/api/v1/file-transfer-sources") {
        return new Response("[]", {
          headers: { "content-type": "application/json" },
        });
      }
      if (fail && url.pathname.startsWith("/api/v1/file-transfer-sources/")) {
        fail = false;
        return new Response(
          JSON.stringify({
            error: "source_lookup_refused",
            message: "File information is unavailable.",
          }),
          {
            status: 409,
            headers: { "content-type": "application/json" },
          },
        );
      }
      return inner(input, init);
    };
  });
  await page.goto("/#/jobs/artifacts");
  await page
    .locator("[data-row-id]")
    .filter({ hasText: "payload.bin" })
    .click();
  await page.getByRole("link", { name: "Open saved file" }).click();
  const sheet = page.getByRole("dialog", { name: "Saved files" });
  await expect(sheet).toContainText("File information is unavailable");
  await expect(sheet).not.toContainText("No saved files");
  await sheet.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(sheet).toContainText("payload.bin");
});

test("session evidence requires both read permissions", async ({ page }) => {
  await openAt(page, "#/activity/sessions", {
    operatorRoleOverride: "viewer",
    operatorScopesOverride: ["fleet:read", "audit:read"],
  });
  await expect(
    page.getByText("Your account may not read terminal recordings"),
  ).toBeVisible();
  const reads = await page.evaluate(
    () =>
      (window as unknown as { __vpsmanFetchRequests: { url: string }[] })
        .__vpsmanFetchRequests,
  );
  expect(
    reads.some(({ url }) => url.includes("terminal-sessions/search")),
  ).toBe(false);
});

test("finding activity from a terminal keeps the exact server and session", async ({
  page,
}) => {
  const session = terminalSessions[0];
  const audits = [session.client_id, "agent-fra-02"].map((client_id, i) => ({
    id: "shared-session-" + i,
    actor_id: null,
    created_at: "2026-06-02T10:00:00Z",
    action: "terminal.input",
    target: `terminal:${client_id}:${session.session_id}`,
    command_hash: null,
    metadata: {
      client_id,
      terminal_session_id: session.session_id,
      job_id: i ? terminalSessions[1].job_id : session.job_id,
    },
  }));
  await openAt(page, "#/activity/sessions", { auditLogsOverride: audits });
  const grid = page.getByRole("group", {
    name: "Terminal session evidence data grid",
  });
  await grid
    .locator("[data-row-id]")
    .filter({ hasText: "edge-sfo" })
    .first()
    .click();
  await page.getByRole("link", { name: "Find activity" }).click();
  const entry = page.getByRole("link", { name: /^Terminal on edge-sfo/ });
  await expect(entry).toBeVisible();
  await expect(
    page.getByRole("link", { name: /^Terminal on core-fra/ }),
  ).toHaveCount(0);
  await entry.click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).not.toContainText("core-fra");
  await expect(
    sheet.getByRole("link", { name: "Open terminal" }),
  ).toHaveAttribute(
    "href",
    new RegExp(`/terminal/${session.client_id}/${session.session_id}$`),
  );
});
