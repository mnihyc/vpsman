import { expect, type Page, test } from "@playwright/test";
import {
  expectPrivilegeAssertion,
  problemsAtRest,
  reads,
  received,
} from "./support/accessHelpers";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import {
  fillUnlockDialog,
  openListedPage,
  waitForConsoleShell,
  waitForPageReady,
} from "./support/consoleNavigation";

const PRIVATE_KEY =
  "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20";
const PUBLIC_KEY =
  "fffefdfcfbfaf9f8f7f6f5f4f3f2f1f0efeeedecebeae9e8e7e6e5e4e3e2e1e0";
const KEYS = "#/settings/server-keys";

async function openKeys(
  page: Page,
  address = KEYS,
  options: Parameters<typeof installConsoleApiMock>[1] = {},
) {
  await installConsoleApiMock(page, { storedAuthSession: true, ...options });
  await page.goto(`/${address}`);
  await waitForConsoleShell(page);
  await waitForPageReady(page);
}

/** Every key made in this page is the one above. */
async function fixCreatedKey(page: Page) {
  await page.evaluate(
    ({ privateHex, publicHex }) => {
      const base64Url = (hex: string) =>
        btoa(
          String.fromCharCode(
            ...(hex.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16)),
          ),
        )
          .replace(/\+/g, "-")
          .replace(/\//g, "_")
          .replace(/=+$/g, "");
      const { subtle } = window.crypto;
      const generateKey = subtle.generateKey.bind(subtle);
      const exportKey = subtle.exportKey.bind(subtle);
      const part = (role: string) => ({ __role: role }) as unknown as CryptoKey;
      Object.defineProperty(subtle, "generateKey", {
        configurable: true,
        value: (async (...args: Parameters<typeof generateKey>) => {
          const [algorithm] = args;
          const name =
            typeof algorithm === "string" ? algorithm : algorithm.name;
          return name === "X25519"
            ? { privateKey: part("private"), publicKey: part("public") }
            : generateKey(...args);
        }) as typeof subtle.generateKey,
      });
      Object.defineProperty(subtle, "exportKey", {
        configurable: true,
        value: (async (...args: Parameters<typeof exportKey>) => {
          const role = (args[1] as unknown as { __role?: string }).__role;
          if (args[0] !== "jwk" || !role) return exportKey(...args);
          return {
            crv: "X25519",
            ext: true,
            kty: "OKP",
            x: base64Url(publicHex),
            ...(role === "private" ? { d: base64Url(privateHex) } : {}),
          };
        }) as typeof subtle.exportKey,
      });
    },
    { privateHex: PRIVATE_KEY, publicHex: PUBLIC_KEY },
  );
}

/** The clipboard of the test browser is not available without a permission. */
async function setClipboard(page: Page, works: boolean) {
  await page.evaluate((works) => {
    const store = window as unknown as { __copied: string[] };
    store.__copied = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (!works) throw new Error("Clipboard permission denied");
          store.__copied.push(text);
        },
      },
    });
  }, works);
}

const main = (page: Page) => page.getByRole("main");
const sheet = (page: Page, name: RegExp | string) =>
  page.getByRole("dialog", { name });

async function rowMenu(page: Page, serverId: string) {
  const row = main(page).locator(`[data-row-id="${serverId}"]`);
  await row.hover();
  await row.getByRole("button", { name: /^Actions for/ }).click();
}

test("adding a server ends with its install command, once", async ({ page }) => {
  test.setTimeout(60_000);
  await openKeys(page);
  await fixCreatedKey(page);
  await setClipboard(page, true);
  await main(page).getByRole("button", { name: "Add server" }).click();

  const form = sheet(page, "Add server");
  await expect(form.getByLabel(/^Name/)).toBeFocused();
  // The next free ID is filled in; nobody has to think of one.
  await expect(form).toContainText("Leave it empty to use v-1.");
  const id = form.getByLabel("Server ID", { exact: true });
  await expect(id).toHaveValue("v-1");
  await id.fill("agent tokyo");
  await form.getByRole("button", { name: "Add server" }).click();
  await expect(form).toContainText("Use letters, digits and . _ : - only.");
  await expect(id).toBeFocused();
  expect(await received(page, "agentIdentities")).toEqual([]);

  await id.fill("agent-tokyo-04");
  await form.getByLabel(/^Name/).fill("edge-tokyo-04");
  const tags = form.getByLabel(/^Tags/);
  for (const tag of ["country:JP", "role:edge"]) {
    await tags.fill(tag);
    await tags.press("Enter");
  }
  expect(await problemsAtRest(page)).toEqual([]);
  await form.getByRole("button", { name: "Add server" }).click();
  // Unlocking is part of the way, and the form goes on by itself.
  await fillUnlockDialog(page);

  const install = sheet(page, "Install edge-tokyo-04");
  await expect(install).toContainText("Added with server ID agent-tokyo-04.");
  const requests = await received(page, "agentIdentities");
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    client_id: "agent-tokyo-04",
    client_public_key_hex: PUBLIC_KEY,
    confirmed: true,
    display_name: "edge-tokyo-04",
    replace_existing_key: false,
    tags: ["country:JP", "role:edge"],
  });
  expectPrivilegeAssertion(requests[0]);
  // The private key stays in this browser.
  expect(JSON.stringify(requests)).not.toContain(PRIVATE_KEY);

  const command = install.locator("pre").first();
  for (const part of [
    "https://raw.githubusercontent.com/mnihyc/vpsman/main/deploy/install-agent.sh",
    "VPSMAN_INSTALL_MODE='root'",
    "VPSMAN_AGENT_CLIENT_ID='agent-tokyo-04'",
    `VPSMAN_AGENT_NOISE_PRIVATE_KEY_HEX='${PRIVATE_KEY}'`,
    `VPSMAN_GATEWAY_SERVER_PUBLIC_KEY_HEX='${"1".repeat(64)}'`,
    "VPSMAN_GATEWAY_ENDPOINTS='primary=gw.example.com:9443=10'",
  ]) {
    await expect(command).toContainText(part);
  }
  // Tooltips and labels end up in screenshots and logs of other tools.
  expect(
    await page.evaluate(
      (secret) =>
        [...document.querySelectorAll("*")].filter((element) =>
          element
            .getAttributeNames()
            .some((name) => element.getAttribute(name)?.includes(secret)),
        ).length,
      PRIVATE_KEY,
    ),
  ).toBe(0);
  expect(await problemsAtRest(page)).toEqual([]);

  await install.getByRole("button", { name: "Files only" }).click();
  await expect(command).toContainText("VPSMAN_INSTALL_MODE='unprivileged'");
  await expect(command).toContainText("VPSMAN_AGENT_ENABLE_SERVICE='0'");
  await expect(install).toContainText("Then start the agent in the same folder");

  // Closing would lose the only copy of the key.
  await install.getByRole("button", { name: "Close" }).last().click();
  const question = sheet(page, "Close without copying the install command?");
  await question.getByRole("button", { name: "Keep it open" }).click();
  await install.getByRole("button", { name: "Copy command" }).click();
  await expect(install.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as unknown as { __copied: string[] }).__copied,
    ),
  ).toEqual([(await command.textContent())?.trim()]);
  await install.getByRole("button", { name: "Close" }).last().click();
  await expect(install).toBeHidden();
  await expect(main(page)).not.toContainText(PRIVATE_KEY);
});

test("the install command follows the connection settings", async ({ page }) => {
  await openKeys(page);
  await main(page).getByRole("button", { name: "Add server" }).click();
  await sheet(page, "Add server")
    .getByRole("button", { name: "Add server" })
    .click();
  await fillUnlockDialog(page);
  const install = sheet(page, "Install v-1");
  const key = install.getByLabel("Gateway public key");
  const addresses = install.getByLabel("Gateway addresses");
  const command = install.getByText(/VPSMAN_GATEWAY_ENDPOINTS=/);
  await expect(command).toBeVisible();

  // Nothing half right can be copied.
  await key.fill("not-a-key");
  await expect(key).toHaveAttribute("aria-invalid", "true");
  await expect(command).toHaveCount(0);
  await expect(install.getByRole("button", { name: "Copy command" })).toHaveCount(0);
  await key.fill("1".repeat(64));
  await addresses.fill("2001:db8::1:9443");
  await expect(addresses).toHaveAttribute("aria-invalid", "true");
  await expect(command).toHaveCount(0);

  // Tried in this order: the first one is the new one.
  await addresses.fill("[2001:db8::5]:9443\ngw.example.com:9443");
  await expect(command).toContainText("2001:db8::5:9443=[2001:db8::5]:9443=10");
  await install.getByRole("button", { name: "Save for the next servers" }).click();
  await expect(page.getByText("Saved for the next servers")).toBeVisible();
  expect((await received(page, "operatorPreferences")).at(-1)).toMatchObject({
    gateway_endpoints:
      "2001:db8::5:9443=[2001:db8::5]:9443=10\nprimary=gw.example.com:9443=20",
    gateway_server_public_key_hex: "1".repeat(64),
  });
});

test("a blocked clipboard does not count as a copy", async ({ page }) => {
  await openKeys(page);
  await setClipboard(page, false);
  await main(page).getByRole("button", { name: "Add server" }).click();
  await sheet(page, "Add server")
    .getByRole("button", { name: "Add server" })
    .click();
  await fillUnlockDialog(page);
  const install = sheet(page, "Install v-1");
  await install.getByRole("button", { name: "Copy command" }).click();
  await expect(page.getByText("Could not copy")).toBeVisible();
  await install.getByRole("button", { name: "Close" }).last().click();
  await expect(
    sheet(page, "Close without copying the install command?"),
  ).toBeVisible();
});

test("with a public key of their own, nobody gets a command", async ({
  page,
}) => {
  await openKeys(page);
  await main(page).getByRole("button", { name: "Add server" }).click();
  const form = sheet(page, "Add server");
  const tags = form.getByLabel(/^Tags/);
  await tags.fill("role:edge");
  await tags.press("Enter");
  // Closes the suggestions only, not the sheet.
  await tags.press("Escape");
  await form.getByLabel("Use my own public key").check();
  await form.getByLabel("Public key", { exact: true }).fill("abc");
  await form.getByRole("button", { name: "Add server" }).click();
  await expect(form).toContainText("This is not a public key.");
  await form.getByLabel("Public key", { exact: true }).fill("2".repeat(64));
  // Switched off and on again, the key is still there.
  await form.getByLabel("Use my own public key").uncheck();
  await form.getByLabel("Use my own public key").check();
  await expect(form.getByLabel("Public key", { exact: true })).toHaveValue(
    "2".repeat(64),
  );
  await form.getByRole("button", { name: "Add server" }).click();
  await fillUnlockDialog(page);

  const install = sheet(page, "Install v-1");
  await expect(install).toContainText(
    "this console does not know the private key",
  );
  await expect(install.locator("pre")).toHaveCount(0);
  expect((await received(page, "agentIdentities")).at(-1)).toMatchObject({
    client_id: "v-1",
    client_public_key_hex: "2".repeat(64),
    display_name: null,
  });

  // Servers come in batches: the tags stay, everything else starts again.
  await install.getByRole("button", { name: "Add another" }).click();
  await expect(form).toContainText("role:edge");
  await expect(form.getByLabel(/^Name/)).toHaveValue("");
});

test("the form waits for the next free ID and stops nothing behind it", async ({
  page,
}) => {
  await openKeys(page, "#/settings/team");
  await expect(
    main(page).getByRole("button", { name: "Add operator" }),
  ).toBeVisible();
  await page.evaluate((address) => {
    const store = window as unknown as { __answer: () => void };
    const held = new Promise<void>((resolve) => {
      store.__answer = resolve;
    });
    const mocked = window.fetch;
    window.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (/\/(auth\/me|key-lifecycle\/report)$/.test(url)) await held;
      return mocked(input, init);
    };
    window.location.hash = address;
  }, KEYS);
  await main(page).getByRole("button", { name: "Add server" }).click();
  const form = sheet(page, "Add server");
  const add = form.getByRole("button", { name: "Add server" });
  await expect(add).toBeDisabled();
  await expect(form).toContainText("Leave it empty to use the next free ID.");

  await page.evaluate(() =>
    (window as unknown as { __answer: () => void }).__answer(),
  );
  await expect(add).toBeEnabled();
  await expect(form).toContainText("Leave it empty to use v-1.");
  await form.getByRole("button", { name: "Cancel" }).click();
  for (const path of [
    "/api/v1/client-key-revocations",
    "/api/v1/gateway-sessions",
  ]) {
    await expect.poll(() => reads(page, path), path).not.toHaveLength(0);
  }
});

test("the sheet says when the new server has connected", async ({ page }) => {
  await openKeys(page);
  await setClipboard(page, true);
  await main(page).getByRole("button", { name: "Add server" }).click();
  await sheet(page, "Add server")
    .getByRole("button", { name: "Add server" })
    .click();
  await fillUnlockDialog(page);
  const install = sheet(page, "Install v-1");
  await expect(install).toContainText("Waiting for the server to connect");

  await page.evaluate(() => {
    const store = window as unknown as { __vpsmanTestWebSockets: EventTarget[] };
    const mocked = window.fetch;
    window.fetch = async (input, init) => {
      const response = await mocked(input, init);
      const url = input instanceof Request ? input.url : String(input);
      if (!url.includes("/api/v1/fleet/snapshot")) return response;
      const snapshot = await response.json();
      const agents = snapshot.agents.data as Array<Record<string, unknown>>;
      agents.push({
        ...agents[0],
        display_name: "v-1",
        id: "v-1",
        last_ip: "203.0.113.77",
        last_seen_at: "2026-06-02T10:00:00Z",
        process_incarnation_id: "first-process",
        status: "online",
      });
      return new Response(JSON.stringify(snapshot), {
        headers: { "content-type": "application/json" },
      });
    };
    store.__vpsmanTestWebSockets.at(-1)?.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({
          client_id: "v-1",
          gateway_id: "gateway-test",
          type: "agent_updated",
        }),
      }),
    );
  });
  await expect(install).toContainText("Connected from 203.0.113.77");
  // The key has done its work: closing needs no question any more.
  await install.getByRole("button", { name: "Close" }).last().click();
  await expect(install).toBeHidden();
});

test("a registration whose answer got lost is finished, not repeated", async ({
  page,
}) => {
  await openKeys(page);
  await fixCreatedKey(page);
  // The first answer is lost although the server was added; the second try
  // is told that the ID is taken, by exactly the key that was sent.
  await page.evaluate(
    async ({ publicHex }) => {
      const key = Uint8Array.from(publicHex.match(/../g) ?? [], (pair) =>
        Number.parseInt(pair, 16),
      );
      const digest = await window.crypto.subtle.digest("SHA-256", key);
      const fingerprint = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      const mocked = window.fetch;
      let attempts = 0;
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        const json = (body: unknown, status = 200) =>
          new Response(JSON.stringify(body), {
            headers: { "content-type": "application/json" },
            status,
          });
        if (url.includes("/api/v1/agent-identities")) {
          await mocked(input, init);
          attempts += 1;
          return attempts === 1
            ? json({ error: "gateway_timeout" }, 504)
            : json({ error: "client_id_already_registered" }, 409);
        }
        if (url.includes("/api/v1/key-lifecycle/report") && attempts > 0) {
          const report = await (await mocked(input, init)).json();
          report.clients.push({
            ...report.clients[0],
            client_id: "v-1",
            current_public_key_sha256_hex: fingerprint,
          });
          return json(report);
        }
        return mocked(input, init);
      };
    },
    { publicHex: PUBLIC_KEY },
  );
  await main(page).getByRole("button", { name: "Add server" }).click();
  const form = sheet(page, "Add server");
  await form.getByRole("button", { name: "Add server" }).click();
  await fillUnlockDialog(page);
  await expect(form).toContainText("The server was not added");
  await form.getByRole("button", { name: "Add server" }).click();

  const install = sheet(page, "Install v-1");
  await expect(install.locator("pre").first()).toContainText(PRIVATE_KEY);
  const sent = await received<{ client_public_key_hex: string }>(
    page,
    "agentIdentities",
  );
  expect(sent.map((request) => request.client_public_key_hex)).toEqual([
    PUBLIC_KEY,
    PUBLIC_KEY,
  ]);
});

test("a taken ID is explained where it stands", async ({ page }) => {
  await openKeys(page);
  await page.evaluate(() => {
    const mocked = window.fetch;
    window.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      return url.includes("/api/v1/agent-identities")
        ? new Response(
            JSON.stringify({ error: "client_id_already_registered" }),
            { headers: { "content-type": "application/json" }, status: 409 },
          )
        : mocked(input, init);
    };
  });
  await main(page).getByRole("button", { name: "Add server" }).click();
  const form = sheet(page, "Add server");
  const id = form.getByLabel("Server ID", { exact: true });
  await id.fill("agent-sfo-01");
  await form.getByRole("button", { name: "Add server" }).click();
  await fillUnlockDialog(page);
  await expect(form).toContainText("Another server already has this ID.");
  await expect(id).toHaveAttribute("aria-invalid", "true");
  await expect(id).toHaveValue("agent-sfo-01");
});

test("a server searched for among the keys is found among the connections too", async ({
  page,
}) => {
  await openKeys(page);
  const search = main(page).getByRole("combobox", { name: /^Search/ });
  await search.fill("nyc");
  await expect(main(page).locator("[data-row-id]")).toHaveCount(1);
  await main(page).getByRole("button", { name: "Retired keys" }).click();
  await expect(search).toHaveValue("nyc");
  await openListedPage(page, "Connections");
  await expect(page).toHaveURL(/#\/settings\/server-keys\/connections$/);
  await expect(search).toHaveValue("nyc");
  await openListedPage(page, "Server keys");
  await expect(search).toHaveValue("nyc");
  await expect(main(page).locator("[data-row-id]")).toHaveCount(1);
});

test("a new key keeps the name and tags of its server", async ({ page }) => {
  await openKeys(page);
  await rowMenu(page, "agent-sfo-01");
  await page.getByRole("menuitem", { name: "Assign new key" }).click();
  const question = sheet(page, /^Assign a new key to edge-sfo-01/);
  await expect(question).toContainText("The current key stops working at once");
  expect(await problemsAtRest(page)).toEqual([]);
  const own = question.getByLabel(/^Public key/);
  await own.fill("abc");
  await expect(
    question.getByRole("button", { name: "Assign new key" }),
  ).toBeDisabled();
  await own.fill("B".repeat(64));
  await question.getByRole("button", { name: "Assign new key" }).click();
  await fillUnlockDialog(page);

  await expect(sheet(page, /^Install edge-sfo-01/)).toContainText(
    "The old key no longer works.",
  );
  const [request] = await received(page, "agentIdentities");
  expect(request).toMatchObject({
    client_id: "agent-sfo-01",
    client_public_key_hex: "b".repeat(64),
    confirmed: true,
    display_name: null,
    replace_existing_key: true,
    tags: [],
  });
  expectPrivilegeAssertion(request);
});

test("an agent without systemd is set aside before it is replaced", async ({
  page,
}) => {
  await openKeys(page);
  await rowMenu(page, "agent-sfo-01");
  await page.getByRole("menuitem", { name: "Assign new key" }).click();
  await sheet(page, /^Assign a new key to edge-sfo-01/)
    .getByRole("button", { name: "Assign new key" })
    .click();
  await fillUnlockDialog(page);
  const install = sheet(page, /^Install edge-sfo-01/);
  await expect(install).toContainText("Waiting for the server to connect");
  await expect(install).not.toContainText("move its folder away");
  // The installer refuses to overwrite such an agent.
  await install.getByRole("button", { name: "Files only" }).click();
  await expect(install).toContainText(
    "Stop the old agent and move its folder away first",
  );
  const commands = install.locator("pre");
  await expect(commands.first()).toHaveText(/^mv vpsman-agent /);
  await expect(commands.nth(1)).toContainText(
    "VPSMAN_INSTALL_MODE='unprivileged'",
  );
  expect(await problemsAtRest(page)).toEqual([]);
});

test("revoking a key asks once, with the reason, and signs it", async ({
  page,
}) => {
  await openKeys(page);
  await main(page).getByRole("link", { name: /^edge-sfo-01/ }).click();
  const key = sheet(page, /^edge-sfo-01/);
  await expect(page).toHaveURL(/#\/settings\/server-key\/agent-sfo-01$/);
  expect(await problemsAtRest(page)).toEqual([]);
  await key.getByRole("button", { name: "Revoke key" }).click();

  const question = sheet(page, /^Revoke the key of edge-sfo-01/);
  await expect(question).toContainText("cannot connect again");
  await question.getByLabel(/^Reason/).fill("lost host");
  await question.getByLabel(/^Reason/).fill("lost host rebuild");
  expect(await problemsAtRest(page)).toEqual([]);
  await question.getByRole("button", { name: "Revoke key" }).click();
  await fillUnlockDialog(page);
  await expect(page.getByText(/^Key of edge-sfo-01.* revoked$/)).toBeVisible();
  const requests = await received(page, "clientKeyRevocations");
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    confirmed: true,
    reason: "lost host rebuild",
  });
  expectPrivilegeAssertion(requests[0]);
});

test("a locked-out server is listed first and can only get a new key", async ({
  page,
}) => {
  await openKeys(page);
  const first = main(page).locator("[data-row-id]").first();
  await expect(first).toContainText("backup-nyc-03");
  await expect(first).toContainText("Revoked");
  await rowMenu(page, "agent-nyc-03");
  await expect(
    page.getByRole("menuitem", { name: /^Revoke key/ }),
  ).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  await main(page).getByRole("link", { name: /^backup-nyc-03/ }).click();
  const key = sheet(page, /^backup-nyc-03/);
  await expect(key).toContainText("Access revoked");
  await expect(key).toContainText("Fixture rebuild");
  await expect(key.getByRole("button", { name: "Revoke key" })).toHaveCount(0);
  await expect(key.getByRole("button", { name: "Assign new key" })).toBeVisible();
});

test("retired keys are a filter, connections a page of their own", async ({
  page,
}) => {
  await openKeys(page);
  await main(page).getByRole("button", { name: "Retired keys" }).click();
  await expect(page).toHaveURL(/#\/settings\/server-keys\/retired$/);
  await expect(main(page)).toContainText("Fixture rebuild");
  await expect(main(page)).toContainText("console-admin");
  await openListedPage(page, "Connections");
  await expect(
    page.getByRole("heading", { level: 1, name: /Connections$/ }),
  ).toBeVisible();
  await expect(main(page)).toContainText("No connections yet");
  await expect(
    main(page).getByRole("button", { name: "Retired keys" }),
  ).toHaveCount(0);
});

test("connection settings are saved for every later server", async ({
  page,
}) => {
  await openKeys(page);
  await main(page).getByRole("button", { name: "Connection settings" }).click();
  const settings = sheet(page, "Connection settings for new servers");
  const addresses = settings.getByLabel("Gateway addresses");
  await expect(addresses).toHaveValue("gw.example.com:9443");
  await addresses.fill("gw.example.com:not-a-port");
  await settings
    .getByRole("button", { name: "Save connection settings" })
    .click();
  await expect(addresses).toHaveAttribute("aria-invalid", "true");
  expect(await received(page, "operatorPreferences")).toEqual([]);

  await addresses.fill("gw.example.com:9443\n[2001:db8::5]:9443");
  expect(await problemsAtRest(page)).toEqual([]);
  await settings
    .getByRole("button", { name: "Save connection settings" })
    .click();
  await expect(page.getByText("Connection settings saved")).toBeVisible();
  expect(await received(page, "operatorPreferences")).toMatchObject([
    {
      gateway_endpoints:
        "primary=gw.example.com:9443=10\n2001:db8::5:9443=[2001:db8::5]:9443=20",
      gateway_server_public_key_hex: "1".repeat(64),
    },
  ]);
});

test("only admins see and change server keys", async ({ page }) => {
  await openKeys(page, KEYS, { operatorRoleOverride: "operator" });
  await expect(main(page)).toContainText("Only admins can see the server keys");
  await expect(main(page).getByRole("button", { name: "Add server" })).toHaveCount(0);
  await expect(main(page).getByRole("link", { name: /^edge-sfo-01/ })).toHaveCount(0);
  await main(page).getByRole("link", { name: "Show connections" }).click();
  await expect(main(page)).toContainText("No connections yet");
  await expect(main(page).getByRole("button", { name: "Add server" })).toHaveCount(0);
  expect(await reads(page, "/api/v1/key-lifecycle/report")).toEqual([]);
  expect(await reads(page, "/api/v1/client-key-revocations")).toEqual([]);
});

test("a manual refresh reads what the page shows, and nothing else", async ({
  page,
}) => {
  await openKeys(page);
  await expect(main(page)).toContainText("edge-sfo-01");
  const refresh = main(page).getByRole("button", { name: "Refresh" });
  await expect(refresh).toBeEnabled();
  await page.evaluate(() => {
    (
      window as unknown as { __vpsmanFetchRequests: unknown[] }
    ).__vpsmanFetchRequests = [];
  });
  await refresh.click();
  for (const path of [
    "/api/v1/key-lifecycle/report",
    "/api/v1/client-key-revocations",
    "/api/v1/gateway-sessions",
  ]) {
    await expect.poll(() => reads(page, path), path).not.toHaveLength(0);
  }
  for (const path of ["/api/v1/operator-sessions", "/api/v1/terminal-sessions"]) {
    expect(await reads(page, path), path).toHaveLength(0);
  }
});
