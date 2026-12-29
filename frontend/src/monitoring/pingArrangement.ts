import { pingTargetColor } from "../pingTargetDisplay";
import type { PingTargetView } from "../types";
import { byPingOrder } from "./pingTargets";

/** Order and color of one target, as they are sent to be saved. */
export type ArrangedTarget = { color: string; target_id: string };

export type Arrangement = {
  /** What is saved. */
  base: ArrangedTarget[];
  draft: ArrangedTarget[];
};

/** #RGB or #RRGGBB as #RRGGBB in capitals. Null when it is neither. */
export function canonicalColor(value: string): string | null {
  const hex = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(hex)) return hex.toUpperCase();
  if (/^#[0-9a-f]{3}$/i.test(hex)) {
    return `#${[...hex.slice(1)].map((digit) => digit + digit).join("")}`.toUpperCase();
  }
  return null;
}

export function savedArrangement(
  targets: readonly PingTargetView[],
): ArrangedTarget[] {
  return [...targets].sort(byPingOrder).map((target) => ({
    target_id: target.id,
    color: pingTargetColor(target.id, target).toUpperCase(),
  }));
}

export function sameArrangement(
  left: readonly ArrangedTarget[],
  right: readonly ArrangedTarget[],
): boolean {
  return (
    left.length === right.length &&
    left.every(
      (row, index) =>
        row.target_id === right[index].target_id &&
        row.color === right[index].color,
    )
  );
}

/**
 * The list was read again. Unsaved order and colors stay: deleted targets
 * drop out and new ones go to the end.
 */
export function refreshArrangement(
  current: Arrangement,
  targets: readonly PingTargetView[],
): Arrangement {
  const next = savedArrangement(targets);
  if (sameArrangement(current.base, current.draft)) {
    return { base: next, draft: next };
  }
  const live = new Set(next.map((row) => row.target_id));
  const staged = new Set(current.draft.map((row) => row.target_id));
  return {
    base: next,
    draft: [
      ...current.draft.filter((row) => live.has(row.target_id)),
      ...next.filter((row) => !staged.has(row.target_id)),
    ],
  };
}

/** Null while a color is not one. */
export function arrangementToSave(
  draft: readonly ArrangedTarget[],
): ArrangedTarget[] | null {
  const rows = draft.map((row) => ({
    target_id: row.target_id,
    color: canonicalColor(row.color),
  }));
  return rows.every((row): row is ArrangedTarget => row.color !== null)
    ? rows
    : null;
}

export type SavedDisplay = {
  display_color: string;
  display_order: number;
  target_id: string;
};

export function withDisplay<T extends PingTargetView>(
  target: T,
  display: ReadonlyMap<string, SavedDisplay>,
): T {
  const saved = display.get(target.id);
  return saved
    ? {
        ...target,
        display_color: saved.display_color,
        display_order: saved.display_order,
      }
    : target;
}
