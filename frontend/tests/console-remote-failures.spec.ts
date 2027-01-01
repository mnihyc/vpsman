import { expect, test, type Page } from "@playwright/test";
import { installConsoleApiMock } from "./support/consoleLayoutFixtures";
import { pageProblems } from "./support/pageChecks";
import { EDGE, openAddress } from "./support/remoteTools";

/**
 * A list that could not be loaded is not an empty list: the page says once
 * what went wrong, offers to try again, and claims nothing about the server.
 */

const ROWS = "[data-row-id]";
const LISTS = [
  {
    address: "/#/remote/terminal",
    claims: /No terminal is open/,
    name: "all terminals",
    request: "/api/v1/terminal-sessions",
    shows: ROWS,
  },
  {
    address: `/#/remote/terminal/${EDGE}`,
    claims: /No terminal is open/,
    name: "the terminals of a server",
    request: "/api/v1/terminal-sessions",
    shows: "[role=tab][data-tab]",
  },
  {
    address: `/?view=past#/remote/terminal/${EDGE}`,
    claims: /No past terminals/,
    name: "past terminals",
    request: "/api/v1/terminal-sessions",
    shows: "[role=tab][data-tab]",
  },
  {
    address: `/#/remote/services/${EDGE}`,
    claims: /Nothing read yet|reported no services|Failed\s*0/,
    name: "services",
    request: "/api/v1/host-services/",
    shows: ROWS,
  },
  {
    address: `/#/remote/processes/${EDGE}`,
    claims: /Nothing read yet/,
    name: "processes",
    request: "/api/v1/host-processes/",
    shows: ROWS,
  },
  {
    address: `/?view=managed#/remote/processes/${EDGE}`,
    claims: /No managed processes/,
    name: "managed processes",
    request: "/api/v1/process-supervisor/inventory",
    shows: ROWS,
  },
  {
    address: `/#/remote/storage/${EDGE}`,
    claims: /Nothing read yet|reported nothing/,
    name: "storage",
    request: "/api/v1/host-storage/",
    shows: ROWS,
  },
  {
    address: "/#/remote/transfers",
    claims: /No uploads or downloads yet/,
    name: "transfers",
    request: "/api/v1/file-transfers",
    shows: ROWS,
  },
];

for (const { address, claims, name, request, shows } of LISTS) {
  test(`${name}: what could not be loaded is not called empty`, async ({
    isMobile,
    page,
  }) => {
    test.skip(isMobile, "the texts do not depend on width");
    await installConsoleApiMock(page, { storedAuthSession: true });
    const repair = await failRequests(page, request, 503, {
      error: "database_unavailable",
      message: "The database does not answer.",
    });
    await openAddress(page, address);
    const notice = page
      .getByRole("alert")
      .filter({ hasText: "Could not load the" });
    await expect(notice).toContainText("The database does not answer");
    await expect(page.getByRole("main").getByText(claims)).toHaveCount(0);
    expect(await pageProblems(page)).toEqual([]);

    await repair();
    await notice.getByRole("button", { name: "Try again" }).click();
    await expect(notice).toHaveCount(0);
    await expect(page.locator(shows).first()).toBeVisible();
  });
}

test("the results of a job that is gone say so and lead back to the form", async ({
  isMobile,
  page,
}) => {
  test.skip(isMobile, "the texts do not depend on width");
  const gone = "deadbeef-0000-4000-8000-000000000000";
  await installConsoleApiMock(page, { storedAuthSession: true });
  await failRequests(page, `/api/v1/jobs/${gone}`, 404, {
    error: "job_not_found",
    message: "Job not found",
  });
  await openAddress(page, `/#/run/files/${gone}`);
  const notice = page
    .getByRole("alert")
    .filter({ hasText: "Could not load the results" });
  await expect(notice).toContainText("Job not found");
  expect(await pageProblems(page)).toEqual([]);
  await notice.getByRole("button", { name: "Start something new" }).click();
  await expect(page).toHaveURL(/#\/run\/files$/);
  await expect(page.getByLabel("File or folder")).toBeVisible();
});

/** Refuses requests whose address contains `part`, until it is repaired. */
async function failRequests(
  page: Page,
  part: string,
  status: number,
  body: { error: string; message: string },
): Promise<() => Promise<void>> {
  await page.addInitScript(
    ([failing, code, answer]) => {
      const mocked = window.fetch;
      Object.assign(window, { __vpsmanFailing: true });
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        const { pathname } = new URL(url, window.location.href);
        return (window as unknown as { __vpsmanFailing: boolean })
          .__vpsmanFailing && pathname.includes(failing)
          ? new Response(JSON.stringify(answer), {
              headers: { "Content-Type": "application/json" },
              status: code,
            })
          : mocked(input, init);
      };
    },
    [part, status, body] as const,
  );
  return () =>
    page.evaluate(() => {
      Object.assign(window, { __vpsmanFailing: false });
    });
}
