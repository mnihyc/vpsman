import { useEffect, useRef } from "react";
import { useConsole } from "../console/ConsoleContext";

/**
 * Rereads a list while its page is open and the browser tab is visible, and
 * right away when the tab was hidden for longer than one interval. The first
 * load belongs to the page itself.
 */
export function useSteadyRefresh(load: () => unknown, everyMs: number): void {
  const { documentVisible } = useConsole().dashboard;
  const latest = useRef(load);
  latest.current = load;
  const lastRun = useRef(Date.now());
  useEffect(() => {
    if (!documentVisible) return undefined;
    const run = () => {
      lastRun.current = Date.now();
      void latest.current();
    };
    if (Date.now() - lastRun.current > everyMs) run();
    const timer = window.setInterval(run, everyMs);
    return () => window.clearInterval(timer);
  }, [documentVisible, everyMs]);
}
