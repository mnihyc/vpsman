import type { Point, Size } from "./mapLayout";

/** What part of the map is on the screen. The offset is in screen pixels. */
export type MapView = { x: number; y: number; zoom: number };

/** From here on every label can be read. */
const READABLE = 0.8;
const MOST = 2.8;
/** So much of the map always stays on the screen, or it could get lost. */
const KEEP = 80;

export function fittingZoom(world: Size, viewport: Size): number {
  return Math.min(
    1,
    viewport.width / world.width,
    viewport.height / world.height,
  );
}

/**
 * Everything at once while it can be read. A large network starts in its
 * middle, where the best connected server stands.
 */
export function startView(world: Size, viewport: Size): MapView {
  const fit = fittingZoom(world, viewport);
  const zoom = fit >= READABLE ? fit : viewport.width < 700 ? READABLE : 1;
  return {
    x: (viewport.width - world.width * zoom) / 2,
    y: (viewport.height - world.height * zoom) / 2,
    zoom,
  };
}

export function zoomLimits(world: Size, viewport: Size): [number, number] {
  return [Math.min(READABLE, fittingZoom(world, viewport)), MOST];
}

/** Zooms so that the point under the pointer stays where it is. */
export function zoomAt(
  view: MapView,
  zoom: number,
  point: Point,
  world: Size,
  viewport: Size,
): MapView {
  const [least, most] = zoomLimits(world, viewport);
  const next = Math.max(least, Math.min(most, zoom));
  const factor = next / view.zoom;
  return keptInSight(
    {
      x: point.x - (point.x - view.x) * factor,
      y: point.y - (point.y - view.y) * factor,
      zoom: next,
    },
    world,
    viewport,
  );
}

export function keptInSight(
  view: MapView,
  world: Size,
  viewport: Size,
): MapView {
  const keep = (offset: number, shown: number, whole: number) =>
    Math.max(KEEP - whole * view.zoom, Math.min(shown - KEEP, offset));
  return {
    ...view,
    x: keep(view.x, viewport.width, world.width),
    y: keep(view.y, viewport.height, world.height),
  };
}

/** Moves only when something of it is out of sight, and zooms out if it must. */
export function revealing(
  view: MapView,
  points: readonly Point[],
  world: Size,
  viewport: Size,
): MapView {
  if (points.length === 0) return view;
  const margin = { x: 100, y: 50 };
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const box = {
    bottom: Math.max(...ys) + margin.y,
    left: Math.min(...xs) - margin.x,
    right: Math.max(...xs) + margin.x,
    top: Math.min(...ys) - margin.y,
  };
  const inSight =
    box.left * view.zoom + view.x >= 0 &&
    box.right * view.zoom + view.x <= viewport.width &&
    box.top * view.zoom + view.y >= 0 &&
    box.bottom * view.zoom + view.y <= viewport.height;
  if (inSight) return view;
  const zoom = Math.max(
    zoomLimits(world, viewport)[0],
    Math.min(
      view.zoom,
      viewport.width / (box.right - box.left),
      viewport.height / (box.bottom - box.top),
    ),
  );
  return keptInSight(
    {
      x: viewport.width / 2 - ((box.left + box.right) / 2) * zoom,
      y: viewport.height / 2 - ((box.top + box.bottom) / 2) * zoom,
      zoom,
    },
    world,
    viewport,
  );
}
