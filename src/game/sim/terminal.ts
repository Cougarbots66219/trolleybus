// Off-street terminal graph and bay assignments. All rendering reads these same edges.
import { type Line, type Stop, orderedStopOccurrences } from "./lines";
import {
  type Edge,
  type Kind,
  type Network,
  type NetNode,
  type Pt,
  pointAt,
} from "./network";
import { WIRE_HEIGHT } from "./bus";
import { TERMINAL_SITE, SECOND_TERMINAL_SITE, type Box } from "./world";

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

/** Redevelop only each driveway's street approach, including the median crossed by line 22. */
export function terminalAccessAreas(t: Terminal, net: Network): Box[] {
  return t.edges.flatMap((id) => {
    const e = net.edges[id];
    if (!e || (e.kind !== "left" && e.kind !== "right") || !e.pts.some((p) => p.z > t.site.maxZ)) return [];
    const pts = e.pts.filter((p) => p.z > t.site.maxZ - 4);
    return [{ minX: Math.min(...pts.map((p) => p.x)) - 3.5,
      maxX: Math.max(...pts.map((p) => p.x)) + 3.5,
      minZ: t.site.maxZ - 4, maxZ: Math.max(...pts.map((p) => p.z)) + 3.5 }];
  });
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
  // the lane that runs past the hall doors, and the street stop on it that the bays replace
  const original = net.edges.find((e) => {
    const a = e.pts[0],
      b = e.pts[e.pts.length - 1];
    return (
      e.kind === "lane" &&
      e.heading === 3 &&
      !!a &&
      !!b &&
      a.x > site.maxX &&
      b.x < site.minX + 10 &&
      a.z > site.maxZ &&
      a.z < site.maxZ + 10
    );
  });
  const end = net.nodes[original?.to ?? -1];
  if (!original || !end) throw new Error("Terminal access wire is missing");
  const onLane = (s: Stop) => s.edge === original.id;
  const streetStop = allStops.find(onLane) ?? lines.flatMap((l) => l.stops).find(onLane);
  if (!streetStop) throw new Error("Terminal access street has no stop");
  const streetKey = streetStop.key;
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
  // the through street remains available when not serving the terminal
  const through = add(entry, exit, "straight", 3);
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
  /** The ordinary stop of a line that stands nearest along its route to the lane past the doors. */
  const nearestStop = (line: Line, lane: number): Stop | undefined => {
    const at = line.path.indexOf(lane);
    const where = orderedStopOccurrences(line);
    let best: Stop | undefined;
    let gap = Infinity;
    line.stops.forEach((s, k) => {
      const d = Math.abs((where[k] ?? -1) - at);
      if (!s.terminal && !s.transitBay && (where[k] ?? -1) >= 0 && d < gap) {
        gap = d;
        best = s;
      }
    });
    return best;
  };
  // Every line that drives past the doors keeps its own route: a line with a bay turns in through the
  // hall and comes out again a few metres on, and any other line stays on the street.
  const serving = new Map<string, number>(routes.map((r, i) => [r, i]));
  const moved = new Map<Line, Stop>();
  for (const line of lines) {
    if (!line.path.includes(original.id)) continue;
    // the stop is chosen before the route changes, while its place along the route is still known
    const i = serving.get(line.def.id);
    if (i !== undefined) {
      const stop = line.stops.find((s) => s.key === streetKey) ?? nearestStop(line, original.id);
      if (stop) moved.set(line, stop);
    }
    line.path = line.path.flatMap((id) =>
      id === original.id
        ? [original.id, ...(i === undefined ? [through.id] : path), remainder.id]
        : [id],
    );
    line.index = new Map(line.path.map((id, k) => [id, k]));
  }
  for (const [i, route] of routes.entries()) {
    const line = lines.find((l) => l.def.id === route);
    const stop = line ? moved.get(line) : undefined;
    if (!line || !stop) throw new Error(`Route ${route} does not pass ${name}`);
    const bayEdge = i === 0 ? bayA : bayB;
    // Keep cross-street stop names; the bay is shown separately in signs and the menu.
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
    bays.push({ label: stop.transitBay ?? "", line: route, stop, path });
  }
  // Lines 1 and 22 also call outbound, when they pass on the far side of the street: turn left across
  // the street into the same loop and left again out of it, straight back onto its own lane.
  if (second) {
    const line = lines.find((l) => l.def.id === "22");
    const bay = bays.find((b) => b.line === "22");
    const streetLane = L.streetZ + dz;
    const opposite = net.edges.find((e) => {
      const a = e.pts[0],
        b = e.pts[e.pts.length - 1];
      return (
        e.kind === "lane" &&
        e.heading === 1 &&
        !!a &&
        !!b &&
        a.x < site.minX + 10 &&
        b.x > site.maxX &&
        a.z > streetLane &&
        a.z < streetLane + 30
      );
    });
    const far = net.nodes[opposite?.to ?? -1];
    const from = opposite?.pts[0];
    if (!line || !bay || !opposite || !far || !from || !line.path.includes(opposite.id))
      throw new Error("Line 22 does not pass Market Transit Center outbound");
    const laneZ = from.z - dz;
    const r = laneZ - (L.streetZ - R);
    const turnIn = node(L.east - r, laneZ),
      turnOut = node(L.west + r, laneZ);
    const outbound = lines.filter((l) => routes.includes(l.def.id) && l.path.includes(opposite.id));
    const replaced = new Map(outbound.map((l) => [l, nearestStop(l, opposite.id)]));
    if ([...replaced.values()].some((s) => !s)) throw new Error("Missing outbound transit center stop");
    const full = opposite.len;
    far.inn = far.inn.filter((id) => id !== opposite.id);
    opposite.to = turnIn.id;
    opposite.pts = [
      { x: from.x, z: from.z },
      { x: turnIn.x, z: turnIn.z },
    ];
    opposite.len = Math.hypot(turnIn.x - from.x, turnIn.z - from.z);
    opposite.cum = [0, opposite.len];
    turnIn.inn.push(opposite.id);
    const across = add(turnIn, turnOut, "straight", 1);
    const rest = add(turnOut, far, "lane", 1, [turnOut, far], opposite.curb);
    const cut = full - rest.len;
    const outPath = [
      arc(turnIn, north, L.east - r, L.streetZ - R, "left", 1),
      approach,
      bayA.id,
      ...turn,
      bayB.id,
      leaveLane,
      arc(south, turnOut, L.west + r, L.streetZ - R, "left", 0),
    ];
    for (const l of lines) {
      if (!l.path.includes(opposite.id)) continue;
      l.path = l.path.flatMap((id) =>
        id === opposite.id ? [opposite.id, ...(outbound.includes(l) ? outPath : [across.id]), rest.id] : [id],
      );
      l.index = new Map(l.path.map((id, k) => [id, k]));
    }
    // stops further along the divided lane now stand on its second part
    const sample = { x: 0, z: 0, tx: 0, tz: 0 };
    for (const s of new Set([...allStops, ...lines.flatMap((l) => l.stops)])) {
      if ([...replaced.values()].includes(s) || s.edge !== opposite.id || s.s <= opposite.len - 20) continue;
      s.edge = rest.id;
      s.s = Math.min(rest.len - 8, Math.max(19, s.s - cut));
      pointAt(rest, s.s, sample);
      s.x = sample.x;
      s.z = sample.z;
      s.key = `${rest.id}:${Math.round(s.s)}`;
    }
    for (const [l, old] of replaced) {
      const assigned = bays.find((b) => b.line === l.def.id);
      if (!old || !assigned) throw new Error("Missing outbound bay assignment");
      const stop: Stop = { ...assigned.stop, id: old.id, trip: 0, terminal: false };
      l.stops[l.stops.indexOf(old)] = stop;
      const oldAt = allStops.indexOf(old);
      if (oldAt >= 0) allStops.splice(oldAt, 1);
    }
  }
  // the street stop gives way to the bays, each listed once
  const listed = allStops.findIndex((s) => s.key === streetKey || s === streetStop);
  const bayStops = [...new Set(bays.map((b) => b.stop))];
  for (let i = allStops.length - 1; i >= 0; i--) {
    const s = allStops[i];
    if (s && (s.key === streetKey || bayStops.includes(s))) allStops.splice(i, 1);
  }
  allStops.splice(listed < 0 ? allStops.length : Math.min(listed, allStops.length), 0, ...bayStops);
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
