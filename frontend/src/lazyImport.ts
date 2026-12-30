import { lazy, type ComponentType, type LazyExoticComponent } from "react";

const TRANSIENT_IMPORT_RETRIES = 3;
const TRANSIENT_IMPORT_RETRY_DELAY_MS = 180;
const MODULE_LOAD_TIMEOUT_MS = 15_000;

type RetryTransientModuleLoadOptions = {
  retryDelayMs?: number;
  retries?: number;
  timeoutMs?: number;
};

export function retryableLazy<T extends ComponentType<any>>(
  load: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(() => retryTransientModuleLoad(load));
}

export async function retryTransientModuleLoad<T>(
  load: () => Promise<T>,
  options: RetryTransientModuleLoadOptions = {},
): Promise<T> {
  const retries = options.retries ?? TRANSIENT_IMPORT_RETRIES;
  const retryDelayMs = options.retryDelayMs ?? TRANSIENT_IMPORT_RETRY_DELAY_MS;
  const timeoutMs = options.timeoutMs ?? MODULE_LOAD_TIMEOUT_MS;
  const timeout = new Error(
    `Workspace module load timed out after ${timeoutMs}ms`,
  );
  if (timeoutMs <= 0) throw timeout;
  const timers = new AbortController();
  // Downloads can complete in the background. A suspended tab must not spend
  // the deadline and reload a page that would have finished on return.
  const deadline = waitWhileVisible(timeoutMs, timers.signal).then(() => {
    throw timeout;
  });
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        return await Promise.race([load(), deadline]);
      } catch (error) {
        if (
          error === timeout ||
          attempt >= retries ||
          !isTransientModuleLoadError(error)
        ) {
          throw error;
        }
      }
      await Promise.race([
        waitWhileVisible(retryDelayMs * (attempt + 1), timers.signal),
        deadline,
      ]);
    }
  } finally {
    timers.abort();
  }
}

export function isTransientModuleLoadError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : typeof error === "string"
        ? error
        : String(error);
  return /Workspace module load timed out|Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk \d+ failed|net::ERR_|NetworkError/i.test(
    message,
  );
}

/** Count visible time across all pauses without resetting the budget. */
function waitWhileVisible(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    let remaining = ms;
    let started: number;
    let timer: ReturnType<typeof globalThis.setTimeout> | undefined;
    function stop() {
      globalThis.clearTimeout(timer);
      globalThis.document?.removeEventListener("visibilitychange", update);
      signal.removeEventListener("abort", stop);
    }
    function update() {
      if (timer !== undefined) {
        globalThis.clearTimeout(timer);
        timer = undefined;
        remaining -= performance.now() - started;
      }
      if (globalThis.document?.hidden) return;
      started = performance.now();
      timer = globalThis.setTimeout(() => {
        stop();
        resolve();
      }, remaining);
    }
    globalThis.document?.addEventListener("visibilitychange", update);
    signal.addEventListener("abort", stop, { once: true });
    update();
  });
}
