import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { routeForPage, routeHash, SECTIONS } from "../src/console/routes";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import {
  waitForConsoleShell,
  waitForPageReady,
} from "./support/consoleNavigation";
import { installMonitoringManagementApiMock } from "./support/monitoringManagementFixtures";
import { pageProblems } from "./support/pageChecks";

/** Set by scripts/smoke-frontend-screenshot-review.sh to keep every view. */
const PICTURES = process.env.VPSMAN_SCREENSHOT_REVIEW_DIR;

/** Views behind a tab or a single object, which the page table does not list. */
const INNER_ADDRESSES: Record<string, string[]> = {
  activity: [
    "#/activity/sessions",
    "#/activity/jobs",
    "#/activity/sign-ins",
    "#/activity/event/audit-job-dispatch-network-0001",
  ],
  alerts: [
    "#/alerts/all",
    "#/alerts/muted",
    "#/alert/fleet-alert-agent-agent-nyc-03-stale",
    "#/alerts/rule/fbfbfbfb-1111-4111-8111-111111111111",
    "#/alerts/rule/fbfbfbfb-1111-4111-8111-111111111111/edit",
    "#/alerts/rules/new",
    "#/alerts/history/fleet-alert-network-recovered",
    "#/alerts/notifications/new",
    "#/alerts/notifications/webhook-fefefefe-2222-4222-8222-222222222222",
    "#/alerts/notifications/webhook-edit-fefefefe-1111-4111-8111-111111111111",
    "#/alerts/notifications/webhook-test-fefefefe-1111-4111-8111-111111111111",
    "#/alerts/notifications/manual",
    "#/alerts/notifications/new-destination",
    "#/alerts/notifications/destination-fcfcfcfc-1111-4111-8111-111111111111",
    "#/alerts/notifications/destination-edit-fcfcfcfc-1111-4111-8111-111111111111",
    "#/alerts/notifications/send",
    "#/alerts/notifications/log",
    "#/alerts/notifications/message-webhook:abababab-2222-4222-8222-222222222222",
  ],
  automation: [
    "#/automation/schedule/51515151-6161-4717-8abc-defdefdefdef",
    "#/automation/schedule/51515151-6161-4717-8abc-defdefdefdef/edit",
    "#/automation/schedules/new",
    "#/automation/os-updates/agent-sfo-01",
    "#/automation/agent-updates/jobs",
    "#/automation/agent-updates/releases",
    "#/automation/agent-updates/new",
    "#/automation/agent-updates/23232323-3434-4567-8abc-defdefdefdef",
  ],
  backups: [
    "#/backups/attention",
    "#/backups/new",
    "#/backups/agent-sfo-01",
    "#/backups/plans/new",
    "#/backups/run/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    "#/backups/restore/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    "#/backups/restore/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/agent-fra-02",
    "#/backups/restore/recent",
    "#/backups/restore/prepared",
  ],
  config: [
    "#/config/server/agent-sfo-01",
    "#/config/change",
    "#/config/change/preset",
    "#/config/change/traffic",
    "#/config/change/template",
    "#/config/change/text",
    "#/config/presets/new",
    "#/config/preset/22222222-2222-4222-8222-222222222222",
    "#/config/preset/66666666-6666-4666-8666-666666666666/edit",
    "#/config/traffic/agent-sfo-01",
  ],
  jobs: [
    "#/jobs/artifacts",
    "#/jobs/approvals",
    "#/jobs/failed",
    "#/jobs/scheduled",
    "#/jobs/staged",
    "#/job/55555555-aaaa-4bbb-8ccc-dddddddddddd",
    "#/job/77777777-aaaa-4bbb-8ccc-dddddddddddd",
  ],
  monitoring: [
    "#/monitoring/ping/11111111-aaaa-4111-8111-111111111111",
    "#/monitoring/ping/new",
    "#/monitoring/shared/33333333-cccc-4333-8333-333333333333",
    "#/monitoring/shared/new",
  ],
  network: [
    "#/network/tunnels/new",
    "#/network/tunnels/results",
    "#/network/tunnels/routing",
    "#/network/tunnel/dddddddd-eeee-4fff-8000-111111111111",
    "#/network/tunnel/dddddddd-eeee-4fff-8000-111111111111/edit",
    "#/network/tunnel/dddddddd-eeee-4fff-8000-111111111111/results",
    "#/network/tunnel/dddddddd-eeee-4fff-8000-111111111111/settings",
    "#/network/port-forwarding/new",
    "#/network/port-forward/4f000000-0000-4000-8000-000000000001",
    "#/network/port-forward/4f000000-0000-4000-8000-000000000001/edit",
    "#/network/port-forward/4f000000-0000-4000-8000-000000000004",
    "#/network/adapter/33333333-3333-4333-8333-333333333333",
  ],
  remote: [
    "#/remote/terminal/agent-sfo-01",
    "#/remote/transfers/history",
    "#/remote/files/agent-sfo-01",
    "#/remote/processes/agent-sfo-01",
    "#/remote/services/agent-sfo-01",
    "#/remote/storage/agent-sfo-01",
  ],
  run: ["#/run/saved"],
  servers: [
    "#/servers/cards",
    "#/servers/tags/new",
    "#/server/agent-sfo-01",
    "#/server/agent-sfo-01/metrics",
    "#/server/agent-sfo-01/terminal",
    "#/server/agent-sfo-01/files",
    "#/server/agent-sfo-01/processes",
    "#/server/agent-sfo-01/services",
    "#/server/agent-sfo-01/storage",
    "#/server/agent-sfo-01/network",
    "#/server/agent-sfo-01/config",
    "#/server/agent-sfo-01/backups",
    "#/server/agent-sfo-01/activity",
  ],
  settings: [
    "#/settings/team/sessions",
    "#/settings/operator/99999999-aaaa-4bbb-8ccc-000000000002",
    "#/settings/server-keys/connections",
    "#/settings/server-keys/retired",
    "#/settings/server-key/agent-sfo-01",
    "#/settings/health/gateway",
    "#/settings/control-plane/deployment",
    "#/settings/maintenance/files",
  ],
};

for (const theme of ["light", "dark"] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ isMobile, page }) => {
      test.skip(isMobile && theme === "dark", "colors do not depend on width");
      await page.addInitScript((choice) => {
        localStorage.setItem(
          "vpsman.appearance",
          JSON.stringify({ theme: choice }),
        );
      }, theme);
      await installConsoleApiMock(page, { storedAuthSession: true });
      await installMonitoringManagementApiMock(page);
    });

    for (const section of SECTIONS) {
      test(`${section.label}: every view is readable, fits and is named`, async ({
        page,
      }, testInfo) => {
        test.setTimeout(PICTURES ? 180_000 : 90_000);
        const addresses = [
          ...section.pages
            .filter((candidate) => !candidate.linkOnly)
            .map((candidate) => routeHash(routeForPage(candidate))),
          ...(INNER_ADDRESSES[section.id] ?? []),
        ];
        await page.goto(`/${addresses[0]}`);
        await waitForConsoleShell(page);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        const problems: string[] = [];
        for (const address of addresses) {
          await page.evaluate((hash) => {
            window.location.hash = hash;
          }, address);
          await waitForPageReady(page);
          // The data of the page, or of the sheet over it, is there to be judged.
          await expect(page.locator(".loadingRows")).toHaveCount(0);
          problems.push(
            ...(await pageProblems(page)).map((line) => `${address} ${line}`),
          );
          if (PICTURES) {
            const name = address.slice(2).replace(/[/:]/g, "-") || "home";
            await page.screenshot({
              path: join(PICTURES, testInfo.project.name, theme, `${name}.png`),
            });
          }
        }
        expect(problems).toEqual([]);
      });
    }
  });
}
