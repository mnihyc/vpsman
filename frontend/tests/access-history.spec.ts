import { expect, test } from "@playwright/test";
import type { GatewaySessionRecord, OperatorSessionRecord } from "../src/types";
import { openListedPage } from "./support/consoleNavigation";
import { openAt, goTo } from "./support/runHelpers";
import { readsOf } from "./support/serverHelpers";
import { pageProblems } from "./support/pageChecks";

const ADMIN = "99999999-aaaa-4bbb-8ccc-000000000001";
const NOC = "99999999-aaaa-4bbb-8ccc-000000000002";
const server = "agent-sfo-01";
const id = (n: number) =>
  "22222222-aaaa-4222-8222-" + String(n).padStart(12, "0");
const minutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

test("current account, other browsers and ended sessions are independent of recent sign-in volume", async ({
  page,
}) => {
  // A busy operator occupies the first page even when restricted to open sessions.
  const sessions = Array.from(
    { length: 416 },
    (_, i): OperatorSessionRecord => {
      const mine = i >= 413,
        ended = i < 210;
      return {
        id: id(i),
        current: i === 415,
        revoked: ended,
        revoked_at: ended ? minutes(-1) : null,
        created_at: minutes(-i - 2),
        refresh_expires_at: minutes(1440),
        expires_at: minutes(5),
        operator_id: mine ? ADMIN : NOC,
        operator_username: mine ? "console-admin" : "noc-operator",
        operator_role: mine ? "admin" : "operator",
        sign_in_ip: i === 415 ? "192.0.2.123" : i === 1 ? "192.0.2.224" : null,
        sign_in_user_agent: "Example browser",
      };
    },
  );
  await openAt(page, "#/settings/account", {
    operatorSessionsOverride: sessions,
    operatorAuthEventsOverride: [],
  });
  const account = page.getByRole("main");
  await expect(account).toContainText("This browser");
  await expect(account).toContainText("192.0.2.123");
  await expect(
    account.getByRole("button", { name: "End all others" }),
  ).toBeVisible();
  expect(
    (await readsOf(page, "/api/v1/operator-sessions")).some((read) =>
      read.includes("after_id="),
    ),
  ).toBe(true);
  await goTo(page, "#/settings/operator/" + NOC);
  const owner = page.getByRole("dialog", { name: "noc-operator" });
  await owner.getByRole("link", { name: "All 203 sessions" }).click();
  const grid = page.getByRole("group", { name: "Sessions data grid" });
  await expect(account).toContainText("203 open");
  await expect(grid.getByText("console-admin")).toHaveCount(0);
  await grid.getByLabel("Show ended").check();
  await grid.getByRole("combobox", { name: /^Search/ }).fill("192.0.2.224");
  const row = grid.locator(`[data-row-id="${id(1)}"]`);
  await expect(row).toContainText("Ended");
  await row.click();
  const older = page.getByRole("dialog", { name: "noc-operator" });
  await expect(older).toContainText("192.0.2.224");
  await expect(older.getByRole("button", { name: "End session" })).toHaveCount(
    0,
  );
  expect(await pageProblems(page)).toEqual([]);
});

test("connections use the build at connection time and all retired keys remain discoverable", async ({
  page,
}) => {
  const busy = Array.from(
    { length: 235 },
    (_, i): GatewaySessionRecord => ({
      id: id(i),
      status: "ended",
      client_id: "agent-fra-02",
      gateway_id: "busy",
      started_at: minutes(-i - 1),
      last_seen_at: minutes(-i),
      ended_at: minutes(-i),
      agent_version: "0.6.1",
      internal_build_number: 305,
      remote_ip: null,
      noise_public_key_hex: null,
      end_reason: null,
    }),
  );
  const gatewaySessionsOverride = [
    ...busy,
    {
      ...busy[0],
      id: id(301),
      status: "active",
      client_id: server,
      gateway_id: "primary",
      remote_ip: "192.0.2.100",
      ended_at: null,
      started_at: minutes(-1000),
      last_seen_at: minutes(-300),
    },
    {
      ...busy[0],
      id: id(302),
      status: "expired",
      client_id: server,
      gateway_id: "previous",
      agent_version: "0.5.44",
      internal_build_number: 111,
      started_at: minutes(-2000),
      last_seen_at: minutes(-1000),
      ended_at: minutes(-1000),
      end_reason: "replaced_by_new_session",
    },
  ];
  const clientKeyRevocationsOverride = Array.from({ length: 1001 }, (_, i) => ({
    id: id(1000 + i),
    client_id: i === 1000 ? server : "agent-fra-02",
    created_at: minutes(-i),
    revoked_by: ADMIN,
    reason: "retirement " + i,
    public_key_sha256_hex: i.toString(16).padStart(64, "0"),
  }));
  await openAt(page, "#/settings/server-key/" + server, {
    gatewaySessionsOverride,
    clientKeyRevocationsOverride,
  });
  const key = page.getByRole("dialog", { name: /edge-sfo-01/ });
  await expect(key).toContainText("192.0.2.100");
  await expect(key).toContainText("Retirement 1000");
  await page.keyboard.press("Escape");
  await openListedPage(page, "Connections");
  const grid = page.getByRole("group", { name: "Connections data grid" });
  await expect(page.getByRole("main")).toContainText("1 connected");
  await grid.getByRole("combobox", { name: /^Search/ }).fill("0.5.44");
  const result = grid.locator(`[data-row-id="${id(302)}"]`);
  await expect(result).toContainText("Replaced");
  await result.click();
  await expect(key).toContainText("0.5.44 · build 111");
  expect(await pageProblems(page)).toEqual([]);
});
