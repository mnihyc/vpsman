import { expect, test, type Page } from "@playwright/test";
import {
  changeAnswer,
  confirmAndUnlock,
  setAddress,
  holdRequests,
  onlyPhoneTestsOnPhones,
  openConsoleAt,
  sent,
} from "./support/configActions";
import { fillUnlockDialog } from "./support/consoleNavigation";
import { expectClosed, pageProblems } from "./support/pageChecks";

onlyPhoneTestsOnPhones();

/** Metrics every 45 seconds and an ip command that is empty on purpose. */
const SFO = "#/config/server/agent-sfo-01";
const FRA = "#/config/server/agent-fra-02";
const APPLY = "/api/v1/runtime-config/clients/agent-sfo-01/override/apply";
const SIGNED = expect.objectContaining({
  assertion_hex: expect.stringMatching(/^[0-9a-f]{64}$/),
});

const setting = (page: Page, name: string) =>
  page.getByLabel(name, { exact: true });
/** Rows whose value is set for this server, not taken from a preset. */
const ownSettings = (page: Page) =>
  page.locator("[data-setting]", { hasText: "Set for this server" });
const review = (page: Page) =>
  page.getByRole("button", { name: "Review changes" });
const bar = (page: Page) =>
  page.getByRole("region", { name: "Unsaved changes" });

async function openText(page: Page) {
  await page
    .getByRole("group", { name: "Edit as" })
    .getByText("Text", { exact: true })
    .click();
  return page.getByRole("textbox", { name: "Settings as text" });
}

test.describe("the settings of one server", () => {
  test("are saved as exactly what differs", async ({ page }) => {
    await openConsoleAt(page, SFO);
    await expect(setting(page, "Send metrics every")).toHaveValue("45");
    await setting(page, "Send metrics every").fill("50");
    await expect(page.getByText("Was: 45 seconds")).toBeVisible();
    await review(page).click();

    const dialog = page.getByRole("dialog", {
      name: /^Change 1 setting of edge-sfo-01/,
    });
    await expect(dialog.getByRole("listitem")).toContainText([
      "45 seconds to 50 seconds",
    ]);
    await dialog.getByLabel("Note").fill("Less traffic");
    await confirmAndUnlock(page, dialog, "Change 1 setting");
    await expect(dialog).toBeHidden();
    await expect(setting(page, "Send metrics every")).toHaveValue("50");
    await expect(review(page)).toBeHidden();
    // Whoever looks at this server next sees why it differs.
    await expect(page.getByText("Note: Less traffic")).toBeVisible();

    const requests = await sent(page, "runtimeConfigPatches");
    const change = {
      // The empty command stays: it is not the same as no command of its own.
      candidate: {
        type: "structured",
        value: { network: { runtime_ip_argv: [] }, telemetry_interval_secs: 50 },
      },
      reason: "Less traffic",
    };
    expect(requests).toHaveLength(2);
    expect(requests[0].pathname).toMatch(/agent-sfo-01\/override\/preview$/);
    expect(requests[0].body.candidate).toEqual(change.candidate);
    expect(requests[1].pathname).toBe(APPLY);
    expect(requests[1].body).toMatchObject({
      ...change,
      confirmed: true,
      expected_desired_hash: "d".repeat(64),
      expected_override_revision: "4",
      preview_hash: "e".repeat(64),
      privilege_assertion: SIGNED,
    });
    expect(JSON.stringify(requests)).not.toContain("local-super-password");
  });

  test("go back to the default one by one", async ({ page }) => {
    await openConsoleAt(page, SFO);
    await page
      .getByRole("button", { name: "Use default: ip command" })
      .click();
    await expect(setting(page, "ip command")).toHaveValue("/sbin/ip");
    await review(page).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("listitem")).toContainText("ip command");
    await dialog.getByRole("button", { name: "Cancel" }).click();

    const [preview] = await sent(page, "runtimeConfigPatches");
    // Left out, which is how a server follows its presets and defaults.
    expect(preview.body.candidate).toEqual({
      type: "structured",
      value: { telemetry_interval_secs: 45 },
    });
  });

  test("can be removed all at once", async ({ page }) => {
    await openConsoleAt(page, SFO);
    await page.getByRole("button", { name: "Remove all changes" }).click();
    await expect(bar(page)).toContainText(
      "Everything set for this server will be removed",
    );
    await review(page).click();
    const dialog = page.getByRole("dialog", {
      name: /^Remove all changes saved for edge-sfo-01/,
    });
    await expect(dialog.getByRole("listitem")).toContainText([
      "45 seconds to 15 seconds",
    ]);
    await confirmAndUnlock(page, dialog, "Remove all changes");
    await expect(setting(page, "Send metrics every")).toHaveValue("15");
    await expect(ownSettings(page)).toHaveCount(0);

    const requests = await sent(page, "runtimeConfigPatches");
    expect(requests.at(-1)?.body.candidate).toEqual({ type: "reset" });
  });

  test("distinguish a saved document from live server evidence", async ({
    page,
  }) => {
    await openConsoleAt(page, FRA);
    const text = await openText(page);
    await text.fill("telemetry_interval_secs = 15");
    await review(page).click();
    const dialog = page.getByRole("dialog", { name: /^Save the settings/ });
    await expect(dialog).toContainText("Only the saved document changes");
    await confirmAndUnlock(page, dialog, "Save");
    await expect(
      page.getByText("The effective settings are unchanged.", { exact: false }),
    ).toBeVisible();
    await expect(page.getByText("could not be sent")).toHaveCount(0);
  });

  test("that its tunnels need cannot be changed here", async ({ page }) => {
    await openConsoleAt(page, SFO);
    const row = page.locator('[data-setting="network.apply_enabled"]');
    await expect(row).toContainText("On");
    await expect(row.getByRole("switch")).toHaveCount(0);
    await row.getByRole("link", { name: "tunnels" }).click();
    await expect(page).toHaveURL(/#\/network/);
  });

  test("that its tunnels overrule do not stand in the way of others", async ({
    page,
  }) => {
    await openConsoleAt(page, SFO, {
      runtimeConfigShadowedOverrideClientIds: ["agent-sfo-01"],
    });
    const notice = page.getByText(
      "Allow network changes: the tunnels of this server decide it now.",
    );
    await expect(notice).toBeVisible();
    await expect(
      page.locator('[data-setting="network.apply_enabled"]'),
    ).toContainText("On");
    await setting(page, "Send metrics every").fill("50");
    await review(page).click();
    const dialog = page.getByRole("dialog", { name: /^Change 1 setting/ });
    await confirmAndUnlock(page, dialog, "Change 1 setting");
    await expect(dialog).toBeHidden();
    await expect(notice).toHaveCount(0);

    // The control plane refuses a document that still holds such a value.
    for (const { body } of await sent(page, "runtimeConfigPatches")) {
      expect(body.candidate).toEqual({
        type: "structured",
        value: { network: { runtime_ip_argv: [] }, telemetry_interval_secs: 50 },
      });
    }
  });
});

test.describe("the text of one server", () => {
  test("empty means that nothing of its own is left", async ({ page }) => {
    await openConsoleAt(page, SFO);
    const text = await openText(page);
    await text.fill("");
    await review(page).click();
    // The control plane says what an empty text does, not this page.
    await expect(
      page.getByRole("dialog", { name: /^Remove all changes saved for/ }),
    ).toBeVisible();
    const [preview] = await sent(page, "runtimeConfigPatches");
    expect(preview.body.candidate).toEqual({ toml: "", type: "toml" });
  });

  test("stays as it was typed when it is refused", async ({ page }) => {
    await openConsoleAt(page, SFO, {}, () =>
      changeAnswer(page, "/override/preview", {
        change: { error: "runtime_config_override_invalid" },
        status: 400,
      }),
    );
    const text = await openText(page);
    const typed = "# keep me\ntelemetry_interval_secs = 60\n";
    await text.fill(typed);
    await review(page).click();
    await expect(bar(page)).toContainText(
      "The control plane did not accept this combination of values.",
    );
    await expect(text).toHaveValue(typed);
  });

  test("is not sent while it cannot be read", async ({ page }) => {
    await openConsoleAt(page, SFO);
    const text = await openText(page);
    const form = page
      .getByRole("group", { name: "Edit as" })
      .getByRole("button", { name: "Form" });
    for (const wrong of [
      "telemetry_interval_secs = ",
      "telemetry_interval = 60",
    ]) {
      await text.fill(wrong);
      await expect(page.getByRole("alert")).toBeVisible();
      await expect(review(page)).toBeDisabled();
      // There is no form that could show it without losing something.
      await expect(form).toBeDisabled();
      await expect(text).toHaveValue(wrong);
    }
    await text.fill("telemetry_interval_secs = 50");
    await form.click();
    await expect(setting(page, "Send metrics every")).toHaveValue("50");
    expect(await sent(page, "runtimeConfigPatches")).toEqual([]);
  });
});

test.describe("saving", () => {
  test("still counts when the page cannot be refreshed afterwards", async ({
    page,
  }) => {
    await openConsoleAt(page, SFO, {
      runtimeConfigWorkspaceRefreshFailureAfterApply: true,
    });
    await setting(page, "Send metrics every").fill("50");
    await review(page).click();
    await confirmAndUnlock(
      page,
      page.getByRole("dialog", { name: /^Change 1 setting/ }),
      "Change 1 setting",
    );
    await expect(
      page.getByText("Could not refresh. You see the last known settings."),
    ).toBeVisible();
    await expect(setting(page, "Send metrics every")).toHaveValue("50");
    await expect(bar(page)).toHaveCount(0);

    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("Could not refresh")).toHaveCount(0);
    await expect(setting(page, "Send metrics every")).toHaveValue("50");
  });

  test("never undoes what somebody else saved meanwhile", async ({ page }) => {
    await openConsoleAt(page, SFO);
    await setting(page, "Send metrics every").fill("50");
    await review(page).click();
    const dialog = page.getByRole("dialog", { name: /^Change 1 setting/ });
    await expect(dialog).toBeVisible();
    await page.evaluate(
      (path) =>
        fetch(path, {
          body: JSON.stringify({
            candidate: {
              type: "structured",
              value: { telemetry_interval_secs: 20 },
            },
            confirmed: true,
            expected_override_revision: "4",
          }),
          method: "POST",
        }),
      APPLY,
    );
    await confirmAndUnlock(page, dialog, "Change 1 setting");
    await expect(dialog).toContainText(
      "These settings changed since you opened them.",
    );
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(bar(page)).toContainText("Somebody else changed these settings");
    // The draft is still there to look at; loading the new state is a choice.
    await expect(setting(page, "Send metrics every")).toHaveValue("50");
    await page.getByRole("button", { name: "Discard mine and load it" }).click();
    await expect(setting(page, "Send metrics every")).toHaveValue("20");
  });

  test("ends on its own server when another one is opened", async ({ page }) => {
    await openConsoleAt(page, SFO);
    await setting(page, "Send metrics every").fill("50");
    await review(page).click();
    const held = await holdRequests(page, "/override/apply");
    await confirmAndUnlock(
      page,
      page.getByRole("dialog", { name: /^Change 1 setting/ }),
      "Change 1 setting",
    );
    await held.waiting();
    await setAddress(page, FRA);
    await page.getByRole("button", { name: "Leave without saving" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: /core-fra-02/ }),
    ).toBeVisible();
    await expect(setting(page, "Send metrics every")).toHaveValue("15");
    await held.release();
    await expect(
      page.getByText(/^Settings of edge-sfo-01.* are being sent|^Settings of edge-sfo-01/),
    ).toBeVisible();
    await expect(setting(page, "Send metrics every")).toHaveValue("15");
    await expect(ownSettings(page)).toHaveCount(0);
  });

  test("can go on after the unlock was cancelled", async ({ page }) => {
    await openConsoleAt(page, SFO);
    await setting(page, "Send metrics every").fill("50");
    await review(page).click();
    const dialog = page.getByRole("dialog", { name: /^Change 1 setting/ });
    await dialog.getByRole("button", { name: "Change 1 setting" }).click();
    const unlock = page.getByRole("dialog", { name: /unlock/i });
    await unlock.getByRole("button", { name: "Cancel" }).click();
    await expect(unlock).toBeHidden();
    // Neither stuck nor sent.
    await expect(
      dialog.getByRole("button", { name: "Change 1 setting" }),
    ).toBeEnabled();
    expect(await sent(page, "runtimeConfigPatches")).toHaveLength(1);
    await dialog.getByRole("button", { name: "Change 1 setting" }).click();
    await fillUnlockDialog(page);
    await expect(dialog).toBeHidden();
    expect(await sent(page, "runtimeConfigPatches")).toHaveLength(2);
  });
});

test("the presets of one server are changed and reset for it alone", async ({
  page,
}) => {
  await openConsoleAt(page, SFO);
  await page
    .getByRole("button", { name: "Change preset: Host metrics" })
    .click();
  const sheet = page.getByRole("dialog", { name: /^Host metrics on edge-sfo-01/ });
  await sheet
    .getByRole("radio", { name: /^Host-mounted Linux metrics/ })
    .check();
  await sheet.getByRole("button", { name: "Review change" }).click();
  await confirmAndUnlock(
    page,
    page.getByRole("dialog", { name: /^Use Host-mounted Linux metrics on/ }),
    "Change preset",
  );
  await expect(page.getByText("Preset changed")).toBeVisible();
  await expect(sheet).toBeHidden();

  await page
    .getByRole("button", { name: "Change preset: Host metrics" })
    .click();
  await sheet.getByRole("radio", { name: /^Default: Linux host metrics/ }).check();
  await sheet.getByRole("button", { name: "Review change" }).click();
  await page
    .getByRole("dialog", { name: /^Go back to the default on edge-sfo-01/ })
    .getByRole("button", { name: "Change preset" })
    .click();
  await expectClosed(
    page.getByRole("dialog", { name: /^Go back to the default on edge-sfo-01/ }),
    sheet,
  );

  const applied = (await sent(page, "configurationSourceOverrides")).filter(
    ({ pathname }) => pathname.endsWith("/apply"),
  );
  expect(applied.map(({ body }) => body)).toEqual([
    expect.objectContaining({
      action: "set",
      behavior: "host_metrics",
      preset_id: "00000000-0000-4000-8000-000000000011",
      privilege_assertion: SIGNED,
      target_client_ids: ["agent-sfo-01"],
    }),
    expect.objectContaining({
      action: "reset",
      behavior: "host_metrics",
      privilege_assertion: SIGNED,
      target_client_ids: ["agent-sfo-01"],
    }),
  ]);
});

test("what cannot be read is not called being checked", async ({ page }) => {
  await openConsoleAt(page, SFO, {}, () =>
    changeAnswer(page, "/api/v1/configuration-sources", { status: 503 }),
  );
  await expect(
    page.getByText("The state and the presets of this server cannot be loaded"),
  ).toBeVisible();
  await expect(page.getByText("Not known", { exact: true })).toBeVisible();
  await expect(page.getByText("Checking", { exact: true })).toHaveCount(0);
  // Without the preset in use nobody could tell what a change would replace.
  await expect(
    page.getByRole("button", { name: "Change preset: Host metrics" }),
  ).toBeDisabled();
});

test("asks the server itself what it runs", async ({ page }) => {
  await openConsoleAt(page, FRA);
  await page.getByRole("button", { name: "Compare with the server" }).click();
  const dialog = page.getByRole("dialog", { name: /^What core-fra-02.* runs/ });
  await expect(dialog).toBeVisible();
  const read = (
    await sent<{ command: string } & Record<string, unknown>>(page, "jobs")
  ).find((job) => job.command === "config_read");
  // Reading needs no unlock, so it must not ask the server for more rights.
  expect(read).toMatchObject({
    force_unprivileged: true,
    operation: { type: "config_read" },
    privileged: false,
    selector_expression: "id:agent-fra-02",
    target_client_ids: ["agent-fra-02"],
  });
  await dialog.getByRole("button", { name: "Close" }).last().click();
  await expect(dialog).toBeHidden();
});

test("a server that is busy with something else is not waited for in silence", async ({
  page,
}) => {
  await openConsoleAt(page, FRA, {}, () =>
    changeAnswer(page, "/targets", {
      change: [{ client_id: "agent-fra-02", message: null, status: "queued" }],
    }),
  );
  const compare = page.getByRole("button", { name: "Compare with the server" });
  await compare.click();
  await expect(
    page.getByText("The comparison waits for the server"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Stop waiting" }).click();
  await expect(page.getByText("The comparison waits")).toHaveCount(0);
  await expect(compare).toBeEnabled();
});

test("a tunnel that failed is named when the settings themselves arrived", async ({
  page,
}) => {
  const JOB = "c0c0c0c0-1111-4222-8333-444444444444";
  const error =
    "failed to run runtime tunnel command runtime_tunnel_add: No such file or directory (os error 2)";
  const result = {
    port_forwarding: null,
    reason: "tunnel_plan_updated",
    reconcile: {
      status: "failed",
      tunnels: [
        {
          failed_commands: [
            { argv: ["/sbin/ip", "tunnel", "add"], error, required: true },
          ],
          interface: "tunab",
          plan: "sfo-fra",
          status: "failed",
        },
      ],
    },
    removals: [],
    status: "failed",
    type: "runtime_config_sync",
  };
  await openConsoleAt(page, SFO, {}, async () => {
    await changeAnswer(page, "/runtime-config/apply-state", {
      change: [
        {
          applied_at: "2026-06-02T10:02:00Z",
          client_id: "agent-sfo-01",
          pending_error: "runtime_config_sync: tunnel_plan_updated",
          pending_job_id: JOB,
          pending_status: "failed",
          updated_at: "2026-06-02T10:04:00Z",
        },
      ],
    });
    await changeAnswer(page, "/configuration-sources", {
      change: [
        {
          behavior: "host_metrics",
          client_id: "agent-sfo-01",
          effective_preset_id: "00000000-0000-4000-8000-000000000001",
          effective_preset_name: "Linux host metrics",
          runtime_sync: { reason: "failed", state: "failed" },
          selection_origin: "default",
        },
      ],
    });
    await changeAnswer(page, `/jobs/${JOB}/outputs`, {
      change: {
        items: [
          {
            client_id: "agent-sfo-01",
            data_base64: Buffer.from(JSON.stringify(result)).toString("base64"),
            done: true,
            exit_code: 1,
            job_id: JOB,
            seq: 0,
            stream: "status",
          },
        ],
      },
    });
  });
  const state = page.locator(".cfgSync");
  await expect(state).toContainText("Could not be applied");
  await expect(state).toContainText(
    "The settings arrived, but a tunnel or port forwarding could not be set up.",
  );
  await expect(
    state.getByRole("list", { name: "What did not work" }),
  ).toContainText(
    "Tunnel sfo-fra (tunab) Could not run ip. The program is missing on this server.",
  );
  await expect(state).not.toContainText("tunnel_plan_updated");
  await state.getByRole("link", { name: "Open job" }).click();
  await expect(page).toHaveURL(new RegExp(JOB));
});

test("a search for a setting and the choice of the text go along to the next server", async ({
  page,
}) => {
  await openConsoleAt(page, SFO);
  const search = page.getByRole("searchbox", { name: "Find a setting" });
  await search.fill("latency");
  await expect(setting(page, "Send metrics every")).toHaveCount(0);
  await setAddress(page, FRA);
  await expect(
    page.getByRole("heading", { level: 1, name: /core-fra-02/ }),
  ).toBeVisible();
  await expect(search).toHaveValue("latency");
  await expect(setting(page, "Check latency every")).toBeVisible();
  await openText(page);
  await setAddress(page, SFO);
  await expect(
    page.getByRole("heading", { level: 1, name: /edge-sfo-01/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Settings as text" }),
  ).toBeVisible();
});

test("an account that may only look sees every value and cannot change one", async ({
  page,
}) => {
  await openConsoleAt(page, SFO, {
    operatorRoleOverride: "viewer",
    operatorScopesOverride: ["fleet:read", "config:read"],
  });
  await expect(
    page.getByText("Your account may not change the configuration."),
  ).toBeVisible();
  const every = page.locator('[data-setting="telemetry_interval_secs"]');
  await expect(every).toContainText("45 seconds");
  await expect(every).toContainText("Set for this server");
  await expect(
    page.locator("[data-setting] input, [data-setting] select, [data-setting] textarea"),
  ).toHaveCount(0);
  await expect(
    page.locator("[data-setting]").getByRole("button", { name: /^(On|Off|Use default)/ }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Change preset: Host metrics" }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Compare with the server" }),
  ).toBeDisabled();
  await expect(await openText(page)).not.toBeEditable();

  // Neither the lists nor a link from somebody else leads into a dead end.
  await setAddress(page, "#/config");
  await expect(
    page.getByRole("button", { name: "Change settings" }),
  ).toBeDisabled();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await setAddress(page, "#/config/change");
  await expect(
    page.getByText("Your account may not change the configuration"),
  ).toBeVisible();
  await setAddress(page, "#/config/presets/new");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await setAddress(page, "#/config/traffic/agent-sfo-01");
  const quota = page.getByLabel("Traffic quota", { exact: true });
  await expect(quota).toHaveValue("3");
  await expect(quota).toBeDisabled();
});

test("the review of one server reads well on a phone", async ({ page }) => {
  await page.setViewportSize({ height: 700, width: 360 });
  await openConsoleAt(page, SFO);
  await setting(page, "Send metrics every").fill("50");
  expect(await pageProblems(page)).toEqual([]);
  const position=await page.locator(".main").evaluate(main=>main.scrollTop);
  await review(page).focus();
  await page.keyboard.press("Enter");
  const modal=page.getByRole("dialog",{name:/Change 1 setting of edge-sfo-01/});
  await expect(modal.getByRole("heading")).toBeInViewport();
  await expect.poll(()=>modal.evaluate(root=>root.contains(document.activeElement))).toBe(true);
  expect(await pageProblems(page)).toEqual([]);
  await modal.getByRole("button",{name:"Cancel"}).click();
  await expect(review(page)).toBeFocused();
  expect(await page.locator(".main").evaluate(main=>main.scrollTop)).toBe(position);
  await expect(setting(page,"Send metrics every")).toHaveValue("50");
});
