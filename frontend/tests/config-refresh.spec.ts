import { expect, test, type Page } from "@playwright/test";
import { goTo, openConsoleAt } from "./support/configActions";

type TrackedRequest = { method: string; url: string };

/** Sources that several pages share and that are not free to read. */
const SHARED = [
  "/api/v1/configuration-presets",
  "/api/v1/configuration-sources",
  "/api/v1/jobs",
  "/api/v1/runtime-config/apply-state",
  "/api/v1/runtime-config/patch-generators",
  "/api/v1/schedules",
  "/api/v1/tags/order",
];

const PAGES: Record<string, string[]> = {
  "#/config": [
    "/api/v1/configuration-sources",
    "/api/v1/runtime-config/apply-state",
  ],
  "#/config/presets": [
    "/api/v1/configuration-presets",
    "/api/v1/configuration-sources",
    "/api/v1/runtime-config/apply-state",
  ],
  // The presets of one server are asked for that server only.
  "#/config/server/agent-sfo-01": [
    "/api/v1/configuration-sources?client_id=agent-sfo-01",
    "/api/v1/runtime-config/apply-state",
  ],
  "#/config/change": [
    "/api/v1/configuration-presets",
    "/api/v1/runtime-config/apply-state",
    "/api/v1/runtime-config/patch-generators",
  ],
  "#/config/traffic": [],
  // A tag says which schedules use it.
  "#/servers/tags": ["/api/v1/schedules", "/api/v1/tags/order"],
};

async function sharedReads(page: Page): Promise<string[]> {
  const requests = await page.evaluate(
    () =>
      (window as typeof window & { __vpsmanFetchRequests?: TrackedRequest[] })
        .__vpsmanFetchRequests ?? [],
  );
  const read = requests
    .filter((request) => request.method === "GET")
    .map((request) => new URL(request.url, "http://localhost"))
    .filter((url) => SHARED.includes(url.pathname))
    .map((url) =>
      url.searchParams.has("client_id")
        ? `${url.pathname}${url.search}`
        : url.pathname,
    );
  return [...new Set(read)].sort();
}

type Counted = Window & { __openReads?: number };

const countOpenReads = (page: Page) =>
  page.evaluate(() => {
    const counted = window as Counted;
    const read = window.fetch.bind(window);
    counted.__openReads = 0;
    window.fetch = async (...request) => {
      counted.__openReads = (counted.__openReads ?? 0) + 1;
      try {
        return await read(...request);
      } finally {
        counted.__openReads -= 1;
      }
    };
  });

const openReads = (page: Page) =>
  page.evaluate(() => (window as Counted).__openReads);

test("Configuration and Tags read only what they show", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name.includes("mobile"),
    "what a page reads does not depend on its width",
  );
  await openConsoleAt(page, "#/run");
  await countOpenReads(page);
  for (const [address, expected] of Object.entries(PAGES)) {
    // A page joins what is still being read, so every page starts from rest.
    await expect.poll(() => openReads(page)).toBe(0);
    await page.evaluate(() => {
      (
        window as typeof window & { __vpsmanFetchRequests?: TrackedRequest[] }
      ).__vpsmanFetchRequests = [];
    });
    await goTo(page, address);
    await expect
      .poll(() => sharedReads(page), { message: address })
      .toEqual([...expected].sort());
    // Nothing more trickles in afterwards.
    await page.waitForTimeout(300);
    expect(await sharedReads(page), address).toEqual([...expected].sort());
  }
});
