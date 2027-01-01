import { expect, test, type Page } from "@playwright/test";
import type { JobHistoryRecord, JobTargetRecord } from "../src/types";
import { answerWith, problemsAtRest } from "./support/accessHelpers";
import { unlockPrivilegeFromTop } from "./support/consoleNavigation";
import {
  chooseOnServerPage,
  expectSigned,
  fleetSnapshotEvent,
  goTo,
  openConsole,
  readsOf,
  reload,
  sendEvent,
  sent,
  serverRow,
  toast,
  unlockAndGoOn,
} from "./support/serverHelpers";

/** The page of one server: its tabs, its overview, and what can be done. */

const SFO = "agent-sfo-01";
const FRA = "agent-fra-02";
const NYC = "agent-nyc-03";

function title(page: Page) {
  return page.getByRole("heading", { level: 1 });
}

function tab(page: Page, name: string) {
  return page
    .getByRole("navigation", { name: /^(?:edge-sfo-01|core-fra-02|backup)/ })
    .getByRole("link", { exact: true, name });
}

function section(page: Page, name: string) {
  return page.getByRole("region", { exact: true, name });
}

test.describe("its address", () => {
  test("a tab can be linked, reloaded and left again", async ({ page }) => {
    await openConsole(page, `#/server/${SFO}/network`);
    await expect(title(page)).toContainText("edge-sfo-01");
    await expect(tab(page, "Network")).toHaveAttribute("aria-current", "page");
    await reload(page);
    await expect(tab(page, "Network")).toHaveAttribute("aria-current", "page");

    // Another server starts on its overview; Back finds the old tab again.
    await goTo(page, `#/server/${FRA}`);
    await expect(title(page)).toContainText("core-fra-02");
    await expect(tab(page, "Overview")).toHaveAttribute("aria-current", "page");
    await page.goBack();
    await expect(title(page)).toContainText("edge-sfo-01");
    await expect(tab(page, "Network")).toHaveAttribute("aria-current", "page");
  });

  test("links from before the redesign lead here", async ({ page }) => {
    await openConsole(page, `#/fleet/instance-detail/${SFO}`);
    await expect(page).toHaveURL(new RegExp(`#/server/${SFO}$`));
    await expect(title(page)).toContainText("edge-sfo-01");
  });

  test("what one tab shows does not leak into the next", async ({ page }) => {
    await openConsole(page, `#/server/${SFO}/processes`);
    await page.getByRole("button", { name: "Managed" }).click();
    await expect(page).toHaveURL(/\?view=managed#/);
    await tab(page, "Storage").click();
    await expect(page).toHaveURL(new RegExp(`/#/server/${SFO}/storage$`));
    expect(new URL(page.url()).search).toBe("");
    await page.goBack();
    await expect(page).toHaveURL(/\?view=managed#/);
  });

  test("a choice inside a tab is found again after a look at another tab", async ({
    page,
  }) => {
    await openConsole(page, `#/server/${SFO}/metrics`);
    const ping = page.getByRole("button", { exact: true, name: "Ping" });
    await ping.click();
    await expect(page).toHaveURL(/[?&]show=ping#/);
    await tab(page, "Overview").click();
    await expect(page).toHaveURL(new RegExp(`/#/server/${SFO}$`));
    await tab(page, "Metrics").click();
    await expect(ping).toHaveAttribute("aria-pressed", "true");
  });

  test("a link of the overview opens what it names, not what was looked at last", async ({
    page,
  }) => {
    await openConsole(page, `#/server/${SFO}/metrics`);
    await page.getByRole("button", { exact: true, name: "Ping" }).click();
    await tab(page, "Activity").click();
    await page.getByRole("button", { exact: true, name: "Alerts" }).click();
    await tab(page, "Overview").click();
    await page.getByRole("link", { name: "All metrics" }).click();
    await expect(
      page.getByRole("button", { exact: true, name: "Performance" }),
    ).toHaveAttribute("aria-pressed", "true");
    await tab(page, "Overview").click();
    await page.getByRole("link", { name: "All jobs" }).click();
    await expect(
      page.getByRole("button", { exact: true, name: "Jobs" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  test("an unknown ID is an answer only after the servers were read", async ({
    page,
  }) => {
    await openConsole(page, "#/server/v-104", {
      holdInitialFleetSnapshots: true,
    });
    await expect(
      page.getByRole("status", { name: "Loading the server" }),
    ).toBeVisible();
    await expect(page.getByText("There is no server")).toHaveCount(0);
    await releaseSnapshots(page);
    await expect(
      page.getByText("There is no server with the ID v-104"),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "What happened to it" }),
    ).toHaveAttribute("href", /^#\/activity\/server(?::|%3A)v-104$/);
    await page.getByRole("link", { name: "All servers" }).click();
    await expect(serverRow(page, SFO)).toBeVisible();
  });
});

test.describe("the overview", () => {
  test("starts with what is wrong, and each problem opens where it is", async ({
    page,
  }) => {
    await openConsole(page, `#/server/${SFO}`);
    const problems = section(page, "Needs attention");
    const alert = problems.getByRole("link", { name: /Total quota used/ });
    await alert.click();
    const sheet = page.getByRole("dialog", { name: /Total quota used/ });
    await expect(sheet).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`#/server/${SFO}$`));
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
  });

  test("a job opens with the result of this server", async ({ page }) => {
    await openConsole(page, `#/server/${SFO}`);
    const jobs = section(page, "Recent jobs");
    await expect(jobs.locator(".listRow")).toHaveCount(5);
    await jobs.locator(".listRow").nth(1).click();
    await expect(page).toHaveURL(new RegExp(`#/job/[0-9a-f-]+/${SFO}$`));
  });

  test("facts, traffic and tags of the server", async ({ page }) => {
    await openConsole(page, `#/server/${SFO}`);
    const about = section(page, "About");
    for (const fact of [
      "Ubuntu 24.04 LTS",
      "AMD EPYC 7B13 64-Core Processor",
      "6.8.0-31-generic",
      "x86_64",
      "LN.V2.HKGv3",
      "1.5 Gbps",
      "8d 3h",
      "198.51.100.9",
    ]) {
      await expect(about).toContainText(fact);
    }
    const traffic = section(page, "Traffic & billing");
    await expect(traffic).toContainText("2.4 of 3.0 TB");
    await expect(traffic).toContainText("80.3% of the quota");
    await expect(traffic).toContainText("29.90 ¥/m");
    await expect(
      traffic.getByRole("meter", { name: "Share of the traffic quota" }),
    ).toHaveAttribute("aria-valuenow", "80.33");
    await traffic.getByRole("link", { name: "Edit" }).click();
    await expect(page).toHaveURL(
      new RegExp(`\\?view=traffic#/server/${SFO}/config$`),
    );
    await expect(
      page.getByRole("button", { name: "Traffic & billing" }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.goBack();

    // A tag leads to the servers that share it.
    await section(page, "Tags")
      .getByRole("button", { name: "country:US" })
      .click();
    await expect(page).toHaveURL(/q=tag%3Acountry%3AUS#\/servers$/);
    await expect(serverRow(page, SFO)).toBeVisible();
    await expect(serverRow(page, FRA)).toHaveCount(0);
  });

  test("asks only about this server", async ({ page }) => {
    await openConsole(page, `#/server/${SFO}`);
    await expect(section(page, "Traffic & billing")).toContainText("29.90");
    await expect(section(page, "Backups and updates")).toContainText("Late");
    const cards = await readsOf(page, "/api/v1/monitoring/cards");
    expect(cards.length).toBeGreaterThan(0);
    for (const query of cards) {
      const params = new URLSearchParams(query);
      expect(params.get("selector_expression")).toBe(`id:${SFO}`);
      expect(params.get("include_history")).toBe("false");
    }
    for (const path of [
      "/api/v1/file-transfers",
      "/api/v1/audit",
      "/api/v1/network/observations",
      "/api/v1/configuration-presets",
      "/api/v1/configuration-sources",
    ]) {
      expect(await readsOf(page, path), path).toEqual([]);
    }
  });

  test("a suspended server is never asked for metrics, and can be lifted here", async ({
    page,
  }) => {
    await openConsole(page, "#/servers");
    await suspendInMock(page, FRA);
    await goTo(page, `#/server/${FRA}`);
    await expect(page.getByText("expected to be offline")).toBeVisible();
    await expect(section(page, "Now")).toHaveCount(0);
    await tab(page, "Metrics").click();
    await expect(
      page.getByText("Nothing is measured while a server is suspended"),
    ).toBeVisible();
    expect(await readsOf(page, `/api/v1/clients/${FRA}/monitoring`)).toEqual(
      [],
    );

    await tab(page, "Overview").click();
    await page.getByRole("button", { name: "Lift suspension" }).click();
    await page
      .getByRole("dialog", { name: /^Lift the suspension/ })
      .getByRole("button", { name: "Lift suspension" })
      .click();
    await expect(page.getByText("expected to be offline")).toHaveCount(0);
  });
});

test.describe("its actions", () => {
  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, "the same menu on every width");
  });

  test("renaming keeps the ID and can be undone", async ({ page }) => {
    const names = ["edge-renamed", "edge-sfo-01"];
    const renames = await prepareRename(page, names);
    await page.goto(`/#/server/${SFO}`);
    await chooseOnServerPage(page, "Rename");
    const dialog = page.getByRole("dialog", { name: "Rename edge-sfo-01" });
    const name = dialog.getByLabel("Name");
    await name.fill("  ");
    await dialog.getByRole("button", { name: "Rename" }).click();
    await expect(dialog).toContainText("Enter a name");
    await name.fill("edge-renamed");
    await dialog.getByRole("button", { name: "Rename" }).click();
    await expect(title(page)).toContainText("edge-renamed");
    await toast(page).getByRole("button", { name: "Undo" }).click();
    await expect(title(page)).toContainText("edge-sfo-01");
    expect(await renames.bodies()).toEqual([
      { confirmed: true, display_name: "edge-renamed" },
      { confirmed: true, display_name: "edge-sfo-01" },
    ]);
  });

  test("a restart is followed on every tab until it is dismissed", async ({
    page,
  }) => {
    await openConsole(page, `#/server/${SFO}/terminal`);
    await chooseOnServerPage(page, "Restart agent");
    await unlockAndGoOn(page);
    await page
      .getByRole("dialog", { name: /^Restart the agent/ })
      .getByRole("button", { name: "Restart agent" })
      .click();
    const outcome = page.getByRole("group", { name: /^Restart the agent on/ });
    await expect(outcome).toContainText("Succeeded");
    await tab(page, "Overview").click();
    await expect(outcome).toBeVisible();
    // It is about this server only.
    await goTo(page, `#/server/${FRA}`);
    await expect(outcome).toHaveCount(0);
    await goTo(page, `#/server/${SFO}`);
    await outcome.getByRole("button", { name: "Dismiss" }).click();
    await expect(outcome).toHaveCount(0);
  });

  test("a deleted server leads back to the list", async ({ page }) => {
    await openConsole(page, `#/server/${NYC}`);
    await unlockPrivilegeFromTop(page);
    await chooseOnServerPage(page, "Delete");
    const review = page.getByRole("dialog", { name: /^Delete backup-nyc-03/ });
    await review.getByRole("textbox").fill("backup-nyc-03");
    await review.getByRole("button", { name: "Delete server" }).click();
    await expect(page).toHaveURL(/#\/servers$/);
    await expect(serverRow(page, SFO)).toBeVisible();
    await expect(serverRow(page, NYC)).toHaveCount(0);
  });

  test("a new key is assigned without leaving the server", async ({ page }) => {
    await openConsole(page, `#/server/${SFO}`);
    await chooseOnServerPage(page, "Assign new key");
    await expect(
      page.getByRole("dialog", { name: /^Assign a new key to edge-sfo-01/ }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(new RegExp(`#/server/${SFO}$`));
  });
});

test.describe("the network tab", () => {
  test("lists every interface with what counts, and reads the addresses on request", async ({
    page,
  }) => {
    await openConsole(page, "#/servers");
    await contactNow(page, SFO);
    await goTo(page, `#/server/${SFO}/network`);
    const interfaces = section(page, "Interfaces");
    const eth0 = interfaces.locator('[data-row-id="eth0"]');
    await expect(eth0).toContainText("1.9 TB out");
    await expect(eth0).toContainText("traffic");
    await expect(eth0).not.toContainText("198.51.100.10/24");

    await interfaces.getByRole("button", { name: "Read addresses" }).click();
    await unlockAndGoOn(page);
    await expect(eth0).toContainText("198.51.100.10/24, 2001:db8::10/64");
    await expect(interfaces.locator('[data-row-id="eth1"]')).toContainText(
      "Down",
    );
    await expect(
      interfaces.getByRole("button", { name: "Read again" }),
    ).toBeVisible();

    const jobs = await sent(page, "jobs");
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      argv: [],
      command: "network_interfaces",
      confirmed: false,
      destructive: false,
      force_unprivileged: false,
      max_timeout_secs: 3600,
      operation: { type: "network_interfaces" },
      privileged: true,
      selector_expression: `id:${SFO}`,
      target_client_ids: [SFO],
    });
    expectSigned(jobs[0]);
  });

  test("a job issuer without output access can inspect rates without fetching or collecting address reports", async ({
    page,
  }) => {
    const jobId = "abababab-1111-4222-8333-444444444444";
    await openConsole(page, `#/server/${SFO}/network`, {
      operatorRoleOverride: "operator",
      operatorScopesOverride: ["fleet:read", "jobs:write", "network:read"],
      jobOutputsOverride: { [jobId]: [interfacesOutput(jobId)] as never },
      jobsOverride: [interfacesJob(jobId)],
      jobTargetsOverride: { [jobId]: [interfacesTarget(jobId)] },
    });
    const read = page.getByRole("button", { name: "Read addresses" });
    await expect(read).toHaveAttribute("aria-disabled", "true");
    const eth0 = page.locator('[data-row-id="eth0"]').first();
    await expect(eth0).toBeVisible();
    await expect(eth0).not.toContainText("203.0.113.7/24");
    expect(await readsOf(page, `/api/v1/jobs/${jobId}/outputs`)).toEqual([]);
    expect(await sent(page, "jobs")).toEqual([]);
  });

  test("shows the last answer again, and what was missing in it", async ({
    page,
  }) => {
    const jobId = "abababab-1111-4222-8333-444444444444";
    await openConsole(page, `#/server/${SFO}/network`, {
      jobOutputsOverride: {
        [jobId]: [interfacesOutput(jobId)] as never,
      },
      jobsOverride: [interfacesJob(jobId)],
      jobTargetsOverride: { [jobId]: [interfacesTarget(jobId)] },
    });
    const eth0 = page.locator('[data-row-id="eth0"]').first();
    await expect(eth0).toContainText("203.0.113.7/24");
    await expect(
      page.getByText("The server did not answer everything"),
    ).toBeVisible();
    await expect(
      page.getByText("Traffic since start: permission denied"),
    ).toBeVisible();
    expect(await sent(page, "jobs")).toHaveLength(0);
  });

  test("shows the tunnels and forwarded ports of this server, and what can be done with them", async ({
    isMobile,
    page,
  }) => {
    await openConsole(page, `#/server/${SFO}/network`);
    await expect(section(page, "Tunnels")).toContainText("sfo-fra-gre");
    await expect(section(page, "Port forwarding")).toContainText(
      "Public web ingress",
    );
    if (isMobile) return;

    const line = (within: string, name: string) =>
      section(page, within).locator("[data-row-id]").filter({ hasText: name });
    const tunnel = line("Tunnels", "sfo-fra-gre");
    await tunnel.hover();
    for (const action of ["Test", "Turn off", "Edit"]) {
      await expect(
        tunnel.getByRole("button", { name: `${action}: sfo-fra-gre` }),
      ).toBeVisible();
    }
    // A form that is opened here closes to this server.
    const rule = line("Port forwarding", "Public web ingress");
    await rule.hover();
    await rule
      .getByRole("button", { name: "Edit: Public web ingress" })
      .click();
    const form = page.getByRole("dialog", { name: "Edit Public web ingress" });
    await form.getByRole("button", { exact: true, name: "Cancel" }).click();
    await expect(page).toHaveURL(new RegExp(`#/server/${SFO}/network$`));
    await expect(rule).toBeVisible();
  });
});

test("activity shows jobs, alerts with their rules, and everything else", async ({
  page,
}) => {
  await openConsole(page, `#/server/${SFO}/activity`);
  await expect(page.getByText("Download agent build").first()).toBeVisible();
  await page.getByRole("button", { exact: true, name: "Alerts" }).click();
  await expect(page).toHaveURL(/\?show=alerts#/);
  await expect(section(page, "Rules that watch this server")).toContainText(
    "edge-resource-policy",
  );
  expect(await problemsAtRest(page)).toEqual([]);
  const rules = await readsOf(page, "/api/v1/fleet-alert-policies");
  expect(rules.length).toBeGreaterThan(0);
  expect(new Set(rules)).toEqual(new Set([`?client_id=${SFO}`]));
  await page.getByRole("button", { name: "Everything" }).click();
  await expect(
    page.getByRole("group", { name: /^Activity of this server/ }),
  ).toBeVisible();
  expect(await problemsAtRest(page)).toEqual([]);
});

test("the configuration is read once, however often the servers are refreshed", async ({
  page,
}) => {
  await openConsole(page, `#/server/${SFO}/config`);
  await expect(page.getByLabel("Find a setting")).toBeVisible();
  const sources = () => readsOf(page, "/api/v1/configuration-sources");
  await expect.poll(sources).toHaveLength(1);
  expect(await sources()).toEqual([`?client_id=${SFO}`]);
  await sendEvent(page, await fleetSnapshotEvent(page));
  await expect(page.getByLabel("Find a setting")).toBeVisible();
  expect(await sources()).toHaveLength(1);
  expect(await readsOf(page, "/api/v1/configuration-presets")).toEqual([]);
});

test("both parts of the configuration keep what is typed", async ({ page }) => {
  await openConsole(page, `#/server/${SFO}/config`);
  const parts = page.getByRole("group", { exact: true, name: "Show" });
  const seconds = page.getByLabel("Send metrics every", { exact: true });
  await seconds.fill("20");
  await parts.getByRole("button", { name: "Traffic & billing" }).click();
  await expect(seconds).toBeHidden();
  const product = page.getByLabel("Product", { exact: true });
  await product.fill("Rented until May");
  await parts.getByRole("button", { name: "Agent settings" }).click();
  await expect(product).toBeHidden();
  await expect(seconds).toHaveValue("20");
  await parts.getByRole("button", { name: "Traffic & billing" }).click();
  await expect(product).toHaveValue("Rented until May");
  // Leaving the tab would lose both, so both are named.
  await tab(page, "Overview").click();
  const question = page.getByRole("dialog", { name: "Leave without saving?" });
  await expect(question).toContainText("Your changes to edge-sfo-01");
  await expect(question).toContainText("Traffic & billing of edge-sfo-01");
});

test("billing values are saved without looking for the button", async ({
  page,
}) => {
  await openConsole(page, `?view=traffic#/server/${SFO}/config`);
  const product = page.getByLabel("Product", { exact: true });
  const save = page.getByRole("button", { name: "Save changes" });
  await expect(product).toBeVisible();
  await expect(save).toHaveCount(0);
  await product.fill("Rented until May");
  await expect(save).toBeInViewport({ ratio: 1 });
  await save.click();
  await expect(save).toHaveCount(0);
  await expect(product).toHaveValue("Rented until May");
});

test("every server keeps its own network values", async ({ page }) => {
  await openConsole(page, `#/server/${SFO}/network`);
  await expect(page.locator('[data-row-id="eth0"]').first()).toContainText(
    "MB/s",
  );
  await goTo(page, `#/server/${FRA}/network`);
  await expect(title(page)).toContainText("core-fra-02");
  const eth0 = page.locator('[data-row-id="eth0"]').first();
  // Nobody chose an interface there, so nothing counts for the speed.
  await expect(eth0).not.toContainText("Speed");
});

test("the overview reads well, whatever the width", async ({ page }) => {
  await openConsole(page, `#/server/${SFO}`);
  await expect(section(page, "Backups and updates")).toContainText("Late");
  expect(await problemsAtRest(page)).toEqual([]);
});

/* Mock data --------------------------------------------------------------------- */

/** The servers of the mock are online, but were never heard from. */
async function contactNow(page: Page, id: string) {
  const event = await fleetSnapshotEvent(page);
  await sendEvent(page, {
    ...event,
    agents: (event.agents as Array<{ id: string }>).map((agent) =>
      agent.id === id
        ? { ...agent, last_seen_at: new Date().toISOString() }
        : agent,
    ),
  });
}

async function suspendInMock(page: Page, id: string) {
  await page.evaluate(async (clientId) => {
    await fetch(`/api/v1/agents/${clientId}/suspend`, {
      body: JSON.stringify({ confirmed: true, reason: "fixture" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
  }, id);
  await sendEvent(page, await fleetSnapshotEvent(page));
}

async function releaseSnapshots(page: Page) {
  await page.evaluate(() => {
    (
      window as typeof window & { __vpsmanReleaseFleetSnapshots?: () => void }
    ).__vpsmanReleaseFleetSnapshots?.();
  });
}

/** Answers renames with the next name, and signs in to the mock first. */
async function prepareRename(page: Page, names: readonly string[]) {
  const { installConsoleApiMock } =
    await import("./support/consoleLayoutFixtures");
  await installConsoleApiMock(page, { storedAuthSession: true });
  return answerWith(
    page,
    "POST",
    `/api/v1/agents/${SFO}/alias`,
    names.map((name) => ({
      json: {
        capabilities: {
          can_apply_process_limits: true,
          can_attempt_privileged_ops: true,
          can_manage_runtime_tunnels: true,
          effective_uid: 0,
          max_job_timeout_secs: 3600,
          privilege_mode: "root",
          unprivileged_hint: null,
        },
        display_name: name,
        id: SFO,
        last_ip: "198.51.100.10",
        registration_ip: "198.51.100.9",
        status: "online",
        tags: ["country:US", "provider:alpha", "role:edge"],
      },
    })),
  );
}

function interfacesJob(id: string): JobHistoryRecord {
  return {
    actor_id: null,
    command_type: "network_interfaces",
    completed_at: "2026-12-01T10:00:05Z",
    created_at: "2026-12-01T10:00:00Z",
    id,
    max_timeout_secs: 3600,
    payload_hash: "a".repeat(64),
    privileged: true,
    source_schedule_id: null,
    status: "failed",
    target_count: 1,
  };
}

function interfacesTarget(jobId: string): JobTargetRecord {
  return {
    client_id: SFO,
    completed_at: "2026-12-01T10:00:05Z",
    exit_code: 1,
    job_id: jobId,
    message: null,
    started_at: "2026-12-01T10:00:01Z",
    status: "failed",
  } as JobTargetRecord;
}

function interfacesOutput(jobId: string) {
  return {
    client_id: SFO,
    created_at: "2026-12-01T10:00:05Z",
    data_base64: btoa(
      JSON.stringify({
        address_source: { error: null, status: "ok" },
        counter_source: { error: "permission denied", status: "error" },
        interfaces: [
          {
            addresses: [
              { address: "203.0.113.7", family: "ipv4", prefix_len: 24 },
            ],
            name: "eth0",
            operstate: "up",
          },
        ],
        observed_unix: 1_796_119_205,
        sysfs_source: { error: null, status: "ok" },
        type: "network_interfaces",
      }),
    ),
    done: true,
    exit_code: 1,
    job_id: jobId,
    seq: 0,
    stream: "status",
  };
}
