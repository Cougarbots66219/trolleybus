// The trolleybus lines: fixed routes across the city with their stops in order, like a real timetable.
// Pure TypeScript: no React, no three.js.
import { type Bulb, bulbDepth, stopBulb } from "./bulbs";
import { type Edge, type Kind, type Network, type Pt, type Sample, pointAt } from "./network";
import { GRID_AVENUES, GRID_STREETS, LINE_SHAPES, type LineShape } from "./routes";
import { crossStreets } from "./streets";
import { AVENUES, STREETS, SHELTERS } from "./world";

export interface Stop {
  /** position in its line's stop list */
  id: number;
  /** the same kerb-side stop has the same key on every line that calls there */
  key: string;
  name: string;
  x: number; // on the lane centre line
  z: number;
  dirX: number;
  dirZ: number;
  /** metres from the lane centre to the kerb the bus pulls up to: the face of the stop's bulge-out */
  curb: number;
  /** Only terminals and shared transfer stops have a kerb extension. */
  bulgeOut: boolean;
  /** Off-street boarding bay, absent at ordinary street stops. */
  transitBay?: string;
  transitCenter?: string;
  edge: number;
  s: number;
  shelter: boolean;
  waiting: number;
  /** 0 = outbound trip, 1 = the trip back */
  trip: 0 | 1;
  terminal: boolean;
}

export interface LineDef extends LineShape {
  /** [home terminal, far terminal]: the names of the stops where the two trips end */
  termini: [string, string];
}

export interface Line {
  def: LineDef;
  /** every edge of one round trip, in driving order */
  path: number[];
  /** where each edge sits in `path` */
  index: Map<number, number>;
  /** Route occurrence of each ordered stop, including bays visited in both directions. */
  stopIndex: Map<number, number>;
  stops: Stop[];
  /** the last stop of the outbound trip and of the trip back */
  tripEnd: [number, number];
}

/** Locate repeated bay edges in stop order, rather than treating their last visit as every visit. */
export function orderedStopOccurrences(line: Line): number[] {
  let cursor = 0;
  return line.stops.map((stop) => {
    const at = line.path.findIndex((id, i) => i >= cursor && id === stop.edge);
    if (at >= 0) cursor = at;
    return at;
  });
}

const tmp: Sample = { x: 0, z: 0, tx: 0, tz: 1 };

function headingBetween(a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  return Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 1 : 3) : dz > 0 ? 0 : 2;
}

/** One round trip of a line as a list of edges, with the number of the last corner passed before each. */
function walk(net: Network, def: LineShape): { path: number[]; legs: number[] } {
  const corners: Pt[] = def.corners.map(([a, s]) => ({
    x: GRID_AVENUES[a]?.c ?? 0,
    z: GRID_STREETS[s]?.c ?? 0,
  }));
  const n = corners.length;
  const corner = (k: number): Pt => corners[((k % n) + n) % n] ?? { x: 0, z: 0 };
  const junctionAt = (p: Pt) =>
    net.junctions.findIndex((j) => Math.abs(j.x - p.x) < 0.5 && Math.abs(j.z - p.z) < 0.5);
  const junctionBefore = (e: Edge) => net.edges[net.nodes[e.from]?.inn[0] ?? -1]?.junction ?? -1;
  const j0 = junctionAt(corner(0));
  const h0 = headingBetween(corner(0), corner(1));
  const start = net.edges.find(
    (e) => e.kind === "lane" && e.heading === h0 && junctionBefore(e) === j0,
  );
  if (!start) throw new Error(`line ${def.id}: no wire leaves its first corner`);
  const path: number[] = [];
  const legs: number[] = [];
  let k = 0;
  let cur: Edge = start;
  for (let guard = 0; guard < 4000; guard++) {
    path.push(cur.id);
    legs.push(k);
    const outs = (net.nodes[cur.to]?.out ?? []).map((o) => net.edges[o]);
    const j = net.junctions[outs[0]?.junction ?? -1];
    let target = cur.heading;
    const next = corner(k + 1);
    if (j && Math.abs(j.x - next.x) < 0.5 && Math.abs(j.z - next.z) < 0.5) {
      k = (k + 1) % n;
      target = headingBetween(corner(k), corner(k + 1));
    }
    const turn = (target - cur.heading + 4) % 4;
    const kind: Kind = turn === 0 ? "straight" : turn === 1 ? "left" : "right";
    const through = outs.find((o) => o?.kind === kind);
    const lane = net.edges[net.nodes[through?.to ?? -1]?.out[0] ?? -1];
    if (!through || !lane) throw new Error(`line ${def.id}: no ${kind} wire at corner ${k}`);
    path.push(through.id);
    legs.push(k);
    if (lane.id === start.id) return { path, legs };
    cur = lane;
  }
  throw new Error(`line ${def.id}: the route never closes`);
}

/** Stops stand about this far apart along a line. */
const STOP_SPACING = 200;
/** Shorter blocks than this have no room for a stop. */
const MIN_STOP_LANE = 70;

/** Where along a lane its stop stands: at a bus shelter when one is near, otherwise at a sign post. */
function laneStop(e: Edge): { s: number; shelter: boolean } {
  const a = e.pts[0];
  const s = 0.55 * e.len;
  if (!a) return { s, shelter: false };
  pointAt(e, 0, tmp);
  let best: number | undefined;
  for (const sh of SHELTERS) {
    const along = (sh.x - a.x) * tmp.tx + (sh.z - a.z) * tmp.tz;
    const right = (sh.x - a.x) * -tmp.tz + (sh.z - a.z) * tmp.tx;
    if (
      along < 16 ||
      along > e.len - 14 ||
      right < e.curb ||
      right > e.curb + 4 ||
      Math.abs(along - s) > 45
    )
      continue;
    if (best === undefined || Math.abs(along - s) < Math.abs(best - s)) best = along;
  }
  // The wire graph omits narrow side streets: a midpoint can otherwise put a platform across one.
  const preferred = best ?? s;
  const ranges: [number, number][] = [[19, e.len - 8]];
  for (const road of e.heading % 2 === 0 ? STREETS : AVENUES) {
    const along = e.heading % 2 === 0 ? (road.c - a.z) * tmp.tz : (road.c - a.x) * tmp.tx;
    const lo = along - road.w / 2 - 8,
      hi = along + road.w / 2 + 19;
    for (let i = ranges.length - 1; i >= 0; i--) {
      const r = ranges[i];
      if (!r || hi <= r[0] || lo >= r[1]) continue;
      ranges.splice(i, 1);
      if (lo > r[0]) ranges.push([r[0], lo]);
      if (hi < r[1]) ranges.push([hi, r[1]]);
    }
  }
  const candidates = ranges
    .filter(([lo, hi]) => hi >= lo)
    .map(([lo, hi]) => Math.max(lo, Math.min(hi, preferred)));
  const safe = candidates.sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred))[0];
  if (safe === undefined) throw new Error(`No safe boarding location on lane ${e.id}`);
  return { s: safe, shelter: best !== undefined && Math.abs(safe - best) < 0.01 };
}

interface Spot {
  edge: Edge;
  /** metres from the start of the route */
  at: number;
  trip: 0 | 1;
}

/** The blocks where a line calls: the first and last of each trip, and one about every STOP_SPACING between. */
function stopSpots(net: Network, path: number[], legs: number[], shape: LineShape): Spot[] {
  const spots: Spot[] = [];
  let dist = 0;
  path.forEach((id, i) => {
    const e = net.edges[id];
    if (!e) return;
    const leg = legs[i] ?? 0;
    if (e.kind === "lane" && e.len >= MIN_STOP_LANE && !shape.quiet.includes(leg))
      spots.push({ edge: e, at: dist + 0.55 * e.len, trip: leg >= shape.half ? 1 : 0 });
    dist += e.len;
  });
  const chosen: Spot[] = [];
  for (const trip of [0, 1] as const) {
    const list = spots.filter((sp) => sp.trip === trip);
    const picked: Spot[] = [];
    let last = -Infinity;
    list.forEach((sp, n) => {
      if (n === list.length - 1) {
        // the terminal is always the last block of the trip
        while (
          picked.length > 1 &&
          sp.at - (picked[picked.length - 1]?.at ?? 0) < STOP_SPACING * 0.6
        )
          picked.pop();
        picked.push(sp);
      } else if (sp.at - last >= STOP_SPACING) {
        picked.push(sp);
        last = sp.at;
      }
    });
    chosen.push(...picked);
  }
  return chosen;
}

export function buildLines(net: Network): { lines: Line[]; allStops: Stop[]; stopBulbs: Bulb[] } {
  const lines: Line[] = [];
  for (const shape of LINE_SHAPES) {
    const { path, legs } = walk(net, shape);
    const stops: Stop[] = [];
    for (const spot of stopSpots(net, path, legs, shape)) {
      const e = spot.edge;
      const st = laneStop(e);
      pointAt(e, st.s, tmp);
      stops.push({
        id: stops.length,
        key: `${e.id}:${Math.round(st.s)}`,
        // a stop is called after the road it is on and the nearest road crossing it
        name: crossStreets(tmp.x, tmp.z, e.heading % 2 === 0),
        x: tmp.x,
        z: tmp.z,
        dirX: tmp.tx,
        dirZ: tmp.tz,
        curb: e.curb,
        bulgeOut: false,
        edge: e.id,
        s: st.s,
        shelter: st.shelter,
        waiting: 0,
        trip: spot.trip,
        terminal: false,
      });
    }
    const far = stops.reduce((last, s, i) => (s.trip === 0 ? i : last), -1);
    const home = stops.length - 1;
    for (const i of [far, home]) {
      const st = stops[i];
      if (st) st.terminal = true;
    }
    const def: LineDef = { ...shape, termini: [stops[home]?.name ?? "", stops[far]?.name ?? ""] };
    lines.push({
      def,
      path,
      index: new Map(path.map((id, i) => [id, i])),
      stopIndex: new Map(),
      stops,
      tripEnd: [far, home],
    });
  }
  // a kerb-side stop shared by two lines is listed once
  const allStops: Stop[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    for (const st of line.stops) {
      if (seen.has(st.key)) continue;
      seen.add(st.key);
      allStops.push(st);
    }
  }
  // Terminals and transfer stops merit extensions; ordinary stops keep the model's kerb.
  const extended = new Set<string>();
  const calls = new Map<string, number>();
  for (const line of lines)
    for (const st of line.stops) {
      calls.set(st.key, (calls.get(st.key) ?? 0) + 1);
      if (st.terminal) extended.add(st.key);
    }
  for (const [key, count] of calls) if (count > 1) extended.add(key);
  for (const line of lines)
    for (const st of line.stops) {
      const e = net.edges[st.edge];
      st.bulgeOut = extended.has(st.key) && !!e && bulbDepth(e.curb) >= 0.5;
      st.curb = e ? e.curb - (st.bulgeOut ? bulbDepth(e.curb) : 0) : st.curb;
    }
  // Every copy of a shared stop uses the same physical kerb.
  const stopBulbs = allStops.flatMap((st) => {
    if (!st.bulgeOut) return [];
    const e = net.edges[st.edge];
    const bulb = e ? stopBulb(e, st.s) : null;
    return bulb ? [bulb] : [];
  });
  return { lines, allStops, stopBulbs };
}
