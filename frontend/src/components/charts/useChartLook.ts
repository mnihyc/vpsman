import { useCallback, useState } from "react";

/** How somebody reads a chart. */
type ChartLook = {
  /** Its values as a table. */
  asTable: boolean;
  /** The value axis covers only the data instead of starting at zero. */
  fit: boolean;
};

const USUAL: ChartLook = { asTable: false, fit: false };

/** Kept while the console is open, so a chart comes back the way it was left. */
const looks = new Map<string, ChartLook>();

export function useChartLook(name: string): {
  change: (patch: Partial<ChartLook>) => void;
  look: ChartLook;
} {
  const [, redraw] = useState(0);
  const change = useCallback(
    (patch: Partial<ChartLook>) => {
      looks.set(name, { ...(looks.get(name) ?? USUAL), ...patch });
      redraw((count) => count + 1);
    },
    [name],
  );
  return { change, look: looks.get(name) ?? USUAL };
}
