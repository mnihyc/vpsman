import { useEffect, useState } from "react";

/**
 * Loads on arrival. False until that has finished, one way or the other, so
 * that "there is nothing" is never shown before anybody has looked.
 */
export function useLoadedOnce(load: (() => Promise<unknown>) | null): boolean {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!load) {
      setLoaded(false);
      return;
    }
    let current = true;
    load()
      .catch(() => {
        // The data layer keeps the reason and the page shows it.
      })
      .finally(() => {
        if (current) setLoaded(true);
      });
    return () => {
      current = false;
    };
  }, [load]);
  return loaded;
}
