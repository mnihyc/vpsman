import { useRef } from "react";
import { tokenColor } from "../../ui/appearance";

/** Theme tokens for series, in the order that keeps neighbors apart. */
export const SERIES_COLORS = [
  "--c1",
  "--c2",
  "--c3",
  "--c4",
  "--c5",
  "--c6",
  "--c7",
  "--c8",
  // Additional server lines are contrast-adjusted against the active theme.
  "#007c91", "#a45519", "#ad4077", "#508029",
  "#7449b9", "#4164a1", "#877013", "#bd4531",
] as const;

/** Lines beyond the palette that can be told apart. They gain ink on hover. */
export const MUTED_COLOR = "--line-strong";

/** The same thing has the same color in every chart. */
export const CHART_COLOR = {
  received: "--c1",
  sent: "--c2",
  total: "--ink-3",
} as const;

/**
 * Color belongs to a server or target, not to its rank. When the list
 * changes, survivors keep their slot and newcomers take the free ones.
 */
export function assignColorSlots(
  previous: ReadonlyMap<string, number>,
  ids: readonly string[],
): Map<string, number> {
  const slots = new Map<string, number>();
  const used = new Set<number>();
  for (const id of ids) {
    const slot = previous.get(id);
    if (slot !== undefined && !used.has(slot)) {
      slots.set(id, slot);
      used.add(slot);
    }
  }
  let next = 0;
  for (const id of ids) {
    if (slots.has(id)) continue;
    while (used.has(next)) next += 1;
    if (next >= SERIES_COLORS.length) break;
    slots.set(id, next);
    used.add(next);
  }
  return slots;
}

/** Color token for each id, stable while ids come and go. */
export function useSeriesColors(
  ids: readonly string[],
): (id: string) => string {
  const slotsRef = useRef<ReadonlyMap<string, number>>(new Map());
  const slots = assignColorSlots(slotsRef.current, ids);
  slotsRef.current = slots;
  return (id) => {
    const slot = slots.get(id);
    return slot === undefined ? MUTED_COLOR : SERIES_COLORS[slot];
  };
}

/** A token or CSS color as the canvas needs it, legible on the surface. */
export function resolveSeriesColor(color: string): string {
  return color.startsWith("--")
    ? tokenColor(color)
    : readableOn(color, tokenColor("--surface"));
}

/** WCAG 1.4.11: graphics that carry meaning need 3:1 against the surface. */
const MINIMUM_CONTRAST = 3;

/**
 * People pick Ping colors once for light and dark. A color that would sink
 * into the current surface is moved toward its ink, just far enough.
 */
export function readableOn(color: string, surface: string): string {
  const source = parseHex(color);
  const background = parseHex(surface);
  if (!source || !background) return color;
  if (contrast(source, background) >= MINIMUM_CONTRAST) return color;
  const ink: Rgb = luminance(background) > 0.4 ? [0, 0, 0] : [255, 255, 255];
  for (let share = 0.05; share < 1; share += 0.05) {
    const mixed = source.map((channel, index) =>
      Math.round(channel + (ink[index] - channel) * share),
    ) as Rgb;
    if (contrast(mixed, background) >= MINIMUM_CONTRAST) return toHex(mixed);
  }
  return toHex(ink);
}

export function withAlpha(color: string, alpha: number): string {
  const rgb = parseHex(color);
  return rgb ? `rgba(${rgb.join(", ")}, ${alpha})` : color;
}

type Rgb = [number, number, number];

function parseHex(color: string): Rgb | null {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!match) return null;
  const digits =
    match[1].length === 3
      ? match[1].replace(/./g, (digit) => digit + digit)
      : match[1];
  return [0, 2, 4].map((offset) =>
    parseInt(digits.slice(offset, offset + 2), 16),
  ) as Rgb;
}

function toHex(rgb: Rgb): string {
  return `#${rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function luminance(rgb: Rgb): number {
  const [red, green, blue] = rgb.map((channel) => {
    const share = channel / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(left: Rgb, right: Rgb): number {
  const [high, low] = [luminance(left), luminance(right)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}
