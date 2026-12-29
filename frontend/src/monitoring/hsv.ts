export type Hsv = { h: number; s: number; v: number };

/** From #RRGGBB. */
export function hexToHsv(color: string): Hsv {
  const [r, g, b] = [1, 3, 5].map(
    (offset) => parseInt(color.slice(offset, offset + 2), 16) / 255,
  );
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let h = 0;
  if (delta !== 0) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: max === 0 ? 0 : delta / max, v: max };
}

export function hsvToHex({ h, s, v }: Hsv): string {
  const sector = (((h % 360) + 360) % 360) / 60;
  const chroma = v * s;
  const x = chroma * (1 - Math.abs((sector % 2) - 1));
  const channels = [
    [chroma, x, 0],
    [x, chroma, 0],
    [0, chroma, x],
    [0, x, chroma],
    [x, 0, chroma],
    [chroma, 0, x],
  ][Math.floor(sector)];
  return `#${channels
    .map((channel) =>
      Math.round((channel + v - chroma) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`.toUpperCase();
}

/**
 * The color a new value stands for. Gray has no hue and black no saturation,
 * so both keep what was chosen last and brightening leads back to it.
 */
export function followColor(current: Hsv, color: string): Hsv {
  if (hsvToHex(current) === color.toUpperCase()) return current;
  const next = hexToHsv(color);
  return {
    h: next.s === 0 ? current.h : next.h,
    s: next.v === 0 ? current.s : next.s,
    v: next.v,
  };
}

/** Hue is the direction from the center, saturation the distance. */
export function wheelPoint(current: Hsv, x: number, y: number): Hsv {
  const s = Math.min(1, Math.hypot(x, y));
  return {
    ...current,
    h: s === 0 ? current.h : ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360,
    s,
  };
}
