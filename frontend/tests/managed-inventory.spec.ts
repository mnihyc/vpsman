import { test, expect } from "@playwright/test";
import { openConsoleAt } from "./support/configActions";
import { sentJobs, unlockWhenAsked } from "./support/remoteTools";
import { fleetOf } from "./support/jobFixtures";
import { pageProblems } from "./support/pageChecks";

test("the fleet view asks for every selected server and can find a quiet process beyond 200", async ({
  page,
}) => {
  const agents = fleetOf(203);
  const target = agents.at(-1)!.id;
  await openConsoleAt(
    page,
    "#/remote/processes",
    { agentListOverride: agents as never },
    () =>
      page.addInitScript((target) => {
        const send = window.fetch.bind(window);
        const managedReads: string[][] = [];
        Object.assign(window, { managedReads });
        window.fetch = async (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          if (!url.includes("/api/v1/process-supervisor/inventory"))
            return send(input, init);
          const ids = JSON.parse(String(init?.body)).client_ids as string[];
          managedReads.push(ids);
          const example = await (
            await send(input, {
              ...init,
              body: JSON.stringify({ client_ids: ["agent-sfo-01"] }),
            })
          ).json();
          return Response.json({
            checked: {},
            processes: ids.map((client_id) => ({
              ...example.processes[0],
              client_id,
              name: client_id === target ? "queue-reader" : "common-task",
            })),
          });
        };
      }, target),
  );
  const main = page.getByRole("main");
  const list = main.getByRole("group", { name: "Managed processes data grid" });
  await expect(list.locator("[data-row-id]").first()).toBeVisible();
  await list
    .getByRole("combobox", { name: "Search processes" })
    .fill("queue-reader");
  await expect(list.locator("[data-row-id]")).toHaveCount(1);
  await expect(list).toContainText("queue-reader");
  const requests = await page.evaluate(
    () => (window as unknown as { managedReads: string[][] }).managedReads,
  );
  expect(requests.map((ids) => ids.length)).toEqual([200, 3]);
  expect(requests.flat().sort()).toEqual(
    agents.map((agent) => agent.id).sort(),
  );
  expect(await pageProblems(page)).toEqual([]);
});

test("a specific server reads its own processes even outside the list filter", async ({
  page,
}) => {
  await openConsoleAt(page, "#/remote/processes", {}, () =>
    page.addInitScript(() => {
      localStorage.setItem(
        "vpsman.fleetViews",
        JSON.stringify({ query: "id:agent-fra-02" }),
      );
      const send = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (!url.includes("/api/v1/process-supervisor/inventory"))
          return send(input, init);
        const ids = JSON.parse(String(init?.body)).client_ids;
        if (JSON.stringify(ids) === JSON.stringify(["agent-fra-02"]))
          return Response.json({
            checked: { "agent-fra-02": "2026-04-04T00:00:00Z" },
            processes: [],
          });
        if (JSON.stringify(ids) !== JSON.stringify(["agent-sfo-01"]))
          return Response.json(
            { message: "Wrong process scope" },
            { status: 400 },
          );
        return send(input, init);
      };
    }),
  );
  const main = page.getByRole("main");
  await expect(
    main.getByText("No managed processes", { exact: true }),
  ).toBeVisible();
  await expect(main).not.toContainText("ospf-worker");
  await page.goto("/?view=managed#/remote/processes/agent-sfo-01");
  await expect(main).toContainText("ospf-worker");
});

test("no saved full process report is different from a successful empty refresh", async ({
  page,
}) => {
  await openConsoleAt(page, "?view=managed#/remote/processes/agent-fra-02");
  await expect(page.getByRole("main")).toContainText(
    "No managed processes reported yet",
  );
  await expect(
    page.getByRole("button", { name: "Refresh", exact: true }),
  ).toBeVisible();
});

test("an unavailable report leaves other hosts visible without claiming a fresh empty list", async ({
  page,
}) => {
  await openConsoleAt(page, "#/remote/processes", {}, () =>
    page.addInitScript(() => {
      const send = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        const response = await send(input, init);
        if (!url.includes("/api/v1/process-supervisor/inventory"))
          return response;
        const reply = await response.json();
        return Response.json({
          ...reply,
          unavailable: {
            "agent-fra-02": "60606060-2222-4333-8444-555555555555",
          },
        });
      };
    }),
  );
  const main = page.getByRole("main");
  await expect(main).toContainText("Some process reports are unavailable");
  await expect(main).toContainText("core-fra-02");
  await expect(main).toContainText("ospf-worker");
  await expect(
    main.getByRole("button", { name: "Refresh missing (1)" }),
  ).toBeVisible();
  await main.getByRole("button", { name: "Refresh missing (1)" }).click();
  await unlockWhenAsked(page);
  await expect
    .poll(() => sentJobs(page, "process_status"))
    .toMatchObject([{ target_client_ids: ["agent-fra-02"] }]);
  expect(await pageProblems(page)).toEqual([]);
});
