// Directed lane graph used for the overhead wires, for traffic and for route guidance.
// Pure TypeScript: no React, no three.js.
import type { RoadSpec } from "./world";
import { roadConnectionOpen } from "./road-closures";

export type Kind = "lane" | "straight" | "left" | "right";

export interface Pt {
  x: number;
  z: number;
}

export interface Edge {
  id: number;
  from: number;
  to: number;
  kind: Kind;
  pts: Pt[];
  cum: number[];
  len: number;
  /** 0 = south (+z), 1 = east (+x), 2 = north, 3 = west: heading at the start of the edge */
  heading: number;
  /** junction index for edges inside a junction, -1 for lanes */
  junction: number;
  /** distance from the lane centre to the kerb on the right */
  curb: number;
  /** on a corner: the middle of each short curve piece that joins two straight pieces of wire */
  joints: Sample[];
}

export interface NetNode {
  id: number;
  x: number;
  z: number;
  out: number[];
  inn: number[];
}

export interface Network {
  nodes: NetNode[];
  edges: Edge[];
  junctions: Pt[];
}

export interface Sample {
  x: number;
  z: number;
  tx: number;
  tz: number;
}

/** Unit vectors for heading index h: forward (dx, dz). The right-hand side is (-dz, dx). */
export const DIRS: readonly Pt[] = [
  { x: 0, z: 1 },
  { x: 1, z: 0 },
  { x: 0, z: -1 },
  { x: -1, z: 0 },
];

function dirOf(h: number): Pt {
  return DIRS[((h % 4) + 4) % 4] ?? { x: 0, z: 1 };
}

function finish(e: Omit<Edge, "cum" | "len">): Edge {
  const cum = [0];
  let len = 0;
  for (let i = 1; i < e.pts.length; i++) {
    const a = e.pts[i - 1];
    const b = e.pts[i];
    if (!a || !b) continue;
    len += Math.hypot(b.x - a.x, b.z - a.z);
    cum.push(len);
  }
  return { ...e, cum, len };
}

/** Corner wires are quarter circles of at most these radii: easy to follow, not long sweeps. */
export const RIGHT_TURN_RADIUS = 10;
export const LEFT_TURN_RADIUS = 17;

/** Radius of the short curve pieces that join the straight pieces of a corner wire. */
export const CURVE_PIECE_RADIUS = 3.5;

/** Wires keep at least this far out from the kerb corner they turn around. */
export const KERB_MARGIN = 1;

/**
 * Largest radius of a right-turn arc, tangent to both lane lines, that stays KERB_MARGIN clear of the
 * kerb corner; curbIn and curbOut are the distances from each lane line to its kerb.
 */
export function kerbClearRadius(curbIn: number, curbOut: number, margin = KERB_MARGIN): number {
  const h = curbIn + curbOut - margin;
  const d = h * h - (curbIn * curbIn + curbOut * curbOut - margin * margin);
  return d <= 0 ? Math.max(1, h) : h + Math.sqrt(d);
}

/**
 * Builds lanes on the right-hand side of every listed road and, at every crossing,
 * a straight, a left and a right connection for each approach.
 */
export function buildNetwork(
  avenues: RoadSpec[],
  streets: RoadSpec[],
  laneOff: (w: number) => number,
  setback: number,
  /** says whether a lane runs from one crossing to the neighbouring one (road numbers); all do when left out */
  linked?: (i: number, j: number, i2: number, j2: number) => boolean,
): Network {
  const nodes: NetNode[] = [];
  const edges: Edge[] = [];
  const junctions: Pt[] = [];
  const addNode = (x: number, z: number) => {
    const n: NetNode = { id: nodes.length, x, z, out: [], inn: [] };
    nodes.push(n);
    return n;
  };
  const addEdge = (
    from: NetNode,
    to: NetNode,
    kind: Kind,
    pts: Pt[],
    heading: number,
    junction: number,
    curb: number,
    joints: Sample[] = [],
  ) => {
    const e = finish({ id: edges.length, from: from.id, to: to.id, kind, pts, heading, junction, curb, joints });
    edges.push(e);
    from.out.push(e.id);
    to.inn.push(e.id);
  };

  const nA = avenues.length;
  const nS = streets.length;
  // entry[i][j][h] / exit[i][j][h]
  const entry: (NetNode | null)[][][] = [];
  const exit: (NetNode | null)[][][] = [];
  const inside = (i: number, j: number) => i >= 0 && i < nA && j >= 0 && j < nS;
  const joined = (i: number, j: number, i2: number, j2: number) =>
    inside(i, j) && inside(i2, j2) &&
    // The reserves occupy one lane only. Keep parallel avenue connections;
    // traffic's lane offset steers clear of the strip, while cross-street through links stay closed.
    (i === i2 || roadConnectionOpen(avenues[i]!.c, streets[j]!.c, avenues[i2]!.c, streets[j2]!.c)) &&
    (!linked || linked(i, j, i2, j2));

  for (let i = 0; i < nA; i++) {
    entry.push([]);
    exit.push([]);
    for (let j = 0; j < nS; j++) {
      const av = avenues[i];
      const st = streets[j];
      const en: (NetNode | null)[] = [null, null, null, null];
      const ex: (NetNode | null)[] = [null, null, null, null];
      entry[i]?.push(en);
      exit[i]?.push(ex);
      if (!av || !st) continue;
      const jid = junctions.length;
      junctions.push({ x: av.c, z: st.c });
      for (let h = 0; h < 4; h++) {
        const d = dirOf(h);
        const onAvenue = h % 2 === 0;
        const road = onAvenue ? av : st;
        const cross = onAvenue ? st : av;
        const off = laneOff(road.w);
        const rx = -d.z * off;
        const rz = d.x * off;
        const reach = cross.w / 2 + setback;
        // neighbour this approach comes from / departs to
        const hasIn = joined(i - d.x, j - d.z, i, j);
        const hasOut = joined(i, j, i + d.x, j + d.z);
        if (hasIn) en[h] = addNode(av.c + rx - d.x * reach, st.c + rz - d.z * reach);
        if (hasOut) ex[h] = addNode(av.c + rx + d.x * reach, st.c + rz + d.z * reach);
      }
      for (let hin = 0; hin < 4; hin++) {
        const a = en[hin];
        if (!a) continue;
        for (let k = 0; k < 4; k++) {
          const hout = (hin + k) % 4;
          if (k === 2) continue;
          const b = ex[hout];
          if (!b) continue;
          const kind: Kind = k === 0 ? "straight" : k === 1 ? "left" : "right";
          let pts: Pt[];
          const joints: Sample[] = [];
          if (k === 0) {
            pts = [
              { x: a.x, z: a.z },
              { x: b.x, z: b.z },
            ];
          } else {
            // corner where the two lane lines meet
            const din = dirOf(hin);
            const dout = dirOf(hout);
            const cx = din.x !== 0 ? b.x : a.x;
            const cz = din.x !== 0 ? a.z : b.z;
            const legA = Math.hypot(cx - a.x, cz - a.z);
            const legB = Math.hypot(b.x - cx, b.z - cz);
            // a moderate quarter turn: the owner found 6.5 m / 11 m too tight and the first long sweeps too wide
            let r = Math.min(legA, legB, k === 3 ? RIGHT_TURN_RADIUS : LEFT_TURN_RADIUS);
            if (k === 3) {
              // a right turn hugs the kerb corner: use the widest arc that still stays over the road
              const roadIn = hin % 2 === 0 ? av : st;
              const roadOut = hin % 2 === 0 ? st : av;
              r = Math.min(r, kerbClearRadius(roadIn.w / 2 - laneOff(roadIn.w), roadOut.w / 2 - laneOff(roadOut.w)));
            }
            // Like the overhead in San Francisco, a corner is not one smooth bend: it is straight
            // pieces of wire joined by short curve pieces. The straight pieces are tangent to the
            // quarter circle of radius r, so the wire never comes closer to the kerb than that circle.
            const M = r >= 13 ? 4 : 3;
            const bend = Math.PI / (2 * M);
            const R = r / Math.cos(bend / 2);
            const ox = cx - din.x * r + dout.x * r;
            const oz = cz - din.z * r + dout.z * r;
            const raw: Pt[] = [{ x: a.x, z: a.z }];
            for (let i = 0; i < M; i++) {
              const th = (i + 0.5) * bend;
              raw.push({
                x: ox + R * (-dout.x * Math.cos(th) + din.x * Math.sin(th)),
                z: oz + R * (-dout.z * Math.cos(th) + din.z * Math.sin(th)),
              });
            }
            raw.push({ x: b.x, z: b.z });
            pts = [{ x: a.x, z: a.z }];
            for (let i = 1; i < raw.length - 1; i++) {
              const p = raw[i - 1];
              const v = raw[i];
              const n = raw[i + 1];
              if (!p || !v || !n) continue;
              const lu = Math.hypot(v.x - p.x, v.z - p.z) || 1;
              const lw = Math.hypot(n.x - v.x, n.z - v.z) || 1;
              const ux = (v.x - p.x) / lu;
              const uz = (v.z - p.z) / lu;
              const wx = (n.x - v.x) / lw;
              const wz = (n.z - v.z) / lw;
              const tl = Math.min(CURVE_PIECE_RADIUS * Math.tan(bend / 2), 0.45 * lu, 0.45 * lw);
              const sx = v.x - ux * tl;
              const sz = v.z - uz * tl;
              const ex = v.x + wx * tl;
              const ez = v.z + wz * tl;
              const STEPS = 4;
              for (let k2 = 0; k2 <= STEPS; k2++) {
                const t = k2 / STEPS;
                const u = 1 - t;
                pts.push({ x: u * u * sx + 2 * u * t * v.x + t * t * ex, z: u * u * sz + 2 * u * t * v.z + t * t * ez });
              }
              const tl2 = Math.hypot(ux + wx, uz + wz) || 1;
              joints.push({ x: 0.25 * sx + 0.5 * v.x + 0.25 * ex, z: 0.25 * sz + 0.5 * v.z + 0.25 * ez, tx: (ux + wx) / tl2, tz: (uz + wz) / tl2 });
            }
            pts.push({ x: b.x, z: b.z });
            pts = pts.filter((q, i) => i === 0 || Math.hypot(q.x - (pts[i - 1]?.x ?? 0), q.z - (pts[i - 1]?.z ?? 0)) > 1e-4);
          }
          addEdge(a, b, kind, pts, hin, jid, 0, joints);
        }
      }
    }
  }
  // lanes between neighbouring junctions
  for (let i = 0; i < nA; i++) {
    for (let j = 0; j < nS; j++) {
      for (let h = 0; h < 4; h++) {
        const d = dirOf(h);
        const a = exit[i]?.[j]?.[h];
        const b = entry[i + d.x]?.[j + d.z]?.[h];
        if (!a || !b) continue;
        const road = h % 2 === 0 ? avenues[i] : streets[j];
        const w = road?.w ?? 16;
        addEdge(a, b, "lane", [{ x: a.x, z: a.z }, { x: b.x, z: b.z }], h, -1, w / 2 - laneOff(w));
      }
    }
  }
  return { nodes, edges, junctions };
}

/** Position and unit tangent at arc length s along an edge (s is clamped to the edge). */
export function pointAt(e: Edge, s: number, out: Sample): Sample {
  const n = e.pts.length;
  let i = 1;
  while (i < n - 1 && (e.cum[i] ?? 0) < s) i++;
  const a = e.pts[i - 1] ?? { x: 0, z: 0 };
  const b = e.pts[i] ?? a;
  const c0 = e.cum[i - 1] ?? 0;
  const seg = (e.cum[i] ?? c0) - c0 || 1;
  const t = Math.min(1, Math.max(0, (s - c0) / seg));
  out.x = a.x + (b.x - a.x) * t;
  out.z = a.z + (b.z - a.z) * t;
  out.tx = (b.x - a.x) / seg;
  out.tz = (b.z - a.z) / seg;
  return out;
}

export interface Nearest {
  edge: number;
  s: number;
  dist: number;
}

/** Closest point on any edge accepted by the filter; brute force, for occasional use. */
export function nearestOnNetwork(
  net: Network,
  x: number,
  z: number,
  accept?: (e: Edge, tx: number, tz: number) => boolean,
): Nearest | null {
  let best: Nearest | null = null;
  for (const e of net.edges) {
    for (let i = 1; i < e.pts.length; i++) {
      const a = e.pts[i - 1];
      const b = e.pts[i];
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const l2 = dx * dx + dz * dz || 1;
      const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / l2));
      const px = a.x + dx * t;
      const pz = a.z + dz * t;
      const dist = Math.hypot(px - x, pz - z);
      if (best && dist >= best.dist) continue;
      const l = Math.sqrt(l2);
      if (accept && !accept(e, dx / l, dz / l)) continue;
      best = { edge: e.id, s: (e.cum[i - 1] ?? 0) + t * l, dist };
    }
  }
  return best;
}

export interface Path {
  edges: number[];
  dist: number;
}

/** Shortest drive along the graph from (fromEdge, fromS) to (toEdge, toS). */
export function findPath(
  net: Network,
  fromEdge: number,
  fromS: number,
  toEdge: number,
  toS: number,
): Path | null {
  const start = net.edges[fromEdge];
  const goal = net.edges[toEdge];
  if (!start || !goal) return null;
  if (fromEdge === toEdge && toS >= fromS) return { edges: [fromEdge], dist: toS - fromS };
  const n = net.edges.length;
  const dist = new Array<number>(n).fill(Infinity);
  const prev = new Array<number>(n).fill(-1);
  const done = new Array<boolean>(n).fill(false);
  // dist[e] = metres driven when reaching the START of edge e
  for (const o of net.nodes[start.to]?.out ?? []) dist[o] = start.len - fromS;
  for (;;) {
    let u = -1;
    let bestD = Infinity;
    for (let i = 0; i < n; i++) {
      const d = dist[i] ?? Infinity;
      if (!done[i] && d < bestD) {
        bestD = d;
        u = i;
      }
    }
    if (u < 0) return null;
    if (u === toEdge) break;
    done[u] = true;
    const ue = net.edges[u];
    if (!ue) continue;
    for (const o of net.nodes[ue.to]?.out ?? []) {
      const nd = bestD + ue.len;
      if (nd < (dist[o] ?? Infinity)) {
        dist[o] = nd;
        prev[o] = u;
      }
    }
  }
  const path: number[] = [];
  for (let e = toEdge; e >= 0; e = prev[e] ?? -1) path.push(e);
  path.push(fromEdge);
  path.reverse();
  return { edges: path, dist: (dist[toEdge] ?? 0) + toS };
}
