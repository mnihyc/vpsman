import type { Page } from "@playwright/test";

/** A request that waits until the test lets it go on. */
export function gate() {
  let release: () => void = () => undefined;
  let start: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    start = resolve;
  });
  return { release, released, start, started };
}

/** Long enough for an answer that is already there to reach the screen. */
export async function nextFrames(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}
