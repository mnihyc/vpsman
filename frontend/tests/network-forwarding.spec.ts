import { expect, test, type Page } from "@playwright/test";
import {
  NYC,
  SFO,
  button,
  choice,
  chooseForRow,
  chooseForSelection,
  dialog,
  expectNoSecrets,
  expectRows,
  grid,
  openRowMenu,
  pickServer,
  row,
  selectRows,
} from "./support/networkHelpers";
import { answerWith, holdRequests } from "./support/runHelpers";
import { openConsole, sent, toast } from "./support/serverHelpers";
import { unlockPrivilegeFromTop } from "./support/consoleNavigation";

/** Port forwarding rules. Which drafts are complete, and what they send, was
    compared with the former form in bulk; here is what people see and do. */

const WEB = "4f000000-0000-4000-8000-000000000001";
const RANGE = "4f000000-0000-4000-8000-000000000002";
const STAGED = "4f000000-0000-4000-8000-000000000003";
const RETIRED = "4f000000-0000-4000-8000-000000000004";
const RULES = "#/network/port-forwarding";

type RuleRequest = {
  action: string;
  body: Record<string, unknown>;
  rule_id?: string;
};

function ruleRequests(page: Page): Promise<RuleRequest[]> {
  return sent<RuleRequest>(page, "portForwardRules");
}

function goesTo(page: Page, name: string) {
  return page
    .getByRole("radiogroup", { name: "Goes to" })
    .getByRole("radio", { name: new RegExp(`^${name}`) });
}

test.beforeEach(({ isMobile }) => {
  test.skip(isMobile, "the same form and requests on every width");
});

/* Writing a rule ------------------------------------------------------------ */

test("a new rule gets a name, is shown once more, and is sent as shown", async ({
  page,
}) => {
  await openConsole(page, `${RULES}/new`);
  const form = dialog(page, "New forwarding rule");
  await button(form, "Create and turn on").click();
  await expect(form).toContainText(/fields need a look/);
  await pickServer(form, "Server", "edge-sfo-01");
  await choice(form, "Protocol", "Both").click();
  await form.getByLabel("Incoming port").fill("not-a-port");
  await expect(form.getByRole("alert").first()).toBeVisible();
  await form.getByLabel("Incoming port").fill("8080,10000-10010");
  await form.getByLabel("Port there").fill("80,20000-20010");
  await form.getByLabel("Address or name").fill("app.internal");
  await button(form, "Look up").click();
  await form.getByRole("radio", { name: "10.20.0.21" }).check();
  await expect(form.getByLabel("Name", { exact: true })).not.toHaveValue("");
  await form.getByLabel("Name", { exact: true }).fill("Internal application");
  await button(form, "Create and turn on").click();
  const review = dialog(page, "Create Internal application and turn it on?");
  await expect(review).toContainText("8080");
  await expect(review).toContainText("10000-10010");
  await expect(review).toContainText("app.internal");
  await button(review, "Create and turn on").click();
  await expect(toast(page)).toContainText("Internal application created");
  // The new rule is open, and the list behind it has it too.
  await expect(dialog(page, "Internal application")).toContainText(
    "Waiting for the server",
  );
  const [request] = await ruleRequests(page);
  expect(request).toMatchObject({
    action: "create",
    body: {
      client_id: SFO,
      confirmed: true,
      enabled: true,
      mappings: [
        { incoming: { end: 8080, start: 8080 }, target: { end: 80, start: 80 } },
        {
          incoming: { end: 10_010, start: 10_000 },
          target: { end: 20_010, start: 20_000 },
        },
      ],
      mode: "dnat",
      name: "Internal application",
      protocol: "both",
      target_hostname: "app.internal",
      target_ip: "10.20.0.21",
    },
  });
  expectNoSecrets(request);
});

test("another kind of target keeps what was typed for the first one", async ({
  page,
}) => {
  await openConsole(page, `#/network/port-forward/${WEB}/edit`);
  const form = dialog(page, /^Edit Public web ingress/);
  await goesTo(page, "A port on this server").check();
  await expect(form.getByLabel("Address or name")).toHaveCount(0);
  await expect(
    form.getByLabel("Port on this server", { exact: true }),
  ).toHaveValue("8080,8443");
  await expect(form).toContainText("listens only on 127.0.0.1 or ::1");
  const both = choice(form, "Kind of address", "Both");
  await both.click();
  await goesTo(page, "One address").check();
  await expect(form.getByLabel("Address or name")).toHaveValue("app.internal");
  await expect(form).toContainText("come back through this server");
  await goesTo(page, "A port on this server").check();
  await expect(both).toHaveAttribute("aria-pressed", "true");
  await button(form, "Save and apply").click();
  const review = dialog(page, /^Save the changes to Public web ingress/);
  await expect(review).toContainText("This server, ports 8080, 8443");
  await button(review, "Save and apply").click();
  await expect(toast(page)).toContainText("saved");
  expect((await ruleRequests(page)).at(-1)).toMatchObject({
    action: "update",
    body: {
      adapter_definition_id: null,
      address_family: "both",
      mappings: [
        { incoming: { end: 80, start: 80 }, target: { end: 8080, start: 8080 } },
        {
          incoming: { end: 443, start: 443 },
          target: { end: 8443, start: 8443 },
        },
      ],
      masquerade: false,
      mode: "redirect",
      target_hostname: null,
      target_ip: null,
    },
  });
});

test("a name is looked up again on request, and one address has to be chosen", async ({
  page,
}) => {
  await openConsole(page, `#/network/port-forward/${WEB}/edit`);
  const form = dialog(page, /^Edit Public web ingress/);
  const save = button(form, "Save and apply");
  await expect(form).toContainText("Uses 10.20.0.15");
  const release = await holdRequests(page, {
    method: "POST",
    path: /resolve-hostname$/,
  });
  await button(form, "Look up again").click();
  await expect(save).toHaveAttribute("aria-disabled", "true");
  await form.getByLabel("Address or name").press("Enter");
  await expect(dialog(page, /^Save the changes/)).toHaveCount(0);
  await release();
  const which = form.getByRole("group", { name: "Which address?" });
  await expect(which).toBeVisible();
  // Nothing is chosen for the operator, not even when there is one answer.
  await save.click();
  await expect(form).toContainText("needs a look");
  await expect(dialog(page, /^Save the changes/)).toHaveCount(0);
  await which.getByRole("radio", { name: "2001:db8:20::21" }).check();
  await save.click();
  const review = dialog(page, /^Save the changes to Public web ingress/);
  await expect(review).toContainText("2001:db8:20::21");
  await button(review, "Save and apply").click();
  await expect(toast(page)).toContainText("saved");
  expect((await ruleRequests(page)).at(-1)?.body).toMatchObject({
    target_hostname: "app.internal",
    target_ip: "2001:db8:20::21",
  });
});

test("an address in place of a name forgets the name", async ({ page }) => {
  await openConsole(page, `#/network/port-forward/${WEB}/edit`);
  const form = dialog(page, /^Edit Public web ingress/);
  await form.getByLabel("Address or name").fill("192.0.2.44");
  await expect(form.getByRole("button", { name: /^Look up/ })).toHaveCount(0);
  await button(form, "Save and apply").click();
  const review = dialog(page, /^Save the changes/);
  await expect(review).toContainText("192.0.2.44");
  await button(review, "Save and apply").click();
  await expect(toast(page)).toContainText("saved");
  expect((await ruleRequests(page)).at(-1)?.body).toMatchObject({
    target_hostname: null,
    target_ip: "192.0.2.44",
  });
});

test("an answer that comes too late changes nothing", async ({ page }) => {
  await openConsole(page, `#/network/port-forward/${WEB}/edit`);
  const release = await holdRequests(page, {
    method: "POST",
    path: /resolve-hostname$/,
  });
  // Neither for another kind of target in the same form...
  const form = dialog(page, /^Edit Public web/);
  await button(form, "Look up again").click();
  await goesTo(page, "A port on this server").check();
  await release();
  await page.waitForTimeout(200);
  await goesTo(page, "One address").check();
  await expect(form.getByLabel("Address or name")).toHaveValue("app.internal");
  await expect(form).toContainText("Uses 10.20.0.15");
  await expect(form.getByRole("group", { name: "Which address?" })).toHaveCount(
    0,
  );

  // ...nor for another rule.
  const releaseAgain = await holdRequests(page, {
    method: "POST",
    path: /resolve-hostname$/,
  });
  await button(form, "Look up again").click();
  await page.evaluate((id) => {
    window.location.hash = `#/network/port-forward/${id}/edit`;
  }, STAGED);
  const other = dialog(page, /^Edit Staged SSH alternate/);
  await expect(other.getByLabel("Address or name")).toHaveValue("10.30.0.8");
  await releaseAgain();
  await page.waitForTimeout(200);
  await expect(other.getByLabel("Address or name")).toHaveValue("10.30.0.8");
  await expect(other.getByRole("group", { name: "Which address?" })).toHaveCount(
    0,
  );
});

test("a refusal or a lost connection keeps the form as it was", async ({
  page,
}) => {
  await openConsole(page, `#/network/port-forward/${WEB}/edit`);
  const form = dialog(page, /^Edit Public web ingress/);
  await form.getByLabel("Incoming port").fill("80,8443");
  await button(form, "Save and apply").click();
  const review = dialog(page, /^Save the changes to Public web ingress/);
  const save = { method: "PUT", path: new RegExp(`/port-forward-rules/${WEB}$`) };
  await answerWith(page, save, "no connection");
  await button(review, "Save and apply").click();
  await expect(review.getByRole("alert")).toContainText(/connection|reach/i);
  await answerWith(page, save, {
    body: { error: "port_forward_port_claim_conflict", status: 409 },
    status: 409,
  });
  await button(review, "Save and apply").click();
  const reason = "Another rule on this server already takes one of these ports.";
  await expect(review).toContainText(reason);
  await button(review, "Cancel").click();
  // The reason is now at the field where it is corrected.
  await expect(form.getByRole("alert")).toHaveText(reason);
  await expect(form.getByLabel("Incoming port")).toHaveValue("80,8443");
});

test("a script is written on the way, and the rule waits meanwhile", async ({
  page,
}) => {
  await openConsole(page, `${RULES}/new`);
  await unlockPrivilegeFromTop(page).catch(() => undefined);
  const form = dialog(page, "New forwarding rule");
  await pickServer(form, "Server", "backup-nyc-03");
  await form.getByLabel("Incoming port").fill("8090");
  await form.getByLabel("Name", { exact: true }).fill("Local application");
  await goesTo(page, "My own script").check();
  await form.getByLabel("Address or name").fill("127.0.0.1");
  await form.getByLabel("Port there").fill("8080");
  await button(form, "New adapter").click();
  const script = dialog(page, "New adapter: forwards ports");
  await expect(script.getByLabel("Apply", { exact: true })).toHaveValue(
    /\{rule_config_json\}/,
  );
  await script.getByLabel("Name", { exact: true }).fill("Local service manager");
  await button(script, "Create adapter").click();
  await expect(script).toHaveCount(0);
  await expect(form.getByLabel("Script", { exact: true })).toHaveValue(
    "36363636-3636-4636-8636-363636363636",
  );
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue(
    "Local application",
  );
  await button(form, "Create and turn on").click();
  const review = dialog(page, "Create Local application and turn it on?");
  await expect(review).toContainText("Local service manager");
  await expect(review).toContainText("its status command has to confirm");
  await button(review, "Create and turn on").click();
  await expect(toast(page)).toContainText("Local application created");
  expect((await ruleRequests(page)).at(-1)).toMatchObject({
    action: "create",
    body: {
      adapter_definition_id: "36363636-3636-4636-8636-363636363636",
      address_family: null,
      client_id: NYC,
      enabled: true,
      masquerade: false,
      mode: "custom_adapter",
      target_hostname: null,
      target_ip: "127.0.0.1",
    },
  });
  // Nothing about nftables: this rule has nothing to do with it.
  const details = dialog(page, "Local application");
  await expect(details).toContainText("Local service manager");
  await expect(details).not.toContainText(/nftables|NAT/);
});

test("connections are spread over several addresses", async ({ page }) => {
  await openConsole(page, `${RULES}/new`);
  const form = dialog(page, "New forwarding rule");
  await pickServer(form, "Server", "backup-nyc-03");
  // The rule can be ready before its server is.
  await expect(form).toContainText("The rule waits until the server can do it.");
  await form.getByLabel("Incoming port").fill("18443");
  await goesTo(page, "Several addresses").check();
  await form.getByLabel("Address 1", { exact: true }).fill("192.0.2.12");
  await form.getByLabel("Ports of address 1").fill("8000-8002");
  await goesTo(page, "A port on this server").check();
  await expect(form.getByLabel("Address 1", { exact: true })).toHaveCount(0);
  await goesTo(page, "Several addresses").check();
  await expect(form.getByLabel("Ports of address 1")).toHaveValue("8000-8002");
  await form.getByLabel("Name", { exact: true }).fill("First pool");
  await button(form, "Create and turn on").click();
  const review = dialog(page, "Create First pool and turn it on?");
  await expect(review).toContainText("192.0.2.12");
  await button(review, "Create and turn on").click();
  await expect(toast(page)).toContainText("First pool created");
  expect((await ruleRequests(page)).at(-1)?.body).toMatchObject({
    enabled: true,
    mode: "dnat",
    pool: {
      upstreams: [
        { ports: { end: 8002, start: 8000 }, target_ip: "192.0.2.12" },
      ],
    },
  });
});

/* The list ------------------------------------------------------------------- */

test("the list says where traffic goes and what is proven about it", async ({
  page,
}) => {
  await openConsole(page, RULES);
  const rules = grid(page, "Forwarding rules");
  const web = row(page, "Forwarding rules", WEB);
  await expect(web).toContainText("TCP and UDP 80, 443");
  await expect(web).toContainText("app.internal");
  await web.getByText("Active").hover();
  await expect(page.getByRole("tooltip")).toContainText(
    "The target itself is not tested.",
  );
  await rules.getByLabel("Search rules").fill("app.internal");
  await expect(row(page, "Forwarding rules", STAGED)).toHaveCount(0);
  await expectRows(page, "Forwarding rules", [WEB]);
  await web.getByRole("link").first().click();
  const details = dialog(page, "Public web ingress");
  await expect(details).toContainText("app.internal");
  await details.locator("summary", { hasText: "Technical details" }).click();
  await expect(details).toContainText("DNAT");
  await expect(details).toContainText("v1.1.3");
  await expect(details).toContainText("Rules found on the server");
});

test("an action on several rules takes exactly those it fits", async ({
  page,
}) => {
  await openConsole(page, RULES);
  await selectRows(page, "Forwarding rules", [WEB, RANGE, STAGED, RETIRED]);
  // A rule that is being removed takes nothing at all.
  for (const [action, question] of [
    ["Turn on", "Turn on Staged SSH alternate?"],
    ["Send again", "Send again 3 rules?"],
    ["Delete", "Delete 3 rules?"],
  ]) {
    await chooseForSelection(page, action);
    const asked = dialog(page, question);
    await expect(asked).not.toContainText("Retired DNS relay");
    await button(asked, "Cancel").click();
    await expect(asked).toHaveCount(0);
  }
  await chooseForSelection(page, "Turn off");
  // One is off already and one is being removed.
  const review = dialog(page, "Turn off 2 rules?");
  await expect(review).toContainText("Public web ingress");
  await expect(review).not.toContainText("Staged SSH alternate");
  await button(review, "Turn off 2 rules").click();
  await expect(toast(page)).toContainText("2 rules turned off");
  const [request] = await ruleRequests(page);
  expect(request).toMatchObject({ action: "bulk", body: { action: "disable" } });
  expect(
    (request.body.items as Array<{ id: string }>).map(({ id }) => id).sort(),
  ).toEqual([WEB, RANGE]);
});

test("a rule stays until its server confirms that it is gone", async ({
  page,
}) => {
  await openConsole(page, RULES);
  await chooseForRow(page, "Forwarding rules", WEB, "Delete rule");
  const known = dialog(page, "Delete Public web ingress?");
  await expect(known).toContainText(
    "stays in the list as being removed until edge-sfo-01 (fo01) confirms it",
  );
  await button(known, "Delete rule").click();
  await expect(row(page, "Forwarding rules", WEB)).toContainText("Being removed");

  // Nothing was ever sent for a draft, so there is nothing to wait for.
  await chooseForRow(page, "Forwarding rules", STAGED, "Delete rule");
  const draft = dialog(page, "Delete Staged SSH alternate?");
  await expect(draft).toContainText("It was never turned on");
  await button(draft, "Delete rule").click();
  await expect(row(page, "Forwarding rules", STAGED)).toHaveCount(0);
});

test("a rule that is being removed can only be forgotten, with a reason", async ({
  page,
}) => {
  await openConsole(page, `#/network/port-forward/${RETIRED}`);
  const details = dialog(page, "Retired DNS relay");
  await expect(button(details, "Edit")).toHaveCount(0);
  await button(details, "Forget rule").click();
  const question = dialog(page, "Forget Retired DNS relay?");
  await expect(question).toContainText("without proof that");
  await expect(button(question, "Forget rule")).toBeDisabled();
  await question
    .getByLabel("Why does the server not come back?")
    .fill("Server was canceled");
  await button(question, "Forget rule").click();
  // What is gone does not leave a "not found" behind.
  await expect(page).toHaveURL(/#\/network\/port-forwarding$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(toast(page)).toContainText("Retired DNS relay forgotten");
  expect((await ruleRequests(page)).at(-1)).toMatchObject({
    action: "forget",
    body: { confirmed: true, reason: "Server was canceled" },
    rule_id: RETIRED,
  });
});

test("a change that is saved but not sent offers to send it again", async ({
  page,
}) => {
  await openConsole(page, RULES);
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await original(input, init);
      const url = input instanceof Request ? input.url : String(input);
      if (!url.endsWith("/disable")) return response;
      const body = (await response.json()) as Record<string, unknown>;
      const sync = {
        error: "Agent command queue is full",
        job_id: null,
        status: "queue_failed",
      };
      return new Response(JSON.stringify({ ...body, sync }), {
        headers: { "Content-Type": "application/json" },
        status: response.status,
      });
    };
  });
  await chooseForRow(page, "Forwarding rules", WEB, "Turn off");
  await button(dialog(page, "Turn off Public web ingress?"), "Turn off").click();
  const report = page.locator(".netNotices");
  await expect(report).toContainText(
    "Public web ingress turned off, but the server was not told",
  );
  await expect(report).toContainText(
    "edge-sfo-01 (fo01): Agent command queue is full.",
  );
  await expect(button(report, "Send again")).toBeVisible();
});

test("without the right to change the network rules can be read, not changed", async ({
  page,
}) => {
  await openConsole(page, RULES, {
    operatorRoleOverride: "operator",
    operatorScopesOverride: ["network:read", "vps:read"],
  });
  await expect(button(page, "Forward a port")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  const menu = await openRowMenu(page, "Forwarding rules", WEB);
  await expect(menu.getByRole("menuitem", { name: "Edit" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await page.keyboard.press("Escape");
  await row(page, "Forwarding rules", WEB).getByRole("link").first().click();
  await expect(dialog(page, "Public web ingress")).toContainText("app.internal");
});

test("a list that cannot be read says so and keeps what is known", async ({
  page,
}) => {
  await openConsole(page, RULES);
  await expect(row(page, "Forwarding rules", WEB)).toBeVisible();
  await answerWith(
    page,
    { method: "GET", path: /\/port-forward-rules$/, times: 100 },
    "no connection",
  );
  await button(page, "Refresh").click();
  const notice = page.locator(".netNotices");
  await expect(notice).toBeVisible();
  await expect(button(notice, "Try again")).toBeVisible();
  await expect(row(page, "Forwarding rules", WEB)).toBeVisible();
});
