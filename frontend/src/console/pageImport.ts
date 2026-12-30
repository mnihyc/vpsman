import { lazy, type ComponentType } from "react";
import {
  isTransientModuleLoadError,
  retryTransientModuleLoad,
} from "../lazyImport";

// Vite can also reject the stylesheet preload. Reusing the same preload
// can skip the missing styles and render a partially formatted page.
export function needsFreshDocument(error: unknown): boolean {
  return (
    isTransientModuleLoadError(error) ||
    (error instanceof Error && /Unable to preload CSS/i.test(error.message))
  );
}

const retryKey = "vpsman:page-reload";
let firstPage = true;

/**
 * A browser can remember a failed script fetch for this entire document,
 * including a failed dependency of a page. Only the initial page can retry
 * in a fresh document. Once work has begun, leave recovery to the operator.
 */
export function lazyPage(load: () => Promise<{ default: ComponentType }>) {
  return lazy(async () => {
    if (!firstPage) return retryTransientModuleLoad(load);
    firstPage = false;
    const address = location.href;
    try {
      const page = await retryTransientModuleLoad(load);
      try {
        sessionStorage.removeItem(retryKey);
      } catch {
        // The console can still work without automatic recovery.
      }
      return page;
    } catch (error) {
      if (
        needsFreshDocument(error) &&
        location.href === address &&
        navigator.userActivation?.hasBeenActive === false
      ) {
        try {
          if (!sessionStorage.getItem(retryKey)) {
            sessionStorage.setItem(retryKey, "1");
            location.reload();
          }
        } catch {
          // Without a durable guard a persistent outage could loop.
        }
      }
      throw error;
    }
  });
}
