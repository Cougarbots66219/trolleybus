// Off-street terminal graph and bay assignments. All rendering reads these same edges.
import type { Line, Stop } from "./lines";
import {
  type Edge,
  type Kind,
  type Network,
  type NetNode,
  type Pt,
  findPath,
  pointAt,
} from "./network";
import { WIRE_HEIGHT } from "./bus";
import { TERMINAL_SITE, SECOND_TERMINAL_SITE } from "./world";

/** Underside of the hall roof; the wires hang from it on short drop rods. */
export const TERMINAL_CEILING = WIRE_HEIGHT + 0.9;
/**
 * The hall's road, in the first site's coordinates: one loop with no S-bend. In from the street round
 * a wide curve, down the east aisle past Bay A, a wide U-turn at the back, up the west aisle past
 * Bay B, and a wide curve back onto the street well before the next crossing.
 */
export const TERMINAL_LAYOUT = {
  streetZ: 812.2,
  east: -1212,
  west: -1238,
  /** where the bays begin (east aisle) and end (west aisle) */
  bayStart: 797.2,
  /** where the aisles meet the U-turn; its radius is half the gap between the aisles */
  turnZ: 771,
  /** metres along its bay where the bus stops */
  stopS: 14,
  /** the curves between the street and the aisles */
  radius: 10,
} as const;

export interface TerminalBay {
  label: string;
  line: string;
  stop: Stop;
  path: number[];
}
export interface Terminal {
  name: string;
  streetName: string;
  site: typeof TERMINAL_SITE;
  bays: TerminalBay[];
  edges: number[];
}

/** Redevelop the block with two wired boarding loops and a separate entry and exit. */
export function connectTerminal(
  net: Network,
  lines: Line[],
  allStops: Stop[],
  second = false,
): Terminal {
  const site = second ? SECOND_TERMINAL_SITE : TERMINAL_SITE;
  const dx = site.minX - TERMINAL_SITE.minX,
    dz = site.minZ - TERMINAL_SITE.minZ;
  const routes = second ? ["1", "22"] : ["14", "30"];
  const name = second ? "Market Transit Center" : "Chambers Transit Center";
  const streetStop = allStops.find((s) => {
    const e = net.edges[s.edge];
    const a = e?.pts[0],
      b = e?.pts[e.pts.length - 1];
    return (
      s.dirX === -1 &&
      (!second || lines.find((l) => l.def.id === "22")?.stops.includes(s)) &&
      a &&
      b &&
      a.x > site.maxX &&
      b.x < site.minX + 10 &&
      s.z > site.maxZ &&
      s.z < site.maxZ + 10
    );
  });
  if (!streetStop) throw new Error("Terminal access street has no stop");
  const streetKey = streetStop.key;
  const original = net.edges[streetStop.edge];
  const end = net.nodes[original?.to ?? -1];
  if (!original || !end) throw new Error("Terminal access wire is missing");
  const initial = net.edges.length;
  const node = (x: number, z: number): NetNode => {
    const n: NetNode = { id: net.nodes.length, x: x + dx, z: z + dz, out: [], inn: [] };
    net.nodes.push(n);
    return n;
  };
  const add = (
    a: NetNode,
    b: NetNode,
    kind: Kind,
    heading: number,
    pts: Pt[] = [a, b],
    curb = 0,
  ): Edge => {
    const cum = [0];
    let len = 0;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1],
        q = pts[i];
      if (p && q) len += Math.hypot(q.x - p.x, q.z - p.z);
      cum.push(len);
    }
    const e: Edge = {
      id: net.edges.length,
      from: a.id,
      to: b.id,
      kind,
      heading,
      pts,
      cum,
      len,
      curb,
      junction: -1,
      joints: [],
    };
    net.edges.push(e);
    a.out.push(e.id);
    b.inn.push(e.id);
    return e;
  };
  const arc = (
    a: NetNode,
    b: NetNode,
    cx: number,
    cz: number,
    kind: "left" | "right",
    heading: number,
  ) => {
    cx += dx;
    cz += dz;
    const start = Math.atan2(a.z - cz, a.x - cx);
    const sweep = kind === "left" ? -Math.PI / 2 : Math.PI / 2;
    const delta = sweep;
    const radius = Math.hypot(a.x - cx, a.z - cz);
    const pts = Array.from({ length: 5 }, (_, i) => ({
      x: cx + Math.cos(start + (delta * i) / 4) * radius,
      z: cz + Math.sin(start + (delta * i) / 4) * radius,
    }));
    pts[0] = { x: a.x, z: a.z };
    pts[4] = { x: b.x, z: b.z };
    const e = add(a, b, kind, heading, pts);
    for (const s of [0.25, 0.5, 0.75])
      e.joints.push(pointAt(e, e.len * s, { x: 0, z: 0, tx: 0, tz: 0 }));
    return e.id;
  };
  const L = TERMINAL_LAYOUT,
    R = L.radius;
  const entry = node(L.east + R, L.streetZ),
    exit = node(L.west - R, L.streetZ);
  const start = original.pts[0];
  if (!start) throw new Error("Empty access lane");
  end.inn = end.inn.filter((id) => id !== original.id);
  original.to = entry.id;
  original.pts = [
    { x: start.x, z: start.z },
    { x: entry.x, z: entry.z },
  ];
  original.len = Math.hypot(entry.x - start.x, entry.z - start.z);
  original.cum = [0, original.len];
  entry.inn.push(original.id);
  add(entry, exit, "straight", 3); // through street remains available when not serving the terminal
  const remainder = add(exit, end, "lane", 3, [exit, end], original.curb);
  const mid = (L.east + L.west) / 2,
    uTurn = (L.east - L.west) / 2;
  const north = node(L.east, L.streetZ - R),
    south = node(L.west, L.streetZ - R);
  const bayAIn = node(L.east, L.bayStart),
    bayAOut = node(L.east, L.turnZ);
  const apex = node(mid, L.turnZ - uTurn);
  const bayBIn = node(L.west, L.turnZ),
    bayBOut = node(L.west, L.bayStart);
  const enter = arc(entry, north, L.east + R, L.streetZ - R, "right", 3);
  const approach = add(north, bayAIn, "lane", 2).id;
  const bayA = add(bayAIn, bayAOut, "lane", 2, [bayAIn, bayAOut], 1.9);
  const turn = [arc(bayAOut, apex, mid, L.turnZ, "left", 2), arc(apex, bayBIn, mid, L.turnZ, "left", 3)];
  const bayB = add(bayBIn, bayBOut, "lane", 0, [bayBIn, bayBOut], 1.9);
  const leaveLane = add(bayBOut, south, "lane", 0).id;
  const leave = arc(south, exit, L.west - R, L.streetZ - R, "right", 0);
  const path = [enter, approach, bayA.id, ...turn, bayB.id, leaveLane, leave];
  const bays: TerminalBay[] = [];
  for (const [i, route] of routes.entries()) {
    const line = lines.find((l) => l.def.id === route);
    const stop =
      line?.stops.find((s) => s.key === streetKey) ??
      (second && route === "1"
        ? line?.stops
            .filter((s) => s.trip === 1)
            .sort(
              (a, b) =>
                Math.hypot(a.x - (site.minX + 32), a.z - site.maxZ) -
                Math.hypot(b.x - (site.minX + 32), b.z - site.maxZ),
            )[0]
        : undefined);
    if (!line || !stop) throw new Error(`Route ${route} does not serve terminal access`);
    const bayEdge = i === 0 ? bayA : bayB;
    const oldEdge = stop.edge;
    Object.assign(stop, {
      edge: bayEdge.id,
      s: L.stopS,
      x: (i === 0 ? L.east : L.west) + dx,
      z: (i === 0 ? L.bayStart - L.stopS : L.turnZ + L.stopS) + dz,
      dirX: 0,
      dirZ: i === 0 ? -1 : 1,
      name: streetStop.name,
      transitCenter: name,
      curb: 1.9,
      bulgeOut: false,
      shelter: true,
      transitBay: i === 0 ? "A" : "B",
      key: `terminal:${route}`,
    });
    // Keep cross-street stop names; the bay is shown separately in signs and the menu.
    if (oldEdge === original.id) {
      line.path = line.path.flatMap((id) =>
        id === original.id ? [original.id, ...path, remainder.id] : [id],
      );
    } else {
      const k = line.path.indexOf(oldEdge),
        next = line.path[(k + 1) % line.path.length];
      const inbound = findPath(net, oldEdge, 0, original.id, 0);
      const outbound = next === undefined ? null : findPath(net, remainder.id, 0, next, 0);
      if (!inbound || !outbound) throw new Error("No wired connection to second transit center");
      line.path.splice(k, 1, ...inbound.edges, ...path, ...outbound.edges.slice(0, -1));
    }
    line.index = new Map(line.path.map((id, k) => [id, k]));
    bays.push({ label: stop.transitBay ?? "", line: route, stop, path });
  }
  // Line 22 also calls outbound: replace its closest ordinary outbound stop with the same bay,
  // and reconnect that part of the route via the existing wired street (no new city wires).
  if (second) {
    const line = lines.find((l) => l.def.id === "22");
    const bay = bays.find((b) => b.line === "22");
    const old = line?.stops.filter((s) => s.trip === 0 && !s.terminal).sort(
      (a, b) => Math.hypot(a.x - exit.x, a.z - exit.z) - Math.hypot(b.x - exit.x, b.z - exit.z),
    )[0];
    if (!line || !bay || !old) throw new Error("Missing line 22 outbound access");
    const k = line.path.indexOf(old.edge);
    const next = line.path[k + 1];
    const inbound = findPath(net, old.edge, 0, original.id, 0);
    const outbound = next === undefined ? null : findPath(net, remainder.id, 0, next, 0);
    if (!inbound || !outbound) throw new Error("No outbound wire connection to Market");
    line.path.splice(k, 1, ...inbound.edges, ...path, ...outbound.edges.slice(0, -1));
    const stop: Stop = { ...bay.stop, id: old.id, trip: 0, terminal: false };
    line.stops[line.stops.indexOf(old)] = stop;
    const oldAt = allStops.indexOf(old);
    if (oldAt >= 0) allStops.splice(oldAt, 1);
    line.index = new Map(line.path.map((id, i) => [id, i]));
  }
  const at = allStops.indexOf(streetStop);
  for (const bay of bays) {
    const i = allStops.indexOf(bay.stop);
    if (i >= 0 && i !== at) allStops.splice(i, 1);
  }
  allStops.splice(allStops.indexOf(streetStop), 1, ...bays.map((b) => b.stop));
  return {
    name,
    streetName: streetStop.name,
    site,
    bays,
    edges: Array.from({ length: net.edges.length - initial }, (_, i) => initial + i).filter(
      (id) => net.edges[id]?.kind !== "straight",
    ),
  };
}
