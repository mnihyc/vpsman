import { expect, type Page } from "@playwright/test";
import { pageProblems } from "./pageChecks";

/** What is wrong with the page or dialog once nothing moves any more. */
export async function problemsAtRest(page: Page): Promise<string[]> {
  await page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        // A pulsing dot or a spinner never comes to an end.
        .filter(
          (animation) =>
            animation.effect?.getComputedTiming().iterations !== Infinity,
        )
        .map((animation) => animation.finished),
    ),
  );
  return pageProblems(page);
}

/** What the mock API has received so far, under the name the mock keeps. */
export function received<T = Record<string, unknown>>(
  page: Page,
  name: string,
): Promise<T[]> {
  return page.evaluate(
    (key) =>
      (
        window as unknown as {
          __vpsmanTestRequests: Record<string, unknown[]>;
        }
      ).__vpsmanTestRequests[key] as never,
    name,
  );
}

/** Query strings of every read of one path. */
export async function reads(page: Page, path: string): Promise<string[]> {
  const requests = await page.evaluate(
    () =>
      (
        window as unknown as {
          __vpsmanFetchRequests?: Array<{ method: string; url: string }>;
        }
      ).__vpsmanFetchRequests ?? [],
  );
  return requests.flatMap(({ method, url }) => {
    const { pathname, search } = new URL(url, "http://localhost");
    return method === "GET" && pathname === path ? [search] : [];
  });
}

type Answer = { json: unknown; status?: number };

/**
 * Answers one path with prepared answers instead of the mock's own; the last
 * one is repeated. Install it after the mock and before the page is opened.
 */
export async function answerWith(
  page: Page,
  method: "GET" | "POST",
  path: string,
  answers: Answer[],
): Promise<{ bodies: () => Promise<Array<Record<string, unknown>>> }> {
  const key = `${method} ${path}`;
  await page.addInitScript(
    ({ answers, key, method, path }) => {
      const store = window as unknown as {
        __prepared?: Record<string, unknown[]>;
      };
      const seen: unknown[] = [];
      store.__prepared = { ...store.__prepared, [key]: seen };
      const queue = [...answers];
      const mocked = window.fetch;
      window.fetch = async (input, init) => {
        const url = new URL(
          input instanceof Request ? input.url : String(input),
          window.location.href,
        );
        if (url.pathname !== path || (init?.method ?? "GET") !== method) {
          return mocked(input, init);
        }
        seen.push(init?.body ? JSON.parse(String(init.body)) : {});
        const answer = queue.length > 1 ? queue.shift() : queue[0];
        return new Response(JSON.stringify(answer?.json), {
          headers: { "content-type": "application/json" },
          status: answer?.status ?? 200,
        });
      };
    },
    { answers, key, method, path },
  );
  return {
    bodies: () =>
      page.evaluate(
        (name) =>
          (
            window as unknown as { __prepared: Record<string, never[]> }
          ).__prepared[name],
        key,
      ),
  };
}

/** Only the signature leaves the browser, never the key or an older envelope. */
export function expectPrivilegeAssertion(request: unknown) {
  expect((request as { envelope?: unknown }).envelope).toBeUndefined();
  expect((request as { envelopes?: unknown }).envelopes).toBeUndefined();
  expect(
    (request as { privilege_assertion?: { assertion_hex?: string } })
      .privilege_assertion?.assertion_hex,
  ).toMatch(/^[0-9a-f]+$/);
}
