import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { useListMemory } from "../../../listMemory";
import { IconButton } from "../../../ui/controls";
import {
  insideWorld,
  PAIR_HEIGHT,
  placeLabels,
  placeServers,
  pointOn,
  routeTunnels,
  type MapLabel,
  type MapLine,
  type MapNode,
  type MapRoute,
  type Point,
  type Size,
} from "./mapLayout";
import {
  keptInSight,
  revealing,
  startView,
  zoomAt,
  zoomLimits,
  type MapView,
} from "./mapView";
import { MiniMap } from "./MiniMap";
import type { MapPlaces } from "./useMapPlaces";
import { useTextWidths } from "./useTextWidths";

export type MapServer = {
  /** Second line, such as "DE, 3 tunnels". */
  detail: string;
  id: string;
  name: string;
  /** Only a server that needs a word gets a color. */
  state: "bad" | "off" | "ok" | "warn";
  /** Everything about it in a few lines, on hover. */
  title: string;
};

export type MapTunnel = {
  id: string;
  /** Name and routing cost, as short as the map needs them. */
  label: string;
  left: string;
  right: string;
  /** Routing costs matter most, so their labels are placed first. */
  routed: boolean;
  state: "healthy" | "problem" | "unconfirmed";
  title: string;
};

export type MapSelection = { id: string; kind: "server" | "tunnel" } | null;

/** A part of the map, and the filters it was the answer to. */
type KeptView = { question: string; view: MapView };

const NAME_SIZE = 13;
const LABEL_SIZE = 12;
/** A press that moves less than this is a click. */
const CLICK_SLACK = 4;
const STEP = 10;
/** More tunnels than this are a crowd. */
const CROWD = 10;
const NUDGE: Record<string, readonly [number, number]> = {
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
};

type Drag = {
  from: Point;
  moved: boolean;
  origin: Point;
  /** The server that is moved. The map itself when missing. */
  serverId: string | null;
};

/**
 * Servers and the tunnels between them. Moving a server only changes this
 * picture; nothing on a server or in a tunnel changes.
 */
export function MapCanvas({
  onMove,
  onSelect,
  places,
  question,
  selection,
  servers,
  tunnels,
}: {
  onMove: (id: string, place: Point) => void;
  onSelect: (selection: MapSelection) => void;
  /** Servers that were moved by hand. */
  places: MapPlaces;
  /** What is asked for. Another question shows its answer from the start. */
  question: string;
  selection: MapSelection;
  servers: readonly MapServer[];
  tunnels: readonly MapTunnel[];
}) {
  const frame = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const viewport = useSize(frame);
  const nameWidths = useTextWidths(
    useMemo(() => servers.map((server) => shortName(server.name)), [servers]),
    NAME_SIZE,
    600,
  );
  const detailWidths = useTextWidths(
    useMemo(() => servers.map((server) => server.detail), [servers]),
    LABEL_SIZE,
    400,
  );
  const labelWidths = useTextWidths(
    useMemo(() => tunnels.map((tunnel) => tunnel.label), [tunnels]),
    LABEL_SIZE,
    500,
  );

  /* Geometry ------------------------------------------------------------------ */

  const lines = useMemo(
    () =>
      tunnels.map(
        ({ id, left, right, routed }): MapLine => ({
          id,
          left,
          priority: routed,
          right,
        }),
      ),
    [tunnels],
  );
  // A phone would squeeze the ring, so the map is at least this wide. Two
  // servers stand one above the other there and need no more than the screen.
  const least = servers.length <= 2 ? 320 : 640;
  const room = useMemo(
    (): Size => ({
      height: Math.max(servers.length <= 2 ? PAIR_HEIGHT : 360, viewport.height),
      width: Math.max(least, viewport.width),
    }),
    [least, servers.length, viewport.height, viewport.width],
  );
  const { nodes: placed, world } = useMemo(
    () =>
      placeServers(
        servers.map((server) => ({
          id: server.id,
          width:
            Math.max(
              nameWidths.get(shortName(server.name)) ?? 120,
              detailWidths.get(server.detail) ?? 0,
            ) + (server.state === "ok" ? 28 : 42),
        })),
        lines,
        room,
      ),
    [detailWidths, lines, nameWidths, room, servers],
  );
  const nodes = useMemo(
    () =>
      placed.map((node): MapNode => {
        const place = places[node.id];
        const point = place
          ? { x: place.x * world.width, y: place.y * world.height }
          : node;
        return { ...node, ...insideWorld(point, node, world) };
      }),
    [placed, places, world],
  );
  const moveTo = (node: MapNode, point: Point) => {
    const { x, y } = insideWorld(point, node, world);
    onMove(node.id, { x: x / world.width, y: y / world.height });
  };
  const nodeById = useMemo(
    () => new Map(nodes.map((node) => [node.id, node])),
    [nodes],
  );
  const [dragging, setDragging] = useState<string | null>(null);
  // While a server is dragged only its own tunnels follow. The rest of the
  // picture, and the search for good places, waits for the drop.
  const settledRoutes = useRef<MapRoute[]>([]);
  const routes = useMemo(() => {
    if (dragging === null) {
      settledRoutes.current = routeTunnels(lines, nodes, world);
      return settledRoutes.current;
    }
    const follows = (line: MapLine) =>
      line.left === dragging || line.right === dragging;
    return [
      ...settledRoutes.current.filter((route) => !follows(route.line)),
      ...routeTunnels(lines.filter(follows), nodes, world),
    ];
  }, [dragging, lines, nodes, world]);
  const settled = useRef<Map<string, MapLabel>>(new Map());
  const labels = useMemo(() => {
    if (dragging === null) {
      const widths = new Map(
        tunnels.map((tunnel) => [
          tunnel.id,
          labelWidths.get(tunnel.label) ?? 160,
        ]),
      );
      settled.current = placeLabels(routes, nodes, widths, world);
      return settled.current;
    }
    const riding = new Map(settled.current);
    for (const route of routes) {
      const known = settled.current.get(route.line.id);
      if (
        known &&
        (route.line.left === dragging || route.line.right === dragging)
      ) {
        const anchor = pointOn(route, 0.5);
        riding.set(route.line.id, { ...known, ...anchor, anchor });
      }
    }
    return riding;
  }, [dragging, labelWidths, nodes, routes, tunnels, world]);

  /* What is in sight ------------------------------------------------------------ */

  // Coming back to the map shows the part that was being looked at.
  const [kept, keep] = useListMemory<KeptView | null>("stays:map-view", null);
  const [chosenView, setChosenView] = useState<MapView | null>(
    kept?.question === question ? kept.view : null,
  );
  const shownView = useRef<KeptView | null>(null);
  shownView.current = chosenView && { question, view: chosenView };
  useEffect(() => () => keep(shownView.current), [keep]);
  const view = useMemo(
    () =>
      chosenView
        ? keptInSight(chosenView, world, viewport)
        : startView(world, viewport),
    [chosenView, viewport, world],
  );
  const asked = useRef(question);
  useEffect(() => {
    if (asked.current === question) return;
    asked.current = question;
    setChosenView(null);
  }, [question]);
  const latest = useRef({ nodeById, tunnels, view, viewport, world });
  latest.current = { nodeById, tunnels, view, viewport, world };
  const zoomTo = useCallback((zoom: number, point?: Point) => {
    const { view: now, viewport: shown, world: whole } = latest.current;
    setChosenView(
      zoomAt(
        now,
        zoom,
        point ?? { x: shown.width / 2, y: shown.height / 2 },
        whole,
        shown,
      ),
    );
  }, []);

  // Something chosen in the list must be visible on the map as well. Only a
  // new choice moves the map, never a server that was dragged.
  const chosen = selection ? `${selection.kind}:${selection.id}` : null;
  const hasServers = nodes.length > 0;
  useEffect(() => {
    if (!chosen || !hasServers) return;
    const { nodeById: known, tunnels: drawn } = latest.current;
    const [kind, id] = [
      chosen.slice(0, chosen.indexOf(":")),
      chosen.slice(chosen.indexOf(":") + 1),
    ];
    const ends =
      kind === "server"
        ? [id]
        : drawn
            .filter((tunnel) => tunnel.id === id)
            .flatMap((tunnel) => [tunnel.left, tunnel.right]);
    const { view: now, viewport: shown, world: whole } = latest.current;
    const next = revealing(
      now,
      ends.flatMap((end) => known.get(end) ?? []),
      whole,
      shown,
    );
    if (next !== now) setChosenView(next);
  }, [chosen, hasServers]);

  // React listens passively, but the wheel must zoom instead of scrolling.
  useEffect(() => {
    const element = svg.current;
    if (!element) return undefined;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = element.getBoundingClientRect();
      zoomTo(latest.current.view.zoom * Math.exp(-event.deltaY * 0.0015), {
        x: event.clientX - box.left,
        y: event.clientY - box.top,
      });
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [zoomTo]);

  /* Pointer --------------------------------------------------------------------- */

  const drag = useRef<Drag | null>(null);
  const fingers = useRef(new Map<number, Point>());
  const pinch = useRef<{ distance: number; zoom: number } | null>(null);

  function pointOf(event: PointerEvent): Point {
    const box = svg.current?.getBoundingClientRect();
    return {
      x: event.clientX - (box?.left ?? 0),
      y: event.clientY - (box?.top ?? 0),
    };
  }

  function press(event: PointerEvent<SVGElement>, server?: MapNode) {
    if (event.button !== 0) return;
    event.stopPropagation();
    const from = pointOf(event);
    fingers.current.set(event.pointerId, from);
    svg.current?.setPointerCapture(event.pointerId);
    if (fingers.current.size === 2) {
      const [first, second] = [...fingers.current.values()];
      drag.current = null;
      setDragging(null);
      pinch.current = {
        distance: Math.hypot(first.x - second.x, first.y - second.y) || 1,
        zoom: view.zoom,
      };
      return;
    }
    drag.current = {
      from,
      moved: false,
      origin: server ? { x: server.x, y: server.y } : { x: view.x, y: view.y },
      serverId: server?.id ?? null,
    };
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    if (!fingers.current.has(event.pointerId)) return;
    const point = pointOf(event);
    fingers.current.set(event.pointerId, point);
    if (pinch.current && fingers.current.size === 2) {
      const [first, second] = [...fingers.current.values()];
      const distance = Math.hypot(first.x - second.x, first.y - second.y);
      zoomTo((pinch.current.zoom * distance) / pinch.current.distance, {
        x: (first.x + second.x) / 2,
        y: (first.y + second.y) / 2,
      });
      return;
    }
    const current = drag.current;
    if (!current) return;
    const dx = point.x - current.from.x;
    const dy = point.y - current.from.y;
    if (!current.moved && Math.hypot(dx, dy) < CLICK_SLACK) return;
    current.moved = true;
    if (current.serverId) {
      const node = nodeById.get(current.serverId);
      if (!node) return;
      setDragging(current.serverId);
      moveTo(node, {
        x: current.origin.x + dx / view.zoom,
        y: current.origin.y + dy / view.zoom,
      });
    } else {
      setChosenView({
        x: current.origin.x + dx,
        y: current.origin.y + dy,
        zoom: view.zoom,
      });
    }
  }

  function release(event: PointerEvent<SVGSVGElement>) {
    if (!fingers.current.delete(event.pointerId)) return;
    if (fingers.current.size < 2) pinch.current = null;
    const current = drag.current;
    drag.current = null;
    setDragging(null);
    if (!current || current.moved || event.type !== "pointerup") return;
    // A click on the empty map leads back to the whole list.
    onSelect(
      current.serverId ? { id: current.serverId, kind: "server" } : null,
    );
  }

  function nudge(event: KeyboardEvent, node: MapNode) {
    const direction = NUDGE[event.key];
    if (!direction) return;
    event.preventDefault();
    const step = event.shiftKey ? 1 : STEP;
    moveTo(node, {
      x: node.x + direction[0] * step,
      y: node.y + direction[1] * step,
    });
  }

  const chooseWithKey = (event: KeyboardEvent, next: MapSelection) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onSelect(next);
  };

  const [smallest, largest] = zoomLimits(world, viewport);
  const serverById = new Map(servers.map((server) => [server.id, server]));
  const tunnelById = new Map(tunnels.map((tunnel) => [tunnel.id, tunnel]));
  const isChosen = (kind: "server" | "tunnel", id: string) =>
    selection?.kind === kind && selection.id === id;
  // In a crowded picture everything else steps back from what is chosen.
  const isFaded = (line: MapLine) =>
    selection !== null &&
    routes.length > CROWD &&
    !(selection.kind === "tunnel"
      ? line.id === selection.id
      : line.left === selection.id || line.right === selection.id);
  const drawn = [...routes].sort(
    (left, right) =>
      weight(tunnelById.get(left.line.id)) -
      weight(tunnelById.get(right.line.id)),
  );
  // A wide, short viewport can crop the drawing margins while keeping
  // both endpoints in sight. An overview would cover the very path it shows.
  const overflows = nodes.some(
    ({ x, y, width, height }) =>
      view.x + (x - width / 2) * view.zoom < 0 ||
      view.y + (y - height / 2) * view.zoom < 0 ||
      view.x + (x + width / 2) * view.zoom > viewport.width ||
      view.y + (y + height / 2) * view.zoom > viewport.height,
  );

  return (
    <div className="netCanvas" ref={frame}>
      <svg
        aria-label="Map of servers and tunnels"
        data-dragging={dragging !== null || undefined}
        onLostPointerCapture={release}
        onPointerCancel={release}
        onPointerDown={(event) => press(event)}
        onPointerMove={move}
        onPointerUp={release}
        ref={svg}
        role="group"
      >
        <g transform={`translate(${view.x} ${view.y}) scale(${view.zoom})`}>
          {drawn.map(({ line, path }) => {
            const tunnel = tunnelById.get(line.id);
            if (!tunnel) return null;
            return (
              <g
                aria-label={tunnel.label}
                aria-pressed={isChosen("tunnel", line.id)}
                className="netLine"
                data-faded={isFaded(line) || undefined}
                data-state={tunnel.state}
                key={line.id}
                onClick={() => onSelect({ id: line.id, kind: "tunnel" })}
                onKeyDown={(event) =>
                  chooseWithKey(event, { id: line.id, kind: "tunnel" })
                }
                onPointerDown={(event) => event.stopPropagation()}
                role="button"
                tabIndex={0}
              >
                <title>{tunnel.title}</title>
                <path className="netLineHit" d={path} />
                <path className="netLineShown" d={path} />
              </g>
            );
          })}
          {routes.map(({ line }) => {
            const label = labels.get(line.id);
            const tunnel = tunnelById.get(line.id);
            return label && tunnel ? (
              <g
                aria-hidden
                className="netLabel"
                data-chosen={isChosen("tunnel", line.id) || undefined}
                data-faded={isFaded(line) || undefined}
                key={line.id}
                onClick={() => onSelect({ id: line.id, kind: "tunnel" })}
                onPointerDown={(event) => event.stopPropagation()}
              >
                <title>{tunnel.title}</title>
                <line
                  x1={label.x}
                  x2={label.anchor.x}
                  y1={label.y}
                  y2={label.anchor.y}
                />
                <rect
                  height={label.height}
                  rx={5}
                  width={label.width}
                  x={label.x - label.width / 2}
                  y={label.y - label.height / 2}
                />
                <text x={label.x} y={label.y}>
                  {tunnel.label}
                </text>
              </g>
            ) : null;
          })}
          {nodes.map((node) => {
            const server = serverById.get(node.id);
            if (!server) return null;
            const left = node.x - node.width / 2;
            const text = server.state === "ok" ? left + 14 : left + 28;
            return (
              <g
                aria-label={`${server.name}, ${server.detail}`}
                aria-pressed={isChosen("server", node.id)}
                className="netNode"
                data-state={server.state}
                key={node.id}
                onKeyDown={(event) => {
                  chooseWithKey(event, { id: node.id, kind: "server" });
                  nudge(event, node);
                }}
                onPointerDown={(event) => press(event, node)}
                role="button"
                tabIndex={0}
              >
                <title>{server.title}</title>
                <rect
                  height={node.height}
                  rx={8}
                  width={node.width}
                  x={left}
                  y={node.y - node.height / 2}
                />
                {server.state !== "ok" && (
                  <circle cx={left + 15} cy={node.y} r={4} />
                )}
                <text className="netNodeName" x={text} y={node.y - 7}>
                  {shortName(server.name)}
                </text>
                <text x={text} y={node.y + 10}>
                  {server.detail}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
      <div className="netZoom">
        <IconButton
          disabled={view.zoom <= smallest + 0.001}
          icon={ZoomOut}
          label="Zoom out"
          onClick={() => zoomTo(view.zoom / 1.25)}
        />
        <span className="num">{Math.round(view.zoom * 100)}%</span>
        <IconButton
          disabled={view.zoom >= largest - 0.001}
          icon={ZoomIn}
          label="Zoom in"
          onClick={() => zoomTo(view.zoom * 1.25)}
        />
        <IconButton
          icon={Maximize2}
          label="Reset the view"
          onClick={() => setChosenView(null)}
        />
      </div>
      {overflows && (
        <MiniMap
          nodes={nodes}
          onMove={(center) =>
            setChosenView({
              x: viewport.width / 2 - center.x * view.zoom,
              y: viewport.height / 2 - center.y * view.zoom,
              zoom: view.zoom,
            })
          }
          routes={routes}
          stateOf={(id) => tunnelById.get(id)?.state ?? "unconfirmed"}
          view={view}
          viewport={viewport}
          world={world}
        />
      )}
    </div>
  );
}

/** Lines that need a look lie on top of the others. */
function weight(tunnel: MapTunnel | undefined): number {
  return tunnel?.state === "problem" ? 2 : tunnel?.state === "healthy" ? 0 : 1;
}

/** Long names keep their start and their end, which tell servers apart. */
function shortName(name: string): string {
  return name.length <= 24 ? name : `${name.slice(0, 16)}…${name.slice(-6)}`;
}

function useSize(ref: React.RefObject<HTMLElement | null>): Size {
  const [size, setSize] = useState<Size>({ height: 600, width: 900 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const read = () => {
      const { height, width } = element.getBoundingClientRect();
      if (width > 0 && height > 0) {
        setSize((known) =>
          known.width === width && known.height === height
            ? known
            : { height, width },
        );
      }
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}
