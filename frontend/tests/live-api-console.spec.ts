import { expect, test } from "@playwright/test";
import { signInLive } from "./support/liveSession";

test.skip(
  !process.env.VPSMAN_LIVE_API_SMOKE,
  "enabled by scripts/smoke-frontend-live-api.sh",
);

/** The two servers the script registers. */
const FIRST = process.env.VPSMAN_LIVE_API_FIRST_SERVER ?? "edge-live-a";
const SECOND = process.env.VPSMAN_LIVE_API_SECOND_SERVER ?? "edge-live-b";

test("servers, a new tunnel and the activity log work against the real API", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the tunnel can be created only once");
  test.setTimeout(120_000);
  await signInLive(
    page,
    process.env.VPSMAN_LIVE_API_USERNAME ?? "frontend-live-admin",
    process.env.VPSMAN_LIVE_API_PASSWORD ?? "frontend-live-password",
  );

  await page.goto("/#/servers");
  const servers = page.getByRole("group", { name: "Servers data grid" });
  for (const name of [FIRST, SECOND]) {
    await expect(servers.getByRole("row", { name })).toContainText("Online");
  }

  await page.goto("/#/network/tunnels/new");
  for (const [end, name] of [
    ["First server", FIRST],
    ["Second server", SECOND],
  ]) {
    const field = page.getByRole("combobox", { exact: true, name: end });
    await field.fill(name);
    await page.getByRole("option", { name }).click();
  }
  await page.getByLabel("Type", { exact: true }).selectOption("gre");
  await page.getByRole("textbox", { name: "Interface" }).fill("gre42");
  await page.getByRole("textbox", { exact: true, name: "Name" }).fill("live-gre");
  // No network is set aside for tunnels yet, so the form asks for one.
  const network = page.getByRole("textbox", { name: "IPv4 network" });
  await expect(network).toBeVisible();
  await network.fill("10.252.0.0/30");
  await page.getByRole("button", { name: "Pick free addresses" }).click();
  await expect(
    page.getByRole("textbox", { name: `IPv4 of ${FIRST}` }),
  ).toHaveValue("10.252.0.0");
  await expect(
    page.getByRole("textbox", { name: `IPv4 of ${SECOND}` }),
  ).toHaveValue("10.252.0.1");
  await page.getByRole("button", { name: "Save turned off" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Save turned off" })
    .click();
  await expect(page).toHaveURL(/#\/network\/tunnel\//);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "live-gre",
  );

  await page.goto("/#/network/tunnels");
  const tunnel = page.getByRole("row", { name: "live-gre" });
  await expect(tunnel).toContainText("GRE gre42");
  await expect(tunnel).toContainText("Off");

  await page.goto("/#/activity");
  await expect(page.getByText("Created the tunnel live-gre")).toBeVisible();
});
