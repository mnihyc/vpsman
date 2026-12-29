import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Moves the focus once the screen shows what has just changed. Fields are
 * locked while a request runs, and a locked field cannot take the focus.
 */
export function useLateFocus(ready: boolean, focus: () => void): () => void {
  const [request, setRequest] = useState(0);
  const servedRef = useRef(0);
  useEffect(() => {
    if (!ready || servedRef.current === request) return;
    servedRef.current = request;
    focus();
  });
  return useCallback(() => setRequest((count) => count + 1), []);
}
