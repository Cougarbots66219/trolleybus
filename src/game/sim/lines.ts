// The trolleybus lines: fixed routes across the city with their stops in order, like a real timetable.
// Pure TypeScript: no React, no three.js.
import { type Edge, type Kind, type Network, type Pt, type Sample, pointAt } from "./network";
import { SHELTERS, WIRED_AVENUES, WIRED_STREETS } from "./world";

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
  curb: number;
  edge: number;
  s: number;
  shelter: boolean;
  waiting: number;
  /** 0 = outbound trip, 1 = the trip back */
  trip: 0 | 1;
  terminal: boolean;
}

export interface LineDef {
  id: string;
  name: string;
  /** [home terminal, far terminal] */
  termini: [string, string];
  /** junctions where the line turns, as [wired avenue, wired street] numbers; the route closes back on the first */
  corners: [number, number][];
  /** the corner after which the trip back begins */
  half: number;
}

/** Spread the original line shapes over the whole wired grid as the city grows. */
const avenueIndex = (i: number) => Math.round(i * (WIRED_AVENUES.length - 1) / 6);
const streetIndex = (i: number) => Math.round(i * (WIRED_STREETS.length - 1) / 2);
export const LINE_DEFS: LineDef[] = ([
  {
    id: "1",
    name: "Crosstown",
    termini: ["West Portal", "East River"],
    corners: [
      [0, 1],
      [2, 1],
      [2, 0],
      [4, 0],
      [4, 1],
      [6, 1],
      [6, 2],
      [0, 2],
    ],
    half: 6,
  },
  {
    id: "2",
    name: "Midtown",
    termini: ["Civic Center", "Harbor Front"],
    corners: [
      [3, 0],
      [3, 1],
      [4, 1],
      [4, 2],
      [5, 2],
      [5, 0],
    ],
    half: 4,
  },
  {
    id: "3",
    name: "West Side",
    termini: ["Sunset Heights", "Park Gate"],
    corners: [
      [0, 0],
      [2, 0],
      [2, 2],
      [1, 2],
      [1, 1],
      [0, 1],
    ],
    half: 3,
  },
] satisfies LineDef[]).map((def) => ({ ...def, corners: def.corners.map(([a, s]): [number, number] => [avenueIndex(a), streetIndex(s)]) }));

export interface Line {
  def: LineDef;
  /** every edge of one round trip, in driving order */
  path: number[];
  /** where each edge sits in `path` */
  index: Map<number, number>;
  stops: Stop[];
  /** the last stop of the outbound trip and of the trip back */
  tripEnd: [number, number];
}

const NAMES = [
  "Harbor St",
  "Fulton Plaza",
  "Canal & 2nd",
  "Union Market",
  "City Hall",
  "Grand Concourse",
  "Bowery Yard",
  "Liberty Sq",
  "Pier 17",
  "Midtown Exchange",
  "Highline West",
  "Chelsea Works",
  "Broad St",
  "Tompkins Pk",
  "Delancey",
  "Astor Pl",
  "Lenox Av",
  "Orchard St",
  "Riverside Dr",
  "Bridge Approach",
  "Mercer St",
  "Garment Row",
  "Cathedral Pkwy",
  "Museum Mile",
  "Flatiron",
  "Stuyvesant",
  "Hudson Yards",
  "Battery Pl",
  "Madison Sq",
  "Carnegie Hill",
  "Greenpoint",
  "Vinegar Hill",
  "Navy Yard",
  "Cooper Sq",
  "Printing House",
  "Seaport",
  "Gramercy",
  "Columbus Circle",
  "Bryant Pk",
  "Varick St",
  "Opera House",
  "Ferry Slip",
  "Coliseum",
  "Old Customs",
  "Market Hall",
  "Clocktower",
];

const tmp: Sample = { x: 0, z: 0, tx: 0, tz: 1 };

function headingBetween(a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  return Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 1 : 3) : dz > 0 ? 0 : 2;
}

/** One round trip of a line as a list of edges, with the number of the last corner passed before each. */
function walk(net: Network, def: LineDef): { path: number[]; legs: number[] } {
  const corners: Pt[] = def.corners.map(([a, s]) => ({ x: WIRED_AVENUES[a] ?? 0, z: WIRED_STREETS[s] ?? 0 }));
  const n = corners.length;
  const corner = (k: number): Pt => corners[((k % n) + n) % n] ?? { x: 0, z: 0 };
  const junctionAt = (p: Pt) => net.junctions.findIndex((j) => Math.abs(j.x - p.x) < 0.5 && Math.abs(j.z - p.z) < 0.5);
  const junctionBefore = (e: Edge) => net.edges[net.nodes[e.from]?.inn[0] ?? -1]?.junction ?? -1;
  const j0 = junctionAt(corner(0));
  const h0 = headingBetween(corner(0), corner(1));
  const start = net.edges.find((e) => e.kind === "lane" && e.heading === h0 && junctionBefore(e) === j0);
  if (!start) throw new Error(`line ${def.id}: no wire leaves its first corner`);
  const path: number[] = [];
  const legs: number[] = [];
  let k = 0;
  let cur: Edge = start;
  for (let guard = 0; guard < 400; guard++) {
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

/** Where along a lane its stops stand: at a bus shelter when one is near, otherwise at a sign post. */
function laneStops(e: Edge): { s: number; shelter: boolean }[] {
  const a = e.pts[0];
  if (!a) return [];
  pointAt(e, 0, tmp);
  const shelters: number[] = [];
  for (const sh of SHELTERS) {
    const along = (sh.x - a.x) * tmp.tx + (sh.z - a.z) * tmp.tz;
    const right = (sh.x - a.x) * -tmp.tz + (sh.z - a.z) * tmp.tx;
    if (along >= 14 && along <= e.len - 14 && right >= e.curb && right <= e.curb + 4) shelters.push(along);
  }
  const wanted = e.len >= 260 ? [0.3, 0.75] : [0.55];
  const out: { s: number; shelter: boolean }[] = [];
  for (const f of wanted) {
    const s = f * e.len;
    const near = shelters.filter((x) => Math.abs(x - s) < 45 && !out.some((o) => Math.abs(o.s - x) < 60)).sort((p, q) => Math.abs(p - s) - Math.abs(q - s))[0];
    out.push(near === undefined ? { s, shelter: false } : { s: near, shelter: true });
  }
  return out;
}

export function buildLines(net: Network): { lines: Line[]; allStops: Stop[] } {
  const lines: Line[] = [];
  const names = new Map<string, string>();
  for (const def of LINE_DEFS) {
    const { path, legs } = walk(net, def);
    const stops: Stop[] = [];
    path.forEach((id, i) => {
      const e = net.edges[id];
      if (!e || e.kind !== "lane") return;
      for (const st of laneStops(e)) {
        pointAt(e, st.s, tmp);
        stops.push({
          id: stops.length,
          key: `${id}:${Math.round(st.s)}`,
          name: "",
          x: tmp.x,
          z: tmp.z,
          dirX: tmp.tx,
          dirZ: tmp.tz,
          curb: e.curb,
          edge: id,
          s: st.s,
          shelter: st.shelter,
          waiting: 0,
          trip: (legs[i] ?? 0) >= def.half ? 1 : 0,
          terminal: false,
        });
      }
    });
    const far = stops.reduce((last, s, i) => (s.trip === 0 ? i : last), -1);
    const home = stops.length - 1;
    for (const [i, name] of [
      [far, def.termini[1]],
      [home, def.termini[0]],
    ] as const) {
      const st = stops[i];
      if (!st) continue;
      st.terminal = true;
      if (!names.has(st.key)) names.set(st.key, name);
    }
    lines.push({ def, path, index: new Map(path.map((id, i) => [id, i])), stops, tripEnd: [far, home] });
  }
  // every other stop takes the next name on the list; a stop shared by two lines has one name
  const allStops: Stop[] = [];
  const seen = new Set<string>();
  let used = 0;
  for (const line of lines) {
    for (const st of line.stops) {
      let name = names.get(st.key);
      if (!name) {
        name = NAMES[used] ?? `${NAMES[used % NAMES.length] ?? "Stop"} ${Math.floor(used / NAMES.length) + 1}`;
        used++;
        names.set(st.key, name);
      }
      st.name = name;
      if (!seen.has(st.key)) {
        seen.add(st.key);
        allStops.push(st);
      }
    }
  }
  return { lines, allStops };
}
