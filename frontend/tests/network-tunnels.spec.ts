import { expect, test } from "@playwright/test";
import {
  GRE,
  SFO,
  WATCHED,
  button,
  choice,
  chooseForRow,
  chooseForSelection,
  chooseOnPage,
  dialog,
  expectRows,
  grid,
  openFromSidebar,
  openRowMenu,
  quickAction,
  row,
  searchBox,
  searchFor,
  selectRows,
  selectionBar,
} from "./support/networkHelpers";
import { answerWith, holdRequests } from "./support/runHelpers";
import { goTo, openConsole, sent, toast, visit } from "./support/serverHelpers";

/** The list of tunnels, the page of one, and everything that changes them. */

const revisions = (...plans: Array<typeof GRE>) =>
  plans.map(({ id, revision }) => ({
    expected_revision: revision,
    plan_id: id,
  }));

test.beforeEach(({ isMobile }) => {
  test.skip(isMobile, "the same requests on every width");
});

test("the list puts problems first, counts them, and opens a tunnel", async ({
  page,
}) => {
  await openConsole(page, "#/network/tunnels");
  await expectRows(page, "Tunnels", [GRE.id, WATCHED.id]);
  const problem = row(page, "Tunnels", GRE.id);
  await expect(problem).toContainText("Ping fails from core-fra-02");
  await expect(problem).toContainText("14");
  await expect(row(page, "Tunnels", WATCHED.id)).toContainText(
    "Marked connected by hand",
  );
  await choice(page, "Show", /^Problems/).click();
  await expect(page).toHaveURL(/#\/network\/tunnels\/problems$/);
  await expectRows(page, "Tunnels", [GRE.id]);
  await page.goBack();
  await expect(row(page, "Tunnels", WATCHED.id)).toBeVisible();

  await row(page, "Tunnels", GRE.id)
    .getByRole("link", { name: /sfo-fra-gre/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`#/network/tunnel/${GRE.id}$`));
  await expect(
    page.getByRole("heading", { level: 1, name: /sfo-fra-gre/ }),
  ).toBeVisible();
});

test("a row says what is needed every day without opening anything", async ({
  page,
}) => {
  await openConsole(page, "#/network/tunnels");
  const tunnel = row(page, "Tunnels", GRE.id);
  for (const fact of [
    "GRE",
    GRE.plan.interface_name,
    "edge-sfo-01 (fo01)",
    "core-fra-02 (ra02)",
    "of 100 Mbps",
    "avg",
  ]) {
    await expect(tunnel).toContainText(fact);
  }
  await expect(tunnel.locator('[data-column="cost"]')).toContainText("approve");
  await expect(row(page, "Tunnels", WATCHED.id)).toContainText("only watched");
});

test("a tunnel is tested, edited and turned off from its row", async ({
  page,
}) => {
  await openConsole(page, "#/network/tunnels");
  await quickAction(page, "Tunnels", GRE.id, "Test").click();
  const panel = dialog(page, GRE.name);
  await expect(button(panel, "Ping")).toBeVisible();
  await expect(panel.getByLabel("Pings", { exact: true })).toBeVisible();
  await panel.getByLabel("Pings", { exact: true }).fill("7");
  await button(panel, "Check").click();
  const jobs = panel.getByRole("link", { name: "Open job" });
  await expect(jobs).toHaveCount(2);
  // The next tunnel is tested the same way. What was found out about the
  // first one is still there afterwards.
  await button(panel, "Next").click();
  const next = dialog(page, WATCHED.name);
  await expect(next.getByLabel("Pings", { exact: true })).toHaveValue("7");
  await expect(next.getByRole("link", { name: "Open job" })).toHaveCount(0);
  await button(next, "Previous").click();
  await expect(jobs).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/#\/network\/tunnels$/);

  await quickAction(page, "Tunnels", GRE.id, "Turn off").click();
  await button(dialog(page, `Turn off ${GRE.name}?`), "Turn off").click();
  await expect(quickAction(page, "Tunnels", GRE.id, "Turn on")).toBeVisible();
  await quickAction(page, "Tunnels", GRE.id, "Edit").click();
  await expect(page).toHaveURL(new RegExp(`#/network/tunnel/${GRE.id}/edit$`));
});

test("ticked tunnels and the search stay while the list changes", async ({
  page,
}) => {
  await openConsole(page, "#/network/tunnels");
  await searchFor(page, "Tunnels", "fra");
  await selectRows(page, "Tunnels", [GRE.id]);
  await choice(page, "Show", /^Problems/).click();
  await expect(selectionBar(page)).toContainText("1 selected");
  await expect(searchBox(page, "Tunnels")).toHaveValue("fra");
  await row(page, "Tunnels", GRE.id)
    .getByRole("link", { name: GRE.name })
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: GRE.name }),
  ).toBeVisible();
  // By the way that is there, not only with Back.
  await openFromSidebar(page, "Network", "Tunnels");
  await expect(page).toHaveURL(/#\/network\/tunnels\/problems$/);
  await expect(searchBox(page, "Tunnels")).toHaveValue("fra");
  await expect(selectionBar(page)).toContainText("1 selected");
  // The same entry once more means everything.
  await openFromSidebar(page, "Network", "Tunnels");
  await expect(page).toHaveURL(/#\/network\/tunnels$/);
});

test("several tunnels are turned off in one request, with the revisions that were shown", async ({
  page,
}) => {
  await openConsole(page, "#/network/tunnels");
  await selectRows(page, "Tunnels", [GRE.id, WATCHED.id]);
  await chooseForSelection(page, "Turn off");
  const review = dialog(page, "Turn off 2 tunnels?");
  await expect(review).toContainText("sfo-fra-gre");
  await expect(review).toContainText("external-openvpn-observed");
  await expect(review).toContainText(
    "The routing cost that is set now stays in the routing daemon.",
  );
  await button(review, "Turn off 2 tunnels").click();
  await expect(toast(page)).toContainText("2 tunnels turned off");
  expect(await sent(page, "tunnelPlanEnabledMutations")).toEqual([
    { enabled: false, items: revisions(GRE, WATCHED) },
  ]);
});

test("a tunnel somebody else changed meanwhile stays as it is and says so", async ({
  page,
}) => {
  await openConsole(page, "#/network/tunnels");
  await answerWith(
    page,
    { method: "POST", path: /tunnel-plans\/lifecycle$/ },
    {
      body: {
        outcomes: [
          { plan_id: GRE.id, revision: 4, status: "updated" },
          {
            error_code: "tunnel_plan_snapshot_stale",
            plan_id: WATCHED.id,
            status: "rejected",
          },
        ],
        sync: [],
      },
      status: 200,
    },
  );
  await selectRows(page, "Tunnels", [GRE.id, WATCHED.id]);
  await chooseForSelection(page, "Turn off");
  await button(
    dialog(page, "Turn off 2 tunnels?"),
    "Turn off 2 tunnels",
  ).click();
  const report = page.locator(".netNotices");
  await expect(report).toContainText("1 of 2 tunnels turned off");
  await expect(report).toContainText(
    "external-openvpn-observed: someone changed it in the meantime",
  );
});

test("clearing results names the tunnels and what stays", async ({ page }) => {
  await openConsole(page, "#/network/tunnels");
  await selectRows(page, "Tunnels", [GRE.id, WATCHED.id]);
  await chooseForSelection(page, "Clear all results");
  const everything = dialog(page, "Clear the test results of 2 tunnels?");
  await expect(everything).toContainText("sfo-fra-gre");
  await expect(everything).toContainText("the tunnel keeps running");
  await button(everything, "Clear test results").click();
  await expect(toast(page)).toContainText("5 results cleared");

  await chooseForRow(page, "Tunnels", GRE.id, "Clear speed tests");
  const speed = dialog(page, "Clear the speed tests of sfo-fra-gre?");
  await expect(speed).toContainText("Pings, status checks and jobs stay");
  await button(speed, "Clear speed tests").click();
  await expect(speed).toHaveCount(0);

  expect(await sent(page, "tunnelPlanEvidenceClears")).toEqual([
    { confirmed: true, scope: "all", targets: revisions(GRE, WATCHED) },
    { confirmed: true, scope: "speedtest", targets: revisions(GRE) },
  ]);
});

test("a deleted tunnel leaves the list at once, by the revision that was shown", async ({
  page,
}) => {
  await openConsole(page, `#/network/tunnel/${GRE.id}`);
  await chooseOnPage(page, "Delete");
  const review = dialog(page, "Delete sfo-fra-gre?");
  await expect(review).toContainText(
    "is removed from edge-sfo-01 (fo01) and core-fra-02 (ra02)",
  );
  await expect(review).toContainText(
    "The routing cost that is set now stays in the routing daemon.",
  );
  await button(review, "Delete tunnel").click();
  await expect(toast(page)).toContainText("Tunnel deleted");
  await expect(page).toHaveURL(/#\/network\/tunnels$/);
  await expectRows(page, "Tunnels", [WATCHED.id]);
  expect(await sent(page, "tunnelPlanDeletes")).toEqual(revisions(GRE));
});

test("a deleted tunnel closes to the list it was opened from", async ({
  page,
}) => {
  await openConsole(page, "#/run");
  await goTo(page, "#/network/tunnels");
  await row(page, "Tunnels", GRE.id).getByRole("link").first().click();
  await expect(page).toHaveURL(new RegExp(`#/network/tunnel/${GRE.id}$`));
  await chooseOnPage(page, "Delete");
  const review = dialog(page, "Delete sfo-fra-gre?");
  await button(review, "Delete tunnel").click();
  await expectRows(page, "Tunnels", [WATCHED.id]);
  // The list is there once, so Back leads on from it.
  await page.goBack();
  await expect(page).toHaveURL(/#\/run$/);
});

test("each end keeps its own ping state and sample while history loads", async ({
  page,
}) => {
  await openConsole(page, "#/settings");
  const release = await holdRequests(page, {
    method: "GET",
    path: /\/network\/observations$/,
  });
  const ends = page.locator(".netEnds");
  const left = ends.locator(".panel").filter({ hasText: "edge-sfo-01" });
  const right = ends.locator(".panel").filter({ hasText: "core-fra-02" });
  try {
    await goTo(page, `#/network/tunnel/${GRE.id}`);
    await expect(left).toContainText("Reaches the other end");
    await expect(left).toContainText("12.4 ms");
    await expect(right).toContainText("Ping fails");
    await expect(right).not.toContainText("12.4 ms");
  } finally {
    await release();
  }
  await expect(page.getByRole("figure").first()).toBeVisible();
  await expect(left).toContainText("Reaches the other end");
  await expect(left).toContainText("12.4 ms");
});

test("a mark by hand needs a note, says who made it, and changes only the display", async ({
  page,
}) => {
  await openConsole(page, `#/network/tunnel/${GRE.id}`);
  const ends = page.locator(".netEnds");
  await expect(ends).toContainText("Reaches the other end");
  await expect(ends).toContainText("Ping fails");
  await chooseOnPage(page, "Mark by hand");
  const mark = dialog(page, "Mark sfo-fra-gre by hand");
  await expect(mark).toContainText("never routing or the tunnel itself");
  await mark.getByRole("radio", { name: /^It works/ }).check();
  await expect(button(mark, "Save mark")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await mark
    .getByLabel("How do you know?")
    .fill("Application traffic verified; ICMP is blocked");
  await button(mark, "Save mark").click();
  await expect(mark).toHaveCount(0);

  const notice = page.locator(".netNotices");
  await expect(notice).toContainText("Marked connected by hand");
  await expect(notice).toContainText("ICMP is blocked” by you");
  await expect(notice).toContainText("Ping fails from core-fra-02");
  await expect(ends).toContainText("Ping fails");
  expect(await sent(page, "tunnelPlanConnectionAssessments")).toEqual([
    {
      body: {
        assessment: "connected",
        expected_revision: GRE.revision,
        note: "Application traffic verified; ICMP is blocked",
      },
      plan_id: GRE.id,
    },
  ]);

  // Somebody whose name is not known here is not shown as an id.
  await goTo(page, `#/network/tunnel/${WATCHED.id}`);
  await expect(notice).toContainText("provider blocks ICMP”");
  await expect(notice).not.toContainText("aaaaaaaa-");
});

test("a refusal names the tunnel at fault, its reason and what to do", async ({
  page,
}) => {
  const JOB = "c0c0c0c0-1111-4222-8333-444444444444";
  const config = (clientId: string, status: string) => ({
    client_id: clientId,
    desired: "present",
    error:
      status === "failed"
        ? "runtime_config_sync: tunnel_plan_saved_enabled"
        : null,
    job_id: JOB,
    status,
    updated_at: new Date().toISOString(),
  });
  const refused = (plan: typeof GRE) => ({
    ...plan,
    connection_assessment: "automatic",
    left_runtime_config: config(plan.left_client_id, "failed"),
    right_runtime_config: config(plan.right_client_id, "applied"),
  });
  const error =
    "failed to run runtime tunnel command runtime_tunnel_add: No such file or directory (os error 2)";
  const result = {
    reconcile: {
      status: "failed",
      tunnels: [
        {
          error,
          failed_commands: [
            {
              argv: ["/sbin/ip", "tunnel", "add", "tunab"],
              error,
              exit_code: null,
              label: "runtime_tunnel_add",
              required: true,
            },
          ],
          plan_id: GRE.id,
          status: "failed",
        },
        { failed_commands: [], plan_id: WATCHED.id, status: "observed_only" },
      ],
    },
    removals: [],
    status: "failed",
    type: "runtime_config_sync",
  };
  await openConsole(page, "#/servers");
  await answerWith(
    page,
    { method: "GET", path: /\/api\/v1\/tunnel-plans$/, times: 100 },
    { body: [refused(GRE), refused(WATCHED)], status: 200 },
  );
  await answerWith(
    page,
    { method: "GET", path: new RegExp(`/jobs/${JOB}/outputs$`), times: 100 },
    {
      body: {
        has_more: false,
        items: [
          {
            client_id: GRE.left_client_id,
            created_at: "2026-06-01T00:00:00Z",
            data_base64: btoa(JSON.stringify(result)),
            done: true,
            exit_code: 1,
            job_id: JOB,
            seq: 0,
            stream: "status",
          },
        ],
        limit: 1000,
        next_cursor: null,
      },
      status: 200,
    },
  );
  await page.evaluate((id) => {
    window.location.hash = `#/network/tunnel/${id}`;
  }, GRE.id);
  const notice = page.locator(".netNotices");
  await expect(notice).toContainText("Apply failed on edge-sfo-01 (fo01)");
  await expect(notice).toContainText(
    'edge-sfo-01 (fo01) does not have the program "ip". Install the package iproute2, then send again.',
  );
  await expect(page.locator(".pageBody")).not.toContainText(
    "tunnel_plan_saved_enabled",
  );
  await page.getByText("What the server answered").click();
  await expect(page.locator(".netRaw")).toContainText(
    "$ /sbin/ip tunnel add tunab",
  );

  // The other tunnel of the same server is in place, whatever the job says.
  await page.getByRole("link", { name: "Tunnels" }).first().click();
  await expect(row(page, "Tunnels", GRE.id)).toContainText("Apply failed on");
  await expect(row(page, "Tunnels", WATCHED.id)).not.toContainText(
    "Apply failed",
  );
  await chooseForRow(page, "Tunnels", GRE.id, "Send again");
  const review = dialog(page, "Send again sfo-fra-gre?");
  await button(review, "Send again").click();
  await expect(toast(page)).toContainText("queued for another attempt");
  expect(await sent(page, "tunnelPlanEnabledMutations")).toEqual([
    { enabled: true, items: revisions(GRE), reapply: true },
  ]);
});

test("settings that wait behind another job name that job", async ({
  page,
}) => {
  const WAITING = "c1c1c1c1-1111-4222-8333-444444444444";
  const TERMINAL = "c2c2c2c2-1111-4222-8333-444444444444";
  const job = (id: string, command: string, createdAt: string) => ({
    actor_id: null,
    command_type: command,
    created_at: createdAt,
    id,
    status: "running",
    target_count: 1,
  });
  const target = (id: string, status: string) => ({
    client_id: GRE.left_client_id,
    completed_at: null,
    exit_code: null,
    job_id: id,
    message: null,
    started_at: null,
    status,
  });
  await openConsole(page, "#/servers");
  const given = async (method: string, path: RegExp, body: unknown) =>
    answerWith(page, { method, path, times: 100 }, { body, status: 200 });
  await given("GET", /\/api\/v1\/tunnel-plans$/, [
    {
      ...GRE,
      left_runtime_config: {
        ...GRE.left_runtime_config,
        job_id: WAITING,
        status: "queued",
        updated_at: new Date().toISOString(),
      },
    },
  ]);
  await given(
    "GET",
    new RegExp(`/jobs/${WAITING}$`),
    job(WAITING, "runtime_config_sync", "2026-06-02T10:05:00Z"),
  );
  await given("POST", /\/api\/v1\/jobs\/search$/, {
    has_more: false,
    next_cursor: null,
    rows: [job(TERMINAL, "terminal_open", "2026-06-02T10:00:00Z")],
  });
  await given("POST", /\/api\/v1\/job-targets\/statuses$/, [
    target(TERMINAL, "running"),
  ]);
  await page.evaluate((id) => {
    window.location.hash = `#/network/tunnel/${id}`;
  }, GRE.id);
  const notice = page.locator(".netNotices");
  await expect(notice).toContainText("Applying");
  await expect(notice).toContainText("edge-sfo-01 (fo01) is busy: Terminal");
  await expect(notice).toContainText("This job starts when it ends.");
  // Sending the same settings again would only be ignored.
  await expect(button(notice, "Send again")).toHaveCount(0);
});

test("a server's own page has its tunnels and rules, and nothing it only runs", async ({
  page,
}) => {
  await openConsole(page, `#/server/${SFO}/network`);
  await expectRows(page, "Tunnels", [GRE.id, WATCHED.id]);
  await expect(row(page, "Tunnels", GRE.id)).toContainText(
    "core-fra-02 (ra02)",
  );
  await expect(grid(page, "Forwarding rules")).toContainText(
    "Public web ingress",
  );
  await expect(grid(page, "Forwarding rules")).not.toContainText(
    "Staged SSH alternate",
  );
  await page.getByRole("link", { name: "Show on the map" }).click();
  await expect(page).toHaveURL(new RegExp(`server=${SFO}.*#/network/map$`));
  await expect(
    page.getByRole("complementary", { name: "Tunnels" }),
  ).toContainText("sfo-fra-gre");
});

test("without the right to change the network everything can still be looked at", async ({
  page,
}) => {
  await openConsole(page, "#/network/tunnels", {
    operatorRoleOverride: "operator",
    operatorScopesOverride: ["network:read", "vps:read"],
  });
  const create = button(page, "New tunnel");
  await expect(create).toHaveAttribute("aria-disabled", "true");
  const menu = await openRowMenu(page, "Tunnels", GRE.id);
  await expect(
    menu.getByRole("menuitem", { name: "Turn off" }),
  ).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  await expect(grid(page, "Tunnels")).toContainText("sfo-fra-gre");
});

test("test results are a page of their own and come back as they were left", async ({
  page,
}) => {
  await openConsole(page, "#/network/tunnels/problems");
  await expectRows(page, "Tunnels", [GRE.id]);
  await expect(
    page.getByRole("main").getByRole("link", { name: "Test results" }),
  ).toHaveCount(0);

  await openFromSidebar(page, "Network", "Test results");
  await expect(
    page.getByRole("heading", { level: 1, name: "Test results" }),
  ).toBeVisible();
  await choice(page, "Show", /^Failed/).click();
  await searchFor(page, "Test results", "sfo");
  await expect(grid(page, "Test results")).toContainText("No reply");

  // The filter of the tunnels waits there as well.
  await openFromSidebar(page, "Network", "Tunnels");
  await expect(page).toHaveURL(/#\/network\/tunnels\/problems$/);
  await openFromSidebar(page, "Network", "Test results");
  await expect(choice(page, "Show", /^Failed/)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(searchBox(page, "Test results")).toHaveValue("sfo");
  await expect(grid(page, "Test results").locator("[data-row-id]")).toHaveCount(
    1,
  );
});

test("the newest result stands first, in whatever order they arrive", async ({
  page,
}) => {
  await openConsole(page, "#/servers");
  await page.evaluate(() => {
    const mock = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const answer = await mock(input, init);
      const url = input instanceof Request ? input.url : String(input);
      if (!url.includes("/api/v1/network/observations?")) return answer;
      const { fields, rows } = (await answer.json()) as {
        fields: string[];
        rows: string[][];
      };
      const at = fields.indexOf("observed_at");
      rows.sort((left, right) => left[at].localeCompare(right[at]));
      return new Response(JSON.stringify({ fields, rows }), {
        headers: { "content-type": "application/json" },
      });
    };
  });
  await openFromSidebar(page, "Network", "Test results");
  await choice(page, "Show", "All").click();
  const lines = grid(page, "Test results").locator("[data-row-id]");
  await expect(lines.nth(2)).toBeVisible();
  const shown = await lines
    .locator("time")
    .evaluateAll((all) => all.map((time) => time.getAttribute("datetime")!));
  expect(shown).toEqual([...shown].sort().reverse());
});

test("results of all tunnels open with those that were run by hand", async ({
  page,
}) => {
  await openConsole(page, "#/network/tunnels/results");
  const results = grid(page, "Test results");
  await expect(results).toContainText("sfo-fra-gre");
  await expect(results).toContainText("10.1 Mbps");
  await expect(results.locator("[data-row-id]")).toHaveCount(3);
  await expect(results).not.toContainText("Automatic");
  await choice(page, "Show", /^Failed/).click();
  await expect(results.locator("[data-row-id]")).toHaveCount(1);
  await expect(results).toContainText("No reply");
  await expect(results).not.toContainText("Passed");
  await choice(page, "Show", /^All/).click();
  await expect(results.locator("[data-row-id]")).toHaveCount(4);
  await expect(page).toHaveURL(/\?show=all/);
  await expect(results).toContainText("12.4 ms");
  await results.getByText("sfo-fra-gre").first().click();
  await expect(page).toHaveURL(new RegExp(`#/network/tunnel/${GRE.id}`));
});

test("a tunnel and the results open with the period of the list", async ({
  page,
}) => {
  await openConsole(page, "#/network/tunnels");
  await page
    .getByLabel("Period", { exact: true })
    .selectOption({ label: "Last 7 days" });
  const range = page.getByRole("group", { name: "Time range" }).first();
  const week = range.getByRole("button", { name: /^7d/ });
  const day = range.getByRole("button", { name: /^1d/ });
  await row(page, "Tunnels", GRE.id)
    .getByRole("link", { name: /sfo-fra-gre/ })
    .click();
  await expect(week).toHaveAttribute("aria-pressed", "true");
  // Another one chosen there goes along from then on.
  await day.click();
  await openFromSidebar(page, "Network", "Test results");
  await expect(day).toHaveAttribute("aria-pressed", "true");
  await openFromSidebar(page, "Network", "Tunnels");
  await expect(page.getByLabel("Period", { exact: true })).toHaveValue("7d");
});

test("a changed period never presents a different window of measurements", async ({
  page,
}) => {
  await openConsole(page, "#/network/tunnels/results");
  const results = grid(page, "Test results");
  await expect(results.locator("[data-row-id]")).toHaveCount(3);
  const release = await holdRequests(page, {
    method: "GET",
    path: /\/network\/observations$/,
  });
  await results.getByRole("button", { name: /Last hour/i }).click();
  await expect(page).toHaveURL(/window=1h/);
  await expect(results.locator("[data-row-id]")).toHaveCount(0);
  await release();
  await expect(results.locator("[data-row-id]")).toHaveCount(3);
  await visit(
    page,
    "?start_at=2024-01-01T00:00:00Z&end_at=2024-01-02T00:00:00Z#/network/tunnels/results",
  );
  await expect(results).toContainText("No tests by hand in this period");
  await expect(results.locator("[data-row-id]")).toHaveCount(0);
});

test("a result of a deleted tunnel keeps its name, but leads nowhere", async ({
  page,
}) => {
  await openConsole(page, "#/home");
  await answerWith(
    page,
    { method: "GET", path: /\/api\/v1\/tunnel-plans$/, times: 100 },
    { body: [WATCHED], status: 200 },
  );
  await goTo(page, "#/network/tunnels/results");
  const result = grid(page, "Test results")
    .locator("[data-row-id]")
    .filter({ hasText: GRE.name })
    .first();
  await expect(result).toContainText("deleted");
  await expect(result.getByRole("link", { name: GRE.name })).toHaveCount(0);
});

test("exporting keeps the tunnel as the control plane describes it", async ({
  page,
}) => {
  await openConsole(page, `#/network/tunnel/${GRE.id}`);
  await answerWith(
    page,
    { method: "GET", path: new RegExp(`/tunnel-plans/${GRE.id}/plan$`) },
    { body: { kind: "gre", name: GRE.name }, status: 200 },
  );
  const saved = page.waitForEvent("download");
  await chooseOnPage(page, "Export as JSON");
  expect((await saved).suggestedFilename()).toBe("sfo-fra-gre.json");
  await expect(page.locator(".netNotices")).not.toContainText("exported");
});
