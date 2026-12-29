import { useEffect, useMemo, useState } from "react";

const context = document.createElement("canvas").getContext("2d");

/** Widths of single lines of text in the console's font, by the text itself. */
export function useTextWidths(
  texts: readonly string[],
  size: number,
  weight: number,
): ReadonlyMap<string, number> {
  // The font arrives after the first paint and changes every width.
  const [fontsReady, setFontsReady] = useState(
    () => document.fonts.status === "loaded",
  );
  useEffect(() => {
    let wanted = true;
    void document.fonts.ready.then(() => {
      if (wanted) setFontsReady(true);
    });
    return () => {
      wanted = false;
    };
  }, []);
  return useMemo(() => {
    void fontsReady;
    const widths = new Map<string, number>();
    if (!context) return widths;
    context.font = `${weight} ${size}px ${getComputedStyle(document.body).fontFamily}`;
    for (const text of texts) {
      if (!widths.has(text)) {
        widths.set(text, Math.ceil(context.measureText(text).width));
      }
    }
    return widths;
  }, [fontsReady, size, texts, weight]);
}
