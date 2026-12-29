/** Where servers, tunnels and labels go on the map. Pure geometry, in pixels. */

export type Point = { x: number; y: number };
export type Size = { height: number; width: number };
type Box = Point & Size;

/** A server. The position is its center. */
export type MapNode = Box & { id: string };

export type MapLine = {
  id: string;
  left: string;
  /** Labels with a routing cost are placed before the others. */
  priority: boolean;
  right: string;
};

export type MapRoute = {
  control: Point;
  end: Point;
  line: MapLine;
  path: string;
  start: Point;
};

export type MapLabel = Box & {
  /** The point of the line it belongs to. */
  anchor: Point;
};

const NODE_HEIGHT = 44;
const LABEL_HEIGHT = 24;
const CLEARANCE = 8;
/** Side by side tunnels stay as far apart as their labels need. */
const LANE = LABEL_HEIGHT + CLEARANCE;
/** How far a line swings out to pass a server in its way. */
const DETOUR = 92;
/** Fewer servers than this stand in a ring, more in a grid. */
const RING_LIMIT = 8;
const CELL = { height: 124, width: 230 };
const MARGIN = 30;

// Two vertical nodes need room for a label and its clearance between them.
// Their centers each sit NODE_HEIGHT + MARGIN from the nearest outer edge.
export const PAIR_HEIGHT = 2 * (NODE_HEIGHT + MARGIN) + NODE_HEIGHT + LABEL_HEIGHT + 2 * CLEARANCE;

/* Servers -------------------------------------------------------------------- */

/**
 * A ring while there are few servers. More of them stand in a grid with the
 * best connected one in the middle and its neighbors around it. The order
 * depends on ids and tunnels only, so nothing moves when a state changes.
 */
export function placeServers(
  servers: ReadonlyArray<{ id: string; width: number }>,
  lines: readonly MapLine[],
  viewport: Size,
): { nodes: MapNode[]; world: Size } {
  const sorted = [...servers].sort((left, right) =>
    left.id.localeCompare(right.id),
  );
  const at = (server: { id: string; width: number }, point: Point): MapNode => ({
    ...server,
    height: NODE_HEIGHT,
    x: Math.round(point.x),
    y: Math.round(point.y),
  });
  const center = { x: viewport.width / 2, y: viewport.height / 2 };
  if (sorted.length === 1) {
    return { nodes: [at(sorted[0], center)], world: viewport };
  }
  const widest = Math.max(0, ...sorted.map((server) => server.width));
  if (sorted.length <= RING_LIMIT) {
    const radius = {
      x: Math.min(380, center.x - widest / 2 - MARGIN),
      y: Math.min(240, center.y - NODE_HEIGHT - MARGIN),
    };
    // Two servers read better side by side, if a label fits between them.
    const beside =
      sorted.length === 2 && 2 * radius.x > widest + 2 * MARGIN + CELL.width / 2;
    return {
      nodes: sorted.map((server, index) => {
        const angle = (Math.PI * 2 * index) / sorted.length - Math.PI / 2;
        const turned = beside ? angle - Math.PI / 2 : angle;
        return at(server, {
          x: center.x + Math.cos(turned) * radius.x,
          y: center.y + Math.sin(turned) * radius.y,
        });
      }),
      world: viewport,
    };
  }
  const cell = {
    height: CELL.height,
    width: Math.max(CELL.width, widest + 2 * MARGIN),
  };
  const columns = Math.max(
    2,
    Math.min(
      sorted.length,
      Math.ceil(
        Math.sqrt(
          (sorted.length * viewport.width * cell.height) /
            (viewport.height * cell.width),
        ),
      ),
    ),
  );
  const rows = Math.ceil(sorted.length / columns);
  const world = {
    height: Math.max(viewport.height, rows * cell.height + 2 * MARGIN),
    width: Math.max(viewport.width, columns * cell.width + 2 * MARGIN),
  };
  const slots = Array.from({ length: columns * rows }, (_, index) => ({
    x: world.width / 2 + ((index % columns) - (columns - 1) / 2) * cell.width,
    y:
      world.height / 2 +
      (Math.floor(index / columns) - (rows - 1) / 2) * cell.height,
  }));
  const middle = { x: world.width / 2, y: world.height / 2 };
  const widths = new Map(sorted.map((server) => [server.id, server.width]));
  const placed = new Map<string, Point>();
  for (const { id, near } of hubFirst(sorted, lines)) {
    const goal = (near ? placed.get(near) : undefined) ?? middle;
    let best = 0;
    slots.forEach((slot, index) => {
      if (distance(slot, goal) < distance(slots[best], goal)) best = index;
    });
    placed.set(id, slots[best]);
    slots.splice(best, 1);
  }
  return {
    nodes: [...placed].map(([id, point]) =>
      at({ id, width: widths.get(id) ?? 0 }, point),
    ),
    world,
  };
}

/** Each server after the one it hangs on, starting with the best connected. */
function hubFirst(
  servers: ReadonlyArray<{ id: string }>,
  lines: readonly MapLine[],
): Array<{ id: string; near: string | null }> {
  const neighbors = new Map<string, Set<string>>(
    servers.map((server) => [server.id, new Set<string>()]),
  );
  for (const { left, right } of lines) {
    neighbors.get(left)?.add(right);
    neighbors.get(right)?.add(left);
  }
  const byDegree = (ids: Iterable<string>) =>
    [...ids].sort(
      (left, right) =>
        (neighbors.get(right)?.size ?? 0) - (neighbors.get(left)?.size ?? 0) ||
        left.localeCompare(right),
    );
  const order: Array<{ id: string; near: string | null }> = [];
  const seen = new Set<string>();
  for (const start of byDegree(neighbors.keys())) {
    if (seen.has(start)) continue;
    seen.add(start);
    const queue = [{ id: start, near: null as string | null }];
    for (let next = queue.shift(); next; next = queue.shift()) {
      order.push(next);
      for (const id of byDegree(neighbors.get(next.id) ?? [])) {
        if (seen.has(id) || !neighbors.has(id)) continue;
        seen.add(id);
        queue.push({ id, near: next.id });
      }
    }
  }
  return order;
}

/** Keeps a server that is moved by hand completely on the map. */
export function insideWorld(point: Point, node: Size, world: Size): Point {
  const x = node.width / 2 + CLEARANCE;
  const y = node.height / 2 + CLEARANCE;
  return {
    x: Math.max(x, Math.min(world.width - x, point.x)),
    y: Math.max(y, Math.min(world.height - y, point.y)),
  };
}

/* Tunnels -------------------------------------------------------------------- */

/**
 * One curve per tunnel. Several tunnels between the same servers run side by
 * side, and a line that would cross a third server goes around it.
 */
export function routeTunnels(
  lines: readonly MapLine[],
  nodes: readonly MapNode[],
  world: Size,
): MapRoute[] {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const pairs = new Map<string, MapLine[]>();
  for (const line of lines) {
    const key = JSON.stringify([line.left, line.right].sort());
    pairs.set(key, [...(pairs.get(key) ?? []), line]);
  }
  const routes: MapRoute[] = [];
  for (const [key, group] of pairs) {
    const [first, second] = JSON.parse(key) as [string, string];
    const a = nodeById.get(first);
    const b = nodeById.get(second);
    if (!a || !b) continue;
    group.sort((left, right) => left.id.localeCompare(right.id));
    const length = distance(a, b) || 1;
    const normal = { x: -(b.y - a.y) / length, y: (b.x - a.x) / length };
    const curves = (bend: number) =>
      group.map((line, index): MapRoute => {
        const left = nodeById.get(line.left)!;
        const right = nodeById.get(line.right)!;
        // A quadratic curve moves by half of what its control point moves.
        const offset = 2 * (bend + (index - (group.length - 1) / 2) * LANE);
        const control = {
          x: (a.x + b.x) / 2 + normal.x * offset,
          y: (a.y + b.y) / 2 + normal.y * offset,
        };
        const start = edgeOf(left, control, length / 3);
        const end = edgeOf(right, control, length / 3);
        return {
          control,
          end,
          line,
          path: `M ${start.x} ${start.y} Q ${control.x} ${control.y} ${end.x} ${end.y}`,
          start,
        };
      });
    let best = curves(0);
    let fewest = Number.POSITIVE_INFINITY;
    // Straight first, then two ways around on either side.
    for (const bend of [0, DETOUR, -DETOUR, 2 * DETOUR, -2 * DETOUR]) {
      const candidate = curves(bend);
      const crossed = crossings(candidate, nodes, a, b, world, length, bend);
      if (crossed < fewest) {
        best = candidate;
        fewest = crossed;
      }
      if (crossed === 0) break;
    }
    routes.push(...best);
  }
  return routes;
}

function crossings(
  routes: readonly MapRoute[],
  nodes: readonly MapNode[],
  a: MapNode,
  b: MapNode,
  world: Size,
  length: number,
  bend: number,
): number {
  const steps = Math.max(2, Math.ceil((length + 2 * Math.abs(bend)) / 40));
  let count = 0;
  for (const route of routes) {
    const points = Array.from({ length: steps + 1 }, (_, index) =>
      pointOn(route, index / steps),
    );
    if (
      points.some(
        (point) =>
          point.x < 4 ||
          point.x > world.width - 4 ||
          point.y < 4 ||
          point.y > world.height - 4,
      )
    ) {
      return Number.POSITIVE_INFINITY;
    }
    count += nodes.filter(
      (node) =>
        node !== a &&
        node !== b &&
        points.some(
          (point) =>
            Math.abs(point.x - node.x) < node.width / 2 + CLEARANCE &&
            Math.abs(point.y - node.y) < node.height / 2 + CLEARANCE,
        ),
    ).length;
  }
  return count;
}

export function pointOn(route: MapRoute, t: number): Point {
  const u = 1 - t;
  return {
    x:
      u * u * route.start.x + 2 * u * t * route.control.x + t * t * route.end.x,
    y:
      u * u * route.start.y + 2 * u * t * route.control.y + t * t * route.end.y,
  };
}

/** Where a line to `toward` leaves the box of a server. */
function edgeOf(node: MapNode, toward: Point, longest: number): Point {
  const dx = toward.x - node.x;
  const dy = toward.y - node.y;
  const length = Math.hypot(dx, dy) || 1;
  const gap = 4;
  const inset = Math.min(
    dx === 0 ? Infinity : ((node.width / 2 + gap) * length) / Math.abs(dx),
    dy === 0 ? Infinity : ((node.height / 2 + gap) * length) / Math.abs(dy),
    // Never past the other server when both stand close together.
    longest,
  );
  return {
    x: node.x + (dx / length) * inset,
    y: node.y + (dy / length) * inset,
  };
}

/* Labels --------------------------------------------------------------------- */

/** Places tried for one label. Large networks share a fixed amount of work. */
const tries = (labels: number) =>
  Math.max(300, Math.min(4_000, Math.floor(400_000 / Math.max(1, labels))));
/** Up to this many tunnels a label may push another one to a new place. */
const MOST_FOR_SWAPS = 160;

/**
 * Puts every label where it covers neither a server nor another label. One
 * that finds no place is left out: the list and the tooltip still name it.
 */
export function placeLabels(
  routes: readonly MapRoute[],
  nodes: readonly MapNode[],
  widths: ReadonlyMap<string, number>,
  world: Size,
): Map<string, MapLabel> {
  const servers = new BoxIndex<MapNode>();
  for (const node of nodes) servers.add(node.id, node);
  const labels = new BoxIndex<MapLabel>();
  const widthOf = (route: MapRoute) => (widths.get(route.line.id) ?? 160) + 12;
  // The tightest first: a long text on a short line has the fewest places.
  const room = (route: MapRoute) =>
    distance(route.start, route.end) / widthOf(route);
  const ordered = [...routes].sort(
    (left, right) =>
      Number(right.line.priority) - Number(left.line.priority) ||
      room(left) - room(right) ||
      left.line.id.localeCompare(right.line.id),
  );
  const routeById = new Map(routes.map((route) => [route.line.id, route]));
  const limit = tries(routes.length);
  const places = (route: MapRoute) =>
    labelPlaces(route, widthOf(route), servers, world, limit);

  for (const route of ordered) {
    const { id } = route.line;
    const spots: MapLabel[] = [];
    let found: MapLabel | null = null;
    for (const place of places(route)) {
      if (labels.touching(place, 1).length === 0) {
        found = place;
        break;
      }
      spots.push(place);
    }
    if (found) {
      labels.add(id, found);
      continue;
    }
    if (routes.length > MOST_FOR_SWAPS) continue;
    // One label placed before may sit where two would fit. Moving that one is
    // enough in practice and keeps the search short.
    const movable = new Map<string, MapLabel[]>();
    for (const place of spots) {
      const blockers = labels.touching(place, 2);
      if (blockers.length !== 1) continue;
      const [blocker] = blockers;
      let others = movable.get(blocker);
      if (!others) {
        others = [...places(routeById.get(blocker)!)].filter((other) =>
          labels.touching(other, 2).every((touched) => touched === blocker),
        );
        movable.set(blocker, others);
      }
      const moved = others.find((other) => !overlap(other, place));
      if (moved) {
        labels.remove(blocker);
        labels.add(blocker, moved);
        labels.add(id, place);
        break;
      }
    }
  }
  return labels.boxes;
}

function* labelPlaces(
  route: MapRoute,
  width: number,
  servers: BoxIndex<MapNode>,
  world: Size,
  limit: number,
): Generator<MapLabel> {
  const length = distance(route.start, route.end) || 1;
  const normal = {
    x: -(route.end.y - route.start.y) / length,
    y: (route.end.x - route.start.x) / length,
  };
  // Far enough to clear half a server and half of the label itself.
  const lanes = Math.ceil((NODE_HEIGHT + width / 2 + CLEARANCE) / LANE);
  const offsets = [0];
  for (let lane = 1; lane <= lanes; lane += 1) {
    offsets.push(lane * LANE, -lane * LANE);
  }
  for (let offset = CLEARANCE; offset < lanes * LANE; offset += CLEARANCE) {
    if (offset % LANE !== 0) offsets.push(offset, -offset);
  }
  const steps = Math.ceil(length / CLEARANCE);
  const along = [0.5, 0.35, 0.65, 0.2, 0.8, 0, 1];
  along.push(
    ...Array.from(
      { length: Math.max(0, steps - 1) },
      (_, index) => (index + 1) / steps,
    ).sort((left, right) => Math.abs(left - 0.5) - Math.abs(right - 0.5)),
  );
  let tried = 0;
  for (const offset of offsets) {
    for (const t of along) {
      tried += 1;
      if (tried > limit) return;
      const anchor = pointOn(route, t);
      const place = {
        anchor,
        height: LABEL_HEIGHT,
        width,
        x: anchor.x + normal.x * offset,
        y: anchor.y + normal.y * offset,
      };
      if (
        place.x - width / 2 < CLEARANCE ||
        place.x + width / 2 > world.width - CLEARANCE ||
        place.y - LABEL_HEIGHT / 2 < CLEARANCE ||
        place.y + LABEL_HEIGHT / 2 > world.height - CLEARANCE ||
        servers.touching(place, 1).length > 0
      ) {
        continue;
      }
      yield place;
    }
  }
}

/** Boxes by the squares they lie in, so that only close ones are compared. */
class BoxIndex<T extends Box> {
  readonly boxes = new Map<string, T>();
  private readonly squares = new Map<number, Set<string>>();

  add(id: string, box: T): void {
    this.boxes.set(id, box);
    this.eachSquare(box, (square) => {
      const ids = this.squares.get(square) ?? new Set();
      ids.add(id);
      this.squares.set(square, ids);
    });
  }

  remove(id: string): void {
    const box = this.boxes.get(id);
    if (!box) return;
    this.eachSquare(box, (square) => this.squares.get(square)?.delete(id));
    this.boxes.delete(id);
  }

  /** Ids of the boxes too close to this one, at most `most` of them. */
  touching(box: Box, most: number): string[] {
    const found: string[] = [];
    this.eachSquare(box, (square) => {
      for (const id of this.squares.get(square) ?? []) {
        if (found.length >= most) return;
        if (!found.includes(id) && overlap(box, this.boxes.get(id)!)) {
          found.push(id);
        }
      }
    });
    return found;
  }

  private eachSquare(box: Box, visit: (square: number) => void): void {
    const size = 128;
    const x = box.width / 2 + CLEARANCE;
    const y = box.height / 2 + CLEARANCE;
    for (
      let column = Math.floor((box.x - x) / size);
      column <= Math.floor((box.x + x) / size);
      column += 1
    ) {
      for (
        let row = Math.floor((box.y - y) / size);
        row <= Math.floor((box.y + y) / size);
        row += 1
      ) {
        visit(column * 65_536 + row);
      }
    }
  }
}

function overlap(left: Box, right: Box): boolean {
  return (
    Math.abs(left.x - right.x) < (left.width + right.width) / 2 + CLEARANCE &&
    Math.abs(left.y - right.y) < (left.height + right.height) / 2 + CLEARANCE
  );
}

function distance(left: Point, right: Point): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}
