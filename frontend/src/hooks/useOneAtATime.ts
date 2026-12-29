import { useCallback, useRef } from "react";

/**
 * Runs an action unless the last one is still going. A second click can arrive
 * before the button has been drawn as busy.
 */
export function useOneAtATime(): (
  action: () => Promise<void>,
) => Promise<void> {
  const running = useRef(false);
  return useCallback(async (action) => {
    if (running.current) return;
    running.current = true;
    try {
      await action();
    } finally {
      running.current = false;
    }
  }, []);
}
