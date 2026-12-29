import { expect, type Locator, type Page } from "@playwright/test";
import { installConsoleApiMock } from "./consoleLayoutFixtures";
import { waitForConsoleShell, waitForPageReady } from "./consoleNavigation";

type MockOptions = Parameters<typeof installConsoleApiMock>[1];

/** Opens one page of a signed-in console, with the given mock data. */
export async function openAt(page: Page, hash: string, options?: MockOptions) {
  await installConsoleApiMock(page, { storedAuthSession: true, ...options });
  await page.goto(`/${hash}`);
  await waitForConsoleShell(page);
  await waitForPageReady(page);
}

/** Moves to another page of the console without loading it again. */
export async function goTo(page: Page, hash: string) {
  await page.evaluate((next) => {
    window.location.hash = next;
  }, hash);
  await waitForPageReady(page);
}

/** Chooses servers with an expression, which can say anything. */
export async function chooseServers(page: Page, expression: string) {
  await page.getByRole("button", { exact: true, name: "Servers" }).click();
  const input = page.getByLabel("Server expression");
  if (!(await input.isVisible())) {
    await page.getByRole("button", { name: "Use an expression" }).click();
  }
  await input.fill(expression);
  await page.getByRole("button", { exact: true, name: "Done" }).click();
  await expect(input).toHaveCount(0);
}

export function runButton(page: Page): Locator {
  return page
    .getByRole("form", { name: "Run" })
    .getByRole("button", { name: /^(?:Review run|Run)(?: on .+)?$/ });
}

/** Opens the review of what the form says now. */
export async function openReview(page: Page, title: RegExp): Promise<Locator> {
  await runButton(page).click();
  const review = page.getByRole("dialog", { name: title });
  await expect(review).toBeVisible();
  return review;
}

/** Everything the console has submitted as a job so far. */
export function submittedJobs(page: Page): Promise<SubmittedJob[]> {
  return page.evaluate(
    () =>
      (window as unknown as { __vpsmanTestRequests: { jobs: SubmittedJob[] } })
        .__vpsmanTestRequests.jobs,
  );
}

export type SubmittedJob = {
  argv: string[];
  command: string;
  confirmed: boolean;
  destructive: boolean;
  force_unprivileged?: boolean;
  job_id: string;
  max_timeout_secs?: number;
  operation: Record<string, unknown>;
  privilege_assertion: { assertion_hex: string };
  privileged: boolean;
  rollout?: Record<string, unknown> | null;
  selector_expression: string;
  target_client_ids: string[];
};

/** How often the page asked the API for something. */
export function requestCount(
  page: Page,
  method: string,
  path: RegExp,
): Promise<number> {
  return page.evaluate(
    ([wantedMethod, source]) =>
      (
        window as unknown as {
          __vpsmanFetchRequests: Array<{ method: string; url: string }>;
        }
      ).__vpsmanFetchRequests.filter(
        (request) =>
          request.method === wantedMethod &&
          new RegExp(source).test(
            new URL(request.url, window.location.href).pathname,
          ),
      ).length,
    [method, path.source] as const,
  );
}

/** What was sent to an `answerWith` that took the request over. */
export function answeredBodies<T>(page: Page): Promise<T[]> {
  return page.evaluate(
    () =>
      (window as unknown as { __vpsmanAnswered?: T[] }).__vpsmanAnswered ?? [],
  );
}

/** What was asked of an `answerWith`: the part of the address after "?". */
export function answeredQueries(page: Page, path: RegExp): Promise<string[]> {
  return page.evaluate(
    (source) =>
      (
        (window as unknown as { __vpsmanAnsweredUrls?: string[] })
          .__vpsmanAnsweredUrls ?? []
      ).flatMap((url) => {
        const { pathname, search } = new URL(url, window.location.href);
        return new RegExp(source).test(pathname) ? [search.slice(1)] : [];
      }),
    path.source,
  );
}

/** Answers the next matching requests in place of the mock. */
export async function answerWith(
  page: Page,
  request: { method: string; path: RegExp; times?: number },
  answer: { body?: unknown; status: number } | "no connection",
) {
  await page.evaluate(
    ([method, source, times, given]) => {
      const original = window.fetch.bind(window);
      let left = times;
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        const asked = (
          init?.method ?? (input instanceof Request ? input.method : "GET")
        ).toUpperCase();
        const { pathname } = new URL(url, window.location.href);
        if (left > 0 && asked === method && new RegExp(source).test(pathname)) {
          left -= 1;
          const taken = window as unknown as {
            __vpsmanAnswered?: unknown[];
            __vpsmanAnsweredUrls?: string[];
          };
          (taken.__vpsmanAnsweredUrls ??= []).push(url);
          (taken.__vpsmanAnswered ??= []).push(
            typeof init?.body === "string" ? JSON.parse(init.body) : null,
          );
          if (given === "no connection") throw new TypeError("Failed to fetch");
          return new Response(JSON.stringify(given.body ?? null), {
            headers: { "Content-Type": "application/json" },
            status: given.status,
          });
        }
        return original(input, init);
      };
    },
    [request.method, request.path.source, request.times ?? 1, answer] as const,
  );
}

/** Holds the answers to matching requests until the returned function is called. */
export async function holdRequests(
  page: Page,
  request: { method: string; path: RegExp },
): Promise<() => Promise<void>> {
  await page.evaluate(
    ([method, source]) => {
      const original = window.fetch.bind(window);
      let release = () => undefined as void;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      Object.assign(window, { __vpsmanReleaseRequests: release });
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        const asked = (
          init?.method ?? (input instanceof Request ? input.method : "GET")
        ).toUpperCase();
        const { pathname } = new URL(url, window.location.href);
        if (asked === method && new RegExp(source).test(pathname)) {
          await released;
        }
        return original(input, init);
      };
    },
    [request.method, request.path.source] as const,
  );
  return () =>
    page.evaluate(() =>
      (
        window as unknown as { __vpsmanReleaseRequests: () => void }
      ).__vpsmanReleaseRequests(),
    );
}

/** Keeps what is posted to one address from now on. Read it with `postedBodies`. */
export async function recordPosts(page: Page, path: RegExp) {
  await page.evaluate((source) => {
    const original = window.fetch.bind(window);
    const posted: unknown[] = [];
    (window as unknown as { __vpsmanPosted: unknown[] }).__vpsmanPosted = posted;
    window.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (
        init?.method === "POST" &&
        typeof init.body === "string" &&
        new RegExp(source).test(new URL(url, window.location.href).pathname)
      ) {
        posted.push(JSON.parse(init.body));
      }
      return original(input, init);
    };
  }, path.source);
}

export function postedBodies<T>(page: Page): Promise<T[]> {
  return page.evaluate(
    () => (window as unknown as { __vpsmanPosted: T[] }).__vpsmanPosted,
  );
}

/** Sends events the way the control plane does. */
export async function sendEvents(page: Page, events: readonly unknown[]) {
  await page.evaluate((messages) => {
    const socket = (
      window as unknown as { __vpsmanTestWebSockets: EventTarget[] }
    ).__vpsmanTestWebSockets.at(-1);
    for (const message of messages) {
      socket?.dispatchEvent(
        new MessageEvent("message", { data: JSON.stringify(message) }),
      );
    }
  }, events);
}
