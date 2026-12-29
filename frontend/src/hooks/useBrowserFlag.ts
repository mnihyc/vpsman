import { useCallback, useState } from "react";

/**
 * A small yes/no choice this browser remembers, such as "wrap long lines".
 * Settings > Preferences can clear these together with other choices.
 */
export function useBrowserFlag(
  key: `vpsman.${string}`,
  initial: boolean,
): [boolean, (value: boolean) => void] {
  const [value, setValue] = useState(() => {
    try {
      const stored = window.localStorage.getItem(key);
      return stored === null ? initial : stored === "true";
    } catch {
      return initial;
    }
  });
  const change = useCallback(
    (next: boolean) => {
      setValue(next);
      try {
        window.localStorage.setItem(key, String(next));
      } catch {
        // Without storage the choice still holds until the page is closed.
      }
    },
    [key],
  );
  return [value, change];
}
