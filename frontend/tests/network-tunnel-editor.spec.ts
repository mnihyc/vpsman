import { expect, test, type Page } from "@playwright/test";
import {
  FRA,
  GRE,
  SFO,
  button,
  dialog,
  expectNoSecrets,
  field,
  lastSent,
  pickServer,
  unfold,
  tunnelPortSpeedRules,
} from "./support/networkHelpers";
import { agents } from "./support/consoleLayoutFixtures";
import { answerWith } from "./support/runHelpers";
import { openConsole, sent, toast } from "./support/serverHelpers";

/** Creating and changing tunnels. What it suggests and refuses in detail is
    tested without a browser in network-tunnel-form.spec.ts. */

const SFO_NAME = "edge-sfo-01 (fo01)";
const FRA_NAME = "core-fra-02 (ra02)";

test.beforeEach(({ isMobile }) => {
  test.skip(isMobile, "the same form and requests on every width");
});

async function chooseBothServers(page: Page) {
  await pickServer(page, "First server", "edge-sfo-01");
  await pickServer(page, "Second server", "core-fra-02");
}

test("two servers fill in the rest, and what is reviewed is what is sent", async ({
  page,
}) => {
  await openConsole(page, "#/network/tunnels/new", {
    portSpeedRulesOverride: tunnelPortSpeedRules,
  });
  await chooseBothServers(page);
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
    "edge-sfo-01-core-fra-02",
  );
  // The slower of both servers limits the tunnel.
  await expect(page.getByLabel("Bandwidth", { exact: true })).toHaveValue(
    "400",
  );
  await page.getByLabel("Interface", { exact: true }).fill("gre70");
  const path = page.locator("details", { hasText: "How they reach each other" });
  await expect(path).toContainText("From its last connection");
  await expect(
    field(page, `${SFO_NAME} finds ${FRA_NAME} at`),
  ).toHaveValue("203.0.113.20");
  await field(page, `Address of ${SFO_NAME} itself`).fill("10.0.0.10");

  // Never written while the list knows the new tunnel but the form still shows.
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { __seenProblems: seen });
    new MutationObserver(() => {
      document
        .querySelectorAll(".fieldError, .netFoldProblem")
        .forEach((element) => seen.push(element.textContent ?? ""));
    }).observe(document.body, { childList: true, subtree: true });
  });
  await button(page, "Create and turn on").click();
  const review = dialog(page, "Create edge-sfo-01-core-fra-02 and turn it on?");
  await expect(review).toContainText("10.255.50.0/31 on edge-sfo-01 (fo01)");
  await expect(review).toContainText("400 Mbps");
  await button(review, "Create and turn on").click();
  await expect(toast(page)).toContainText("Tunnel created");
  await expect(page).toHaveURL(/#\/network\/tunnel\/bbbbbbbb-/);
  await expect(
    page.getByRole("heading", { level: 1, name: /edge-sfo-01-core-fra-02/ }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as unknown as { __seenProblems: string[] }).__seenProblems,
    ),
  ).toEqual([]);

  const request = await lastSent(page, "tunnelPlans");
  expect(request).toMatchObject({
    bandwidth_mbps: 400,
    confirmed: true,
    enabled: true,
    interface_name: "gre70",
    ipv4_tunnel: { left: "10.255.50.0", prefix_len: 31, right: "10.255.50.1" },
    kind: "gre",
    left_client_id: SFO,
    left_local_underlay: "10.0.0.10",
    left_mtu: 1476,
    left_remote_underlay: "203.0.113.20",
    name: "edge-sfo-01-core-fra-02",
    right_client_id: FRA,
    right_local_underlay: null,
    right_mtu: 1476,
    right_remote_underlay: "198.51.100.10",
    runtime_control: { manager: "agent_builtin" },
  });
  expect(request.ospf ?? null).toBeNull();
  expectNoSecrets(request);
});

test("everything that is set for a tunnel is in view, and a part can be put away", async ({
  page,
}) => {
  await openConsole(page, "#/network/tunnels/new");
  await chooseBothServers(page);
  await page.getByLabel("Type", { exact: true }).selectOption("wireguard");
  for (const label of [
    `${SFO_NAME} finds ${FRA_NAME} at`,
    `IPv4 of ${SFO_NAME}`,
    "Prefix",
    "Pick IPv4 from",
    `UDP port on ${FRA_NAME}`,
    `${SFO_NAME} sends a keepalive every`,
    "Bandwidth",
    `MTU on ${SFO_NAME}`,
    "Let in at most",
    "Short bursts up to",
  ]) {
    await expect(field(page, label), label).toBeVisible();
  }
  await expect(
    page.getByRole("radio", { name: /^My own script/ }),
  ).toBeVisible();
  // Rare parts say that there is nothing in them.
  await expect(field(page, "Routes to set")).toBeHidden();
  await expect(
    page.locator("summary", { hasText: "Commands and routes" }),
  ).toContainText("None");

  const speed = page.locator("details", { hasText: "Speed and limits" });
  await speed.locator("summary").click();
  await expect(speed.locator("summary")).toContainText(
    "100 Mbps, MTU 1420, no limits",
  );
  await page.reload();
  await expect(field(page, "Bandwidth")).toBeHidden();
  await expect(page.getByRole("radio", { name: /^vpsman/ })).toBeVisible();
  await unfold(page, "Speed and limits");
  await expect(field(page, "Bandwidth")).toBeVisible();
});

test("another type keeps what was typed for the first one", async ({
  page,
}) => {
  await openConsole(page, "#/network/tunnels/new");
  await chooseBothServers(page);
  const type = page.getByLabel("Type", { exact: true });
  await type.selectOption("wireguard");
  await field(page, `UDP port on ${SFO_NAME}`).fill("4000");
  await type.selectOption("openvpn");
  await field(page, "Port").fill("4001");
  await type.selectOption("gre");
  await expect(field(page, `UDP port on ${SFO_NAME}`)).toHaveCount(0);
  await type.selectOption("wireguard");
  await expect(field(page, `UDP port on ${SFO_NAME}`)).toHaveValue("4000");
  await type.selectOption("openvpn");
  await expect(field(page, "Port")).toHaveValue("4001");
});

test("the commands of both servers stand side by side", async ({ page }) => {
  await openConsole(page, "#/network/tunnels/new");
  await chooseBothServers(page);
  await unfold(page, "Commands and routes");
  await expect(page.getByLabel(/^Before start on edge/)).toBeVisible();
  const there = page.getByLabel(/^Before start on core/);
  await there.fill("no/full/path");
  await button(page, "Save turned off").click();
  await expect(there).toBeFocused();
  await expect(page.getByLabel(/^Before start on edge/)).toBeVisible();
});

test("a watched tunnel with a routing cost sends only what it needs", async ({
  page,
}) => {
  await openConsole(page, "#/network/tunnels/new");
  await chooseBothServers(page);
  await page.getByLabel("Name", { exact: true }).fill("external-openvpn-ospf");
  await page.getByLabel("Type", { exact: true }).selectOption("openvpn");
  await page.getByRole("radio", { name: /^Someone else, watch only/ }).check();
  // Its interface exists already, so only a person knows what it is called.
  const interfaceField = page.getByLabel("Interface", { exact: true });
  await expect(interfaceField).toHaveValue("");
  await interfaceField.fill("tunab");
  await expect(
    page.getByText("sfo-fra-gre already uses this interface on edge-sfo-01"),
  ).toBeVisible();
  await interfaceField.fill("ovpn70");
  await expect(page.getByLabel(`MTU on ${SFO_NAME}`)).toHaveCount(0);

  await page
    .getByRole("checkbox", { name: /^Look after the OSPF cost/ })
    .check();
  await expect(page.getByRole("radio", { name: /^Automatic/ })).toBeChecked();
  await page
    .getByLabel(`Command on ${SFO_NAME}`)
    .selectOption({ label: "SFO routing cost" });
  await page
    .getByLabel(`Command on ${FRA_NAME}`)
    .selectOption({ label: "FRA routing cost" });
  await page.getByLabel("Bandwidth", { exact: true }).fill("10000");
  await field(page, "Expected latency").fill("48");
  const start = page.locator(".netEditorCost");
  const thereTo = page.getByRole("group", { name: `${SFO_NAME} to ${FRA_NAME}` });
  const backTo = page.getByRole("group", { name: `${FRA_NAME} to ${SFO_NAME}` });
  await field(thereTo, "Add").fill("28");
  await field(thereTo, "Multiply by").fill("1.49");
  await expect(start).toHaveText("Starts at L110/R45");
  // A value that cannot be used never shows up as a cost.
  await field(backTo, "Multiply by").fill("0");
  await expect(start).toHaveText("Starts at L110/R?");
  await button(page, "Save turned off").click();
  await expect(page.getByText("Enter a number above 0")).toBeVisible();
  await expect(page.getByText("1 field needs a look")).toBeVisible();
  await field(backTo, "Multiply by").fill("1");

  await button(page, "Save turned off").click();
  const review = dialog(page, "Create external-openvpn-ospf, turned off?");
  await expect(review).toContainText("Someone else, watch only");
  await expect(review).toContainText("gives L110/R45");
  await expect(review).toContainText("SFO routing cost");
  await button(review, "Save turned off").click();
  await expect(toast(page)).toContainText("Tunnel created");

  const request = await lastSent(page, "tunnelPlans");
  expect(request).toMatchObject({
    bandwidth_mbps: 10000,
    confirmed: true,
    enabled: false,
    interface_name: "ovpn70",
    kind: "openvpn",
    ospf: {
      cost_floor: 5,
      left_adapter_template_id: "44444444-4444-4444-8444-444444444444",
      left_cost_multiplier: 1.49,
      left_cost_offset: 28,
      mode: "automatic",
      right_adapter_template_id: "55555555-5555-4555-8555-555555555555",
      right_cost_multiplier: 1,
      right_cost_offset: 0,
    },
    runtime_control: { manager: "external_observed" },
    runtime_topology: {},
  });
  expect(request).not.toHaveProperty("left_mtu");
  expect(request).not.toHaveProperty("right_mtu");
  // Commands stay on the server; the request only names the adapters.
  expect(JSON.stringify(request)).not.toMatch(/bird|argv|\/usr\/local/i);
});

test("a review that was closed is written again from the form", async ({
  page,
}) => {
  await openConsole(page, "#/network/tunnels/new");
  await chooseBothServers(page);
  await page.getByLabel("Name", { exact: true }).fill("managed-edge-link");
  const interfaceField = page.getByLabel("Interface", { exact: true });
  await interfaceField.fill("tun-old");
  await page.getByRole("radio", { name: /^My own script/ }).check();
  for (const server of [SFO_NAME, FRA_NAME]) {
    await page
      .getByLabel(`Script on ${server}`)
      .selectOption("33333333-3333-4333-8333-333333333333");
  }
  const review = dialog(page, /^Create managed-edge-link/);
  await button(page, "Create and turn on").click();
  await expect(review).toContainText("tun-old");
  await button(review, "Cancel").click();
  await expect(review).toHaveCount(0);
  await interfaceField.fill("tun-new");
  await button(page, "Create and turn on").click();
  await expect(review).toContainText("tun-new");
  await expect(review).not.toContainText("tun-old");
  await button(review, "Create and turn on").click();
  await expect(toast(page)).toContainText("Tunnel created");
  expect(await sent(page, "tunnelPlans")).toHaveLength(1);
  expect(await lastSent(page, "tunnelPlans")).toMatchObject({
    interface_name: "tun-new",
    name: "managed-edge-link",
    runtime_control: {
      left_adapter_template_id: "33333333-3333-4333-8333-333333333333",
      manager: "custom_adapter",
      right_adapter_template_id: "33333333-3333-4333-8333-333333333333",
    },
  });
});

test("a suggestion that arrives late leaves typed values alone", async ({
  page,
}) => {
  await openConsole(page, "#/network/tunnels/new", {
    portSpeedRulesDelayMs: 400,
  });
  await chooseBothServers(page);
  const bandwidth = page.getByLabel("Bandwidth", { exact: true });
  await bandwidth.fill("777");
  const address = field(page, `${SFO_NAME} finds ${FRA_NAME} at`);
  await address.fill("");
  await page.waitForTimeout(700);
  await expect(bandwidth).toHaveValue("777");
  await expect(address).toHaveValue("");
});

test("what somebody else saved meanwhile is neither lost nor overwritten", async ({
  page,
}) => {
  await openConsole(page, `#/network/tunnel/${GRE.id}/edit`);
  await page.getByLabel("Bandwidth", { exact: true }).fill("250");
  const newer = { ...GRE, revision: GRE.revision + 1 };
  await answerWith(
    page,
    { method: "GET", path: /\/api\/v1\/tunnel-plans$/, times: 100 },
    { body: [newer], status: 200 },
  );
  await answerWith(
    page,
    { method: "PUT", path: new RegExp(`/tunnel-plans/${GRE.id}$`) },
    { body: { error: "tunnel_plan_snapshot_stale", status: 409 }, status: 409 },
  );
  await button(page, "Save and apply").click();
  const review = dialog(page, "Save the changes to sfo-fra-gre?");
  // Only what changes stands in front, everything else is one click away.
  await expect(review).toContainText("100 Mbps");
  await expect(review).toContainText("250 Mbps");
  await button(review, "Save and apply").click();
  await expect(review.getByRole("alert")).toContainText(/changed/);
  await button(review, "Cancel").click();
  await expect(page.getByLabel("Bandwidth", { exact: true })).toHaveValue("250");
});

test("a server with a new address is pointed out where it helps", async ({
  page,
}) => {
  await openConsole(page, `#/network/tunnel/${GRE.id}`, {
    agentListOverride: agents.map((agent) =>
      agent.id === FRA ? { ...agent, last_ip: "203.0.113.99" } : agent,
    ) as never,
  });
  // Its pings fail from one side only, so the addresses may still be right.
  const notice = page.locator(".netNotices");
  await expect(notice).toContainText(
    `${FRA_NAME} connects from 203.0.113.99, but this tunnel uses 203.0.113.20 for it.`,
  );
  await notice.getByRole("link", { name: "Change the address" }).click();
  await expect(page).toHaveURL(new RegExp(`${GRE.id}/edit$`));
});

test("leaving with unsaved work asks first", async ({ page }) => {
  await openConsole(page, "#/network/tunnels/new");
  await pickServer(page, "First server", "edge-sfo-01");
  await button(page, "Cancel").click();
  const discard = page.getByRole("dialog", { name: "Discard this tunnel?" });
  await button(discard, "Keep editing").click();
  // Another page asks as well, and says what it is about.
  await page.evaluate(() => (window.location.hash = "#/network/map"));
  const question = page.getByRole("dialog");
  await expect(question).toContainText("The new tunnel has not been saved.");
  await expect(button(question, "Leave without saving")).toBeVisible();
  await button(question, "Stay here").click();
  await expect(
    page.getByRole("combobox", { name: "First server" }),
  ).toHaveValue(/edge-sfo-01/);
});
