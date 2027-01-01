import { expect, test, type Page } from "@playwright/test";
import { networkAdapterDefinitions } from "./support/configurationSourceFixtures";
import {
  button,
  chooseForRow,
  dialog,
  grid,
  openRowMenu,
  row,
  unlockWhenAsked,
} from "./support/networkHelpers";
import { requestCount } from "./support/runHelpers";
import { expectSigned, openConsole, sent, toast } from "./support/serverHelpers";

/** The operator's own commands: what is saved, and what has to be signed. */

const LIFECYCLE = "33333333-3333-4333-8333-333333333333";
const ROUTING = "44444444-4444-4444-8444-444444444444";
const FORWARDING = "36363636-3636-4636-8636-363636363636";
const ADAPTERS = "#/network/adapters";

type Mutation = { action: string; body: Record<string, unknown> };

function mutations(page: Page): Promise<Mutation[]> {
  return sent<Mutation>(page, "networkAdapterMutations");
}

const forwardingCommands = Object.fromEntries(
  ["apply", "remove", "status"].map((action) => [
    `${action}_command`,
    {
      argv: [
        "/opt/operator/forwarding",
        action,
        "{forwarding_type}",
        "{rule_config_json}",
      ],
      max_output_bytes: 16_384,
      max_timeout_secs: 60,
    },
  ]),
);

test.beforeEach(async ({ isMobile, page }) => {
  test.skip(isMobile, "the same form and requests on every width");
  await openConsole(page, ADAPTERS, {
    networkAdapterDefinitionsOverride: [
      ...networkAdapterDefinitions,
      {
        adapter_kind: "port_forward",
        created_at: "2026-06-02T10:00:00Z",
        // Saved by an older version: it has a field that is no longer accepted.
        definition: {
          contract_version: 1,
          ...forwardingCommands,
          pool_capabilities: {},
        },
        description: "Our own forwarding service",
        id: FORWARDING,
        name: "Forwarding service",
        updated_at: "2026-06-02T10:00:00Z",
      },
    ],
  });
});

test("an adapter shows what it is for, who uses it and its commands", async ({
  page,
}) => {
  const routing = row(page, "Adapters", ROUTING);
  await expect(routing).toContainText("Sets a routing cost");
  await expect(routing).toContainText("1 tunnel");
  await expect(row(page, "Adapters", LIFECYCLE)).toContainText("Not used");
  await routing.getByRole("link").first().click();
  const details = dialog(page, "SFO routing cost");
  await expect(details.getByRole("link", { name: "sfo-fra-gre" })).toBeVisible();
  await expect(details).toContainText("Read the cost");
  await expect(details).toContainText("Last cost 14");
  await expect(details).toContainText("Left · edge-sfo-01");
  await expect(details).toContainText("Peer core-fra-02");
  await expect(details).toContainText("Verify again");
  await expect(details).toContainText("{desired_cost}");
  await details.getByRole("link", { name: "sfo-fra-gre" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: /sfo-fra-gre/ }),
  ).toBeVisible();
});

test("a new name restarts nothing, and an adapter in use cannot be deleted", async ({
  page,
}) => {
  await chooseForRow(page, "Adapters", ROUTING, "Rename");
  const form = dialog(page, "Rename SFO routing cost");
  await expect(form).toContainText("Nothing is restarted.");
  await expect(form.getByLabel("Read the cost")).toHaveCount(0);
  await form.getByLabel("Name", { exact: true }).fill("SFO routing daemon");
  await form.getByLabel("Description").fill("Ours, on every router");
  await button(form, "Save").click();
  await expect(toast(page)).toContainText("Adapter saved");
  const requests = await mutations(page);
  expect(requests.map(({ action }) => action)).toEqual(["metadata"]);
  expect(Object.keys(requests[0].body).sort()).toEqual([
    "description",
    "expected_updated_at",
    "name",
  ]);
  expect(requests[0].body).toMatchObject({
    description: "Ours, on every router",
    name: "SFO routing daemon",
  });

  await chooseForRow(page, "Adapters", LIFECYCLE, "Delete");
  await button(dialog(page, "Delete Tunnel lifecycle v1?"), "Delete adapter").click();
  await expect(row(page, "Adapters", LIFECYCLE)).toHaveCount(0);
  const menu = await openRowMenu(page, "Adapters", ROUTING);
  const remove = menu.getByRole("menuitem", { name: /^Delete/ });
  await expect(remove).toHaveAttribute("aria-disabled", "true");
  await expect(menu).toContainText("Used by 1 tunnel");
});

test("commands are compared, signed and saved exactly as they were reviewed", async ({
  page,
}) => {
  await chooseForRow(page, "Adapters", ROUTING, "Edit commands");
  const form = dialog(page, "Edit SFO routing cost");
  const command = form.getByLabel("Set the cost", { exact: true });
  const first = `${await command.inputValue()}\n--reviewed`;
  await command.fill(first);
  await button(form, "Review changes").click();
  await unlockWhenAsked(page);
  const review = dialog(page, "Change the commands of SFO routing cost?");
  await expect(review).toContainText("sfo-fra-gre");
  await expect(review).toContainText("edge-sfo-01 (fo01)");
  // Only what runs a tunnel or a rule is stopped and started again.
  await expect(review).toContainText("Nothing runs right now.");
  await expect(review.getByRole("group", { name: "Changes" })).toContainText(
    "--reviewed",
  );
  await button(review, "Cancel").click();

  const second = `${first}\n--final`;
  await command.fill(second);
  await button(form, "Review changes").click();
  await button(review, "Save commands").click();
  await expect(toast(page)).toContainText("Commands saved");
  await expect(form).toHaveCount(0);
  const requests = await mutations(page);
  expect(requests.map(({ action }) => action)).toEqual([
    "preview",
    "preview",
    "update",
  ]);
  expect(requests[2].body).toMatchObject({
    definition: { update_command: { argv: second.split("\n") } },
    // The answer to the second question, not to the first one.
    review_hash: "2".padStart(64, "0"),
  });
  expectSigned(requests[2].body);
  expect(await requestCount(page, "POST", /runtime-config|ospf.*apply/)).toBe(0);
});

test("commands that did not change need no review and no unlock", async ({
  page,
}) => {
  await chooseForRow(page, "Adapters", LIFECYCLE, "Edit commands");
  const form = dialog(page, "Edit Tunnel lifecycle v1");
  const review = button(form, "Review changes");
  await expect(review).toBeDisabled();
  // Typed and taken back again.
  const check = form.getByLabel("Check", { exact: true });
  const stored = await check.inputValue();
  await check.fill(`${stored}\n--verbose`);
  await check.fill(stored);
  await review.click();
  await expect(form).toContainText("The commands are the same as before");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  expect((await mutations(page)).map(({ action }) => action)).toEqual([
    "preview",
  ]);
});

test("commands of an older version are saved in the current form", async ({
  page,
}) => {
  await chooseForRow(page, "Adapters", FORWARDING, "Edit commands");
  const form = dialog(page, "Edit Forwarding service");
  const changed = {
    ...forwardingCommands.apply_command,
    argv: [
      "/opt/operator/updated-forwarding",
      "apply",
      "{forwarding_type}",
      "{rule_config_json}",
    ],
    max_timeout_secs: 90,
  };
  await form.getByLabel("Apply", { exact: true }).fill(changed.argv.join("\n"));
  await form.getByLabel("Time limit of Apply").fill("90");
  await button(form, "Review changes").click();
  await unlockWhenAsked(page);
  const review = dialog(page, "Change the commands of Forwarding service?");
  await expect(review).toContainText("Nothing uses this adapter yet");
  await button(review, "Save commands").click();
  await expect(toast(page)).toContainText("Commands saved");
  const definition = {
    contract_version: 2,
    ...forwardingCommands,
    apply_command: changed,
  };
  const requests = await mutations(page);
  expect(requests.map(({ action }) => action)).toEqual(["preview", "update"]);
  for (const request of requests) {
    expect(request.body.definition).toEqual(definition);
  }
});

test("a new adapter for tunnels leaves out the commands that stay empty", async ({
  page,
}) => {
  await button(page, "New adapter").click();
  await page.getByRole("menuitem", { name: /^Runs a tunnel/ }).click();
  const form = dialog(page, "New adapter: runs a tunnel");
  const start = form.getByLabel(/^Start/);
  // An example to change, so nobody has to guess what a command looks like.
  await expect(start).toHaveValue(/^\/opt\/operator\/tunnel-adapter\nstart\n/);
  await form.getByLabel("Name", { exact: true }).fill("Custom lifecycle");
  await start.fill("");
  await button(form, "Create adapter").click();
  await expect(form).toContainText("Give a command for Start or for Restart");
  await form
    .getByLabel(/^Restart/)
    .fill("/opt/operator/tunnel-adapter\nrestart");
  await button(form, "Create adapter").click();
  await expect(toast(page)).toContainText("Adapter created");
  await expect(grid(page, "Adapters")).toContainText("Custom lifecycle");
  const [request] = await mutations(page);
  expect(request).toMatchObject({
    action: "create",
    body: {
      adapter_kind: "runtime_tunnel",
      definition: {
        cleanup_command: {
          argv: ["/opt/operator/tunnel-adapter", "cleanup", "--interface", "{interface}"],
        },
        contract_version: 1,
        manager: "custom_adapter",
        restart_command: { argv: ["/opt/operator/tunnel-adapter", "restart"] },
      },
      name: "Custom lifecycle",
    },
  });
  expect(Object.keys(request.body.definition as object).sort()).toEqual([
    "cleanup_command",
    "contract_version",
    "manager",
    "restart_command",
    "status_command",
  ]);
});

test("an empty line in a command is refused before anything is sent", async ({
  page,
}) => {
  await button(page, "New adapter").click();
  await page.getByRole("menuitem", { name: /^Sets a routing cost/ }).click();
  const form = dialog(page, "New adapter: sets a routing cost");
  await form.getByLabel("Name", { exact: true }).fill("Direct routing cost");
  const read = form.getByLabel("Read the cost", { exact: true });
  const example = await read.inputValue();
  await read.fill("/opt/operator/routing-cost\nstatus\n\n--plan-id\n{plan_id}");
  await button(form, "Create adapter").click();
  await expect(form).toContainText(
    "Remove the empty line. Every line is one argument",
  );
  expect(await mutations(page)).toEqual([]);
  await read.fill(example);
  await button(form, "Create adapter").click();
  await expect(form).toHaveCount(0);
  const limits = { max_output_bytes: 16_384, max_timeout_secs: 30 };
  const tunnel = [
    "--plan-id",
    "{plan_id}",
    "--interface",
    "{interface}",
    "--side",
    "{endpoint_side}",
  ];
  expect(await mutations(page)).toEqual([
    {
      action: "create",
      body: {
        adapter_kind: "routing_cost",
        definition: {
          contract_version: 2,
          status_command: {
            argv: ["/opt/operator/routing-cost", "status", ...tunnel],
            ...limits,
          },
          update_command: {
            argv: [
              "/opt/operator/routing-cost",
              "apply",
              ...tunnel,
              "--cost",
              "{desired_cost}",
            ],
            ...limits,
          },
        },
        description: null,
        name: "Direct routing cost",
      },
    },
  ]);
});
