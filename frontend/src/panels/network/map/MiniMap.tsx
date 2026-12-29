import type { PointerEvent } from "react";
import type { MapNode, MapRoute, Point, Size } from "./mapLayout";
import type { MapView } from "./mapView";

/** Shows where on a large map the window is. Drag or click to go elsewhere. */
export function MiniMap({
  nodes,
  onMove,
  routes,
  stateOf,
  view,
  viewport,
  world,
}: {
  nodes: readonly MapNode[];
  /** Asks to bring this point of the map into the middle. */
  onMove: (center: Point) => void;
  routes: readonly MapRoute[];
  stateOf: (tunnelId: string) => string;
  view: MapView;
  viewport: Size;
  world: Size;
}) {
  function go(event: PointerEvent<SVGSVGElement>) {
    if (event.buttons !== 1) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const box = event.currentTarget.getBoundingClientRect();
    onMove({
      x: ((event.clientX - box.left) / box.width) * world.width,
      y: ((event.clientY - box.top) / box.height) * world.height,
    });
  }
  return (
    <svg
      aria-hidden
      className="netMini"
      onPointerDown={go}
      onPointerMove={go}
      // Leave most of a short canvas visible. Constrain the width to keep
      // pointer positions proportional in both dimensions.
      style={{
        aspectRatio: `${world.width} / ${world.height}`,
        maxWidth: `${(40 * world.width) / world.height}cqh`,
      }}
      viewBox={`0 0 ${world.width} ${world.height}`}
    >
      {routes.map(({ line, path }) => (
        <path data-state={stateOf(line.id)} d={path} key={line.id} />
      ))}
      {nodes.map((node) => (
        <rect
          height={node.height}
          key={node.id}
          rx={8}
          width={node.width}
          x={node.x - node.width / 2}
          y={node.y - node.height / 2}
        />
      ))}
      <rect
        className="netMiniWindow"
        height={viewport.height / view.zoom}
        width={viewport.width / view.zoom}
        x={-view.x / view.zoom}
        y={-view.y / view.zoom}
      />
    </svg>
  );
}
