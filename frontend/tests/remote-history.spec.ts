import { test, expect, type Page } from "@playwright/test";
import { terminalSessions, fileTransfers } from "./support/jobSessionFixtures";
import { openConsoleAt } from "./support/configActions";
import { pageProblems } from "./support/pageChecks";

const [open, closed] = terminalSessions;
const host = open.client_id;
const transfer = {
  ...fileTransfers[0],
  status: "transferring",
  last_event: "file_transfer_chunk_ack",
  last_command_type: "file_transfer_chunk",
  path: "/var/quiet.img",
  progress_bytes: 65536,
  progress_ratio: 1 / 16,
};
const older = {
  ...closed,
  argv: ["/bin/bash", "old-project"],
  client_id: host,
};
const id = (n: number) =>
  "10000000-0000-4000-8000-" + String(n).padStart(12, "0");

async function visit(page: Page, address: string, fail = false) {
  await openConsoleAt(
    page,
    address,
    {
      terminalSessionsOverride: [
        ...Array.from({ length: 200 }, (_, i) => ({
          ...closed,
          session_id: id(i),
        })),
        open,
        older,
      ],
      fileTransfersOverride: [
        ...Array.from({ length: 200 }, (_, i) => ({
          ...fileTransfers[1],
          session_id: id(i),
        })),
        transfer,
      ],
      operatorScopesOverride: [
        "fleet:read",
        "jobs:read",
        "jobs:write",
        "terminal:read",
      ],
    },
    () =>
      page.addInitScript(
        ({ host, fail }) => {
          localStorage.setItem(
            "vpsman.fleetViews",
            JSON.stringify({ query: "id:" + host }),
          );
          if (!fail) return;
          const original = window.fetch.bind(window);
          let broken = true;
          window.fetch = async (input, init) => {
            const url = new URL(
              input instanceof Request ? input.url : String(input),
              location.origin,
            );
            if (
              broken &&
              url.pathname === "/api/v1/terminal-sessions/history"
            ) {
              broken = false;
              return Response.json(
                {
                  error: "unavailable",
                  message: "Session reports unavailable",
                },
                { status: 500 },
              );
            }
            return original(input, init);
          };
        },
        { host, fail },
      ),
  );
}

test("open and past terminals use the full selection without an audit grant", async ({
  page,
}) => {
  await visit(page, "#/remote/terminal");
  const main = page.getByRole("main");
  await expect(main.getByText("sh -l").first()).toBeVisible();
  await main.getByRole("button", { name: /^Past/ }).click();
  await expect(main).toContainText("old-project");
  await main.getByRole("button", { name: "Open", exact: true }).click();
  await main.getByText("sh -l").first().click();
  await expect(page).toHaveURL(/#\/remote\/terminal\/agent-sfo-01/);
  await expect(page.locator(".xterm-rows")).toContainText("ready");
  expect(await pageProblems(page)).toEqual([]);
});

test("an older terminal read can be retried instead of opening a new shell", async ({
  page,
}) => {
  await visit(page, "#/remote/terminal/" + host, true);
  const main = page.getByRole("main");
  await expect(main).toContainText("Could not load the terminals");
  await expect(main).not.toContainText("No terminal is open");
  await main.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.locator(".xterm-rows")).toContainText("ready");
});

test("recover a multipart transfer by remote path, outside the newest 200", async ({
  page,
}) => {
  await visit(page, "#/remote/transfers");
  const main = page.getByRole("main");
  await expect(main).not.toContainText("No uploads or downloads yet");
  await main
    .getByRole("button", { name: "Search history", exact: true })
    .click();
  const grid = main.getByRole("group", { name: "Transfer history data grid" });
  await grid
    .getByPlaceholder("File, path, server, SHA-256 or job")
    .fill(transfer.path);
  const match = grid.locator("[data-row-id]").filter({ hasText: "quiet.img" });
  await expect(match).toContainText("Interrupted");
  await match.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Resume transfer" }).click();
  const form = page.getByRole("dialog", { name: "Resume transfer" });
  await expect(form.getByLabel("Server ID")).toHaveValue(host);
  await expect(form.getByLabel("Server file path")).toHaveValue(transfer.path);
  await expect(form.getByLabel("Transfer session ID")).toHaveValue(
    transfer.session_id,
  );
  await expect(form.getByLabel("Resume token", { exact: true })).toHaveValue(
    "",
  );
  expect(await pageProblems(page)).toEqual([]);
});
