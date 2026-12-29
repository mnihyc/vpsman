import { expect, test } from "@playwright/test";
import {
  placeLabels,
  placeServers,
  pointOn,
  routeTunnels,
  type MapLabel,
  type MapLine,
  type MapNode,
} from "../src/panels/network/map/mapLayout";
import {
  fittingZoom,
  keptInSight,
  revealing,
  startView,
  zoomAt,
} from "../src/panels/network/map/mapView";

const VIEWPORT = { height: 700, width: 1000 };

const servers = (count: number, width = 150) =>
  Array.from({ length: count }, (_, index) => ({
    id: `server-${String(index).padStart(3, "0")}`,
    width,
  }));
const line = (id: string, left: string, right: string): MapLine => ({
  id,
  left,
  priority: true,
  right,
});

type Box = { height: number; width: number; x: number; y: number };
const overlap = (left: Box, right: Box) =>
  Math.abs(left.x - right.x) < (left.width + right.width) / 2 &&
  Math.abs(left.y - right.y) < (left.height + right.height) / 2;
const at = (nodes: readonly MapNode[], id: string) =>
  nodes.find((node) => node.id === id)!;

function expectNothingCovered(nodes: MapNode[], labels: Map<string, MapLabel>) {
  const boxes = [...labels.values()];
  const wrong = [
    ...boxes.flatMap((label, index) =>
      boxes
        .slice(index + 1)
        .filter((other) => overlap(label, other))
        .map(() => "label on label"),
    ),
    ...boxes.flatMap((label) =>
      nodes.filter((node) => overlap(label, node)).map(() => "label on server"),
    ),
    ...nodes.flatMap((node, index) =>
      nodes
        .slice(index + 1)
        .filter((other) => overlap(node, other))
        .map(() => "server on server"),
    ),
  ];
  expect(wrong).toEqual([]);
}

test("a small network stands in a ring inside the window", () => {
  for (const count of [1, 2, 3, 5, 8]) {
    const { nodes, world } = placeServers(servers(count), [], VIEWPORT);
    expect(world).toEqual(VIEWPORT);
    expect(nodes).toHaveLength(count);
    for (const node of nodes) {
      expect(node.x - node.width / 2).toBeGreaterThanOrEqual(0);
      expect(node.x + node.width / 2).toBeLessThanOrEqual(world.width);
      expect(node.y - node.height / 2).toBeGreaterThanOrEqual(0);
      expect(node.y + node.height / 2).toBeLessThanOrEqual(world.height);
    }
    expectNothingCovered(nodes, new Map());
  }
  const pair = placeServers(servers(2), [], VIEWPORT).nodes;
  expect(pair[0].y).toBe(pair[1].y);
});

test("two servers stand side by side, on a phone one above the other", () => {
  const place = (width: number) => {
    const { nodes, world } = placeServers(servers(2), [], { height: 480, width });
    expect(startView(world, { height: 480, width }).zoom).toBe(1);
    return nodes;
  };
  const [left, right] = place(1000);
  expect(left.y).toBe(right.y);
  const [upper, lower] = place(390);
  expect(upper.x).toBe(lower.x);
  // Between them is room for the name of their tunnel.
  expect(lower.y - upper.y).toBeGreaterThan(150);
});

test("the best connected server stands in the middle, its neighbors around it", () => {
  const all = servers(30);
  const hub = all[17].id;
  const lines = all
    .filter((server) => server.id !== hub)
    .slice(0, 8)
    .map((server) => line(`t-${server.id}`, server.id, hub));
  const { nodes, world } = placeServers(all, lines, VIEWPORT);
  const center = { x: world.width / 2, y: world.height / 2 };
  const away = (node: MapNode) =>
    Math.hypot(node.x - center.x, node.y - center.y);
  const hubNode = at(nodes, hub);
  expect(nodes.every((node) => away(node) >= away(hubNode))).toBe(true);
  const fromHub = (node: MapNode) =>
    Math.hypot(node.x - hubNode.x, node.y - hubNode.y);
  const connected = new Set(lines.map((entry) => entry.left));
  const farthestNeighbor = Math.max(
    ...nodes.filter((node) => connected.has(node.id)).map(fromHub),
  );
  const strangers = nodes.filter(
    (node) => node.id !== hub && !connected.has(node.id),
  );
  expect(
    strangers.filter((node) => fromHub(node) < farthestNeighbor - 1),
  ).toEqual([]);
});

test("servers stand still when only the order of the data changes", () => {
  const all = servers(20);
  const lines = all
    .slice(1)
    .map((server, index) => line(`t${index}`, all[index >> 1].id, server.id));
  const first = placeServers(all, lines, VIEWPORT).nodes;
  const second = placeServers(
    [...all].reverse(),
    [...lines].reverse(),
    VIEWPORT,
  ).nodes;
  for (const node of first) {
    expect(at(second, node.id)).toMatchObject({ x: node.x, y: node.y });
  }
});

test("tunnels between the same servers run apart and keep their own label", () => {
  const { nodes, world } = placeServers(servers(2), [], VIEWPORT);
  const lines = [
    line("a", nodes[0].id, nodes[1].id),
    // The other way round is still the same pair.
    line("b", nodes[1].id, nodes[0].id),
    line("c", nodes[0].id, nodes[1].id),
  ];
  const routes = routeTunnels(lines, nodes, world);
  const middles = routes
    .map((route) => pointOn(route, 0.5).y)
    .sort((left, right) => left - right);
  expect(middles[1] - middles[0]).toBeGreaterThanOrEqual(32);
  expect(middles[2] - middles[1]).toBeGreaterThanOrEqual(32);
  const labels = placeLabels(routes, nodes, new Map(), world);
  expect([...labels.keys()].sort()).toEqual(["a", "b", "c"]);
  expectNothingCovered(nodes, labels);
});

test("a line goes around a server that stands in its way", () => {
  const box = { height: 44, width: 150 };
  const nodes: MapNode[] = [
    { ...box, id: "left", x: 150, y: 350 },
    { ...box, id: "between", x: 500, y: 350 },
    { ...box, id: "right", x: 850, y: 350 },
  ];
  const [route] = routeTunnels([line("t", "left", "right")], nodes, VIEWPORT);
  const nearest = Array.from({ length: 101 }, (_, index) =>
    pointOn(route, index / 100),
  ).filter(
    (point) => Math.abs(point.x - 500) < 75 && Math.abs(point.y - 350) < 22,
  );
  expect(nearest).toEqual([]);
});

test("a hundred servers get readable, separate labels in reasonable time", () => {
  const all = servers(100);
  const lines = [
    ...all.slice(1).map((server, index) =>
      line(`tree-${index}`, all[Math.floor(index / 6)].id, server.id),
    ),
    ...Array.from({ length: 50 }, (_, index) =>
      line(`mesh-${index}`, all[index].id, all[(index * 7 + 13) % 100].id),
    ),
  ];
  // Time on the processor: a busy machine must not decide about the layout.
  const started = process.cpuUsage();
  const { nodes, world } = placeServers(all, lines, VIEWPORT);
  const routes = routeTunnels(lines, nodes, world);
  const labels = placeLabels(routes, nodes, new Map(), world);
  const spent = process.cpuUsage(started).user / 1_000;
  expect(routes).toHaveLength(lines.length);
  expectNothingCovered(nodes, labels);
  expect(labels.size).toBeGreaterThan(lines.length * 0.6);
  expect(spent).toBeLessThan(1_500);
});

test("the window starts readable and zooms around the pointer", () => {
  expect(startView(VIEWPORT, VIEWPORT)).toEqual({ x: 0, y: 0, zoom: 1 });
  const large = { height: 1_300, width: 2_400 };
  expect(fittingZoom(large, VIEWPORT)).toBeLessThan(0.8);
  const start = startView(large, VIEWPORT);
  expect(start.zoom).toBe(1);
  const point = { x: 300, y: 200 };
  const under = (view: typeof start) => ({
    x: (point.x - view.x) / view.zoom,
    y: (point.y - view.y) / view.zoom,
  });
  const closer = zoomAt(start, 2, point, large, VIEWPORT);
  expect(closer.zoom).toBe(2);
  expect(under(closer).x).toBeCloseTo(under(start).x);
  expect(under(closer).y).toBeCloseTo(under(start).y);
  expect(zoomAt(start, 100, point, large, VIEWPORT).zoom).toBeLessThan(3);
  // It never zooms out further than the whole map.
  expect(zoomAt(start, 0.01, point, large, VIEWPORT).zoom).toBeCloseTo(
    fittingZoom(large, VIEWPORT),
  );
});

test("the map cannot be dragged out of sight, and a chosen tunnel comes into it", () => {
  const large = { height: 1_300, width: 2_400 };
  const lost = keptInSight({ x: 99_999, y: -99_999, zoom: 1 }, large, VIEWPORT);
  expect(lost.x).toBeLessThan(VIEWPORT.width);
  expect(lost.y + large.height).toBeGreaterThan(0);
  const view = { x: 0, y: 0, zoom: 1 };
  expect(
    revealing(view, [{ x: 400, y: 300 }], large, VIEWPORT),
  ).toBe(view);
  const moved = revealing(
    view,
    [
      { x: 1_900, y: 1_000 },
      { x: 2_200, y: 1_200 },
    ],
    large,
    VIEWPORT,
  );
  for (const [x, y] of [
    [1_900, 1_000],
    [2_200, 1_200],
  ]) {
    expect(x * moved.zoom + moved.x).toBeGreaterThan(0);
    expect(x * moved.zoom + moved.x).toBeLessThan(VIEWPORT.width);
    expect(y * moved.zoom + moved.y).toBeGreaterThan(0);
    expect(y * moved.zoom + moved.y).toBeLessThan(VIEWPORT.height);
  }
});
