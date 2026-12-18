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
import { TERMINAL_SITE, SECOND_TERMINAL_SITE } from "./world";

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
  const entry = node(-1203, 812.2),
    exit = node(-1259, 812.2);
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
  const north = node(-1211, 804.2),
    fork = node(-1211, 798.2);
  const south = node(-1251, 804.2),
    join = node(-1251, 798.2);
  const enter = arc(entry, north, -1203, 804.2, "right", 3);
  const approach = add(north, fork, "lane", 2).id;
  const leaveLane = add(join, south, "lane", 0).id;
  const leave = arc(south, exit, -1259, 804.2, "right", 0);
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
    const z = i === 0 ? 768.2 : 790.2;
    const turnIn = i === 0 ? node(-1211, z + 8) : fork;
    const bayIn = node(-1219, z),
      bayOut = node(-1243, z);
    const turnOut = i === 0 ? node(-1251, z + 8) : join;
    const path = [enter, approach];
    if (i === 0) path.push(add(fork, turnIn, "lane", 2).id);
    path.push(arc(turnIn, bayIn, -1219, z + 8, "left", 2));
    const bayEdge = add(bayIn, bayOut, "lane", 3, [bayIn, bayOut], 1.9);
    path.push(bayEdge.id, arc(bayOut, turnOut, -1243, z + 8, "left", 3));
    if (i === 0) path.push(add(turnOut, join, "lane", 0).id);
    path.push(leaveLane, leave);
    const oldEdge = stop.edge;
    Object.assign(stop, {
      edge: bayEdge.id,
      s: 12,
      x: -1231 + dx,
      z: z + dz,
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
