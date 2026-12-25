// Shared track, station and train rules; no rendering dependencies.
// Each line is one closed circuit: out along a road, round a block at the far end,
// back beside the outbound track and round another block at the near end.
import type { BusInput } from "./bus";
import { FARE } from "./fares";
import { AVENUES, LAMPS, SECOND_TERMINAL_SITE, STREETS, TERMINAL_SITE, type Box } from "./world";
import { ROAD_CLOSURES } from "./road-closures";
import { crossStreets } from "./streets";
import { railCorners, railRoad } from "./rail-plan";
import { lightAhead, RED, requestTransitPriority, type TransitPriority } from "./signals";

interface Piece {
  s0: number;
  len: number;
  x: number;
  z: number;
  h: number;
  /** Heading change per metre; 0 on straights. */
  k: number;
}
interface Tunnel {
  /** True when the tunnelled road runs along x. */
  alongX: boolean;
  c: number;
  a: number;
  b: number;
  slopeA: number;
  slopeB: number;
  depth: number;
}
export interface RailStop {
  s: number;
  name: string;
  underground: boolean;
  /** The stop on a turning loop where a trip ends. */
  terminal: boolean;
  /** People on the platform. */
  waiting: number;
  /** Seconds towards the next person arriving. */
  arriving: number;
}
export interface RailLine {
  id: string;
  name: string;
  /** Length of the whole circuit. */
  length: number;
  pieces: Piece[];
  /** Turning-loop midpoints separate the two directions, not the trip terminals. */
  directionEnds: number[];
  tunnels: Tunnel[];
  /** Raised continuous track intervals, wrapping through the circuit origin when needed. */
  elevated: { a: number; b: number; height: number; ramp: number }[];
  stations: RailStop[];
}
export interface Train {
  line: number;
  s: number;
  v: number;
  gear: -1 | 0 | 1;
  next: number;
  doors: boolean;
  dwell: number;
  served: number;
  /** Stops in the player's trip; automatic trams circulate without end. */
  goal: number;
  complete: boolean;
  /** People on board. */
  passengers: number;
  /** Everyone who has boarded this tram since it set off. */
  carried: number;
  /** Fares collected from passengers boarding this tram. */
  earnings: number;
  fines: number;
  missed: number;
  missedStops: { station: number; paid: number }[];
  recovering: number | null;
  violations: string[];
  collisionActive: boolean;
  /** Still to get off, then still to get on, while the doors are open. */
  toAlight: number;
  toBoard: number;
  boardTimer: number;
}
export interface Rail {
  lines: RailLine[];
  trains: Train[];
  player: number | null;
}
/**
 * Measured from the prepared CAF Urbos model: each body's centre along the tram (ahead is positive)
 * and its length joint to joint, in metres. Change these only together with the model.
 */
export const TRAM_SECTION_SPANS: readonly (readonly [number, number])[] = [
  [-13.364, 11.439],
  [-5.092, 5.104],
  [-0.01, 5.061],
  [5.073, 5.104],
  [13.354, 11.459],
];
export const TRAM_SECTIONS = TRAM_SECTION_SPANS.length;
export const TRAIN_LENGTH = 38.17;
/** Wheel treads sit on the rail head; the model's origin is this far above the track height. */
export const TRAM_BODY_LIFT = 0.147;
/** Raised pantograph head of the model (4.55 m) plus the lift and the wire's own radius. */
export const RAIL_CONTACT_HEIGHT = 4.74;
/** Door sills of the low-floor model: 0.31 m above its wheels. */
export const RAIL_BOARDING_HEIGHT = 0.45;
/** Street platforms are as long as the tram. */
export const RAIL_STREET_PLATFORM = 40;
export const RAIL_SURFACE = 0.12;
/** Each track sits this far to the right of its road's centre line. */
export const RAIL_OFFSET = 1.85;
export const RAIL_ACCEL = 1.1;
export const RAIL_BRAKE = 1.8;
export const RAIL_CURVE_RADIUS = 18;
export const RAIL_CURVE_SPEED = 6;
/**
 * Masts stand on the concrete median, which (measured in the city model) starts 4 to 12 m behind
 * each crossing street's kerb line: keep further back than that.
 */
export const RAIL_MAST_CLEARANCE = 14;
/** Platform edge and back, measured to the right of the track centre. */
export const RAIL_PLATFORM_EDGE = 1.45;
export const RAIL_STATION_HALF_LENGTH = 22;
/** Inside height of the tunnel roof above the rail, plus its shell. */
const ROOF = 5.95;
/** Drop that puts the whole roof below the street. */
const ENCLOSED_DROP = ROOF + RAIL_SURFACE + 0.1;

const mod = (v: number, n: number) => ((v % n) + n) % n;
const wrap = (v: number, n: number) => mod(v + n / 2, n) - n / 2;
/** A closed track through the corners, each rounded to the curve radius. */
function circuit(corners: [number, number][]): { pieces: Piece[]; length: number } {
  const n = corners.length,
    R = RAIL_CURVE_RADIUS,
    pieces: Piece[] = [];
  let s0 = 0;
  const leg = (i: number) => {
    const a = corners[mod(i, n)]!,
      b = corners[mod(i + 1, n)]!,
      len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return { a, len, dx: (b[0] - a[0]) / len, dz: (b[1] - a[1]) / len };
  };
  for (let i = 0; i < n; i++) {
    const g = leg(i),
      next = leg(i + 1),
      h = Math.atan2(g.dx, g.dz);
    pieces.push({ s0, len: g.len - 2 * R, x: g.a[0] + g.dx * R, z: g.a[1] + g.dz * R, h, k: 0 });
    s0 += g.len - 2 * R;
    const turn = wrap(Math.atan2(next.dx, next.dz) - h, Math.PI * 2),
      len = Math.abs(turn) * R;
    pieces.push({
      s0,
      len,
      x: g.a[0] + g.dx * (g.len - R),
      z: g.a[1] + g.dz * (g.len - R),
      h,
      k: turn / len,
    });
    s0 += len;
  }
  return { pieces, length: s0 };
}
function pieceAt(l: RailLine, s: number) {
  const at = mod(s, l.length);
  let p = l.pieces[0]!;
  for (const q of l.pieces) {
    if (q.s0 > at) break;
    p = q;
  }
  return { p, t: at - p.s0 };
}
function flat(l: RailLine, s: number) {
  const { p, t } = pieceAt(l, s);
  if (!p.k) return { x: p.x + Math.sin(p.h) * t, z: p.z + Math.cos(p.h) * t, heading: p.h };
  const h = p.h + p.k * t;
  return {
    x: p.x - (Math.cos(h) - Math.cos(p.h)) / p.k,
    z: p.z + (Math.sin(h) - Math.sin(p.h)) / p.k,
    heading: h,
  };
}
function heightAt(l: RailLine, x: number, z: number) {
  let y = RAIL_SURFACE;
  for (const t of l.tunnels) {
    const along = t.alongX ? x : z;
    if (Math.abs((t.alongX ? z : x) - t.c) > 3 || along <= t.a || along >= t.b) continue;
    y = Math.min(
      y,
      RAIL_SURFACE - Math.min(t.depth, (along - t.a) * t.slopeA, (t.b - along) * t.slopeB),
    );
  }
  return y;
}
export function railHeight(l: RailLine, s: number): number {
  const p = flat(l, s);
  let y = heightAt(l, p.x, p.z);
  for (const e of l.elevated) {
    const at = e.a + mod(s - e.a, l.length);
    if (at < e.b)
      y = Math.max(
        y,
        RAIL_SURFACE +
          Math.min(e.height, ((at - e.a) * e.height) / e.ramp, ((e.b - at) * e.height) / e.ramp),
      );
  }
  return y;
}
export function railPoint(l: RailLine, s: number) {
  const p = flat(l, s);
  return { ...p, y: railHeight(l, s) };
}
/** A point beside the track: `right` metres to the right of travel, `up` above the rail. */
export function railOffset(l: RailLine, s: number, right: number, up = 0) {
  const p = railPoint(l, s);
  return {
    x: p.x - Math.cos(p.heading) * right,
    y: p.y + up,
    z: p.z + Math.sin(p.heading) * right,
    heading: p.heading,
  };
}
export function railContactPoint(l: RailLine, s: number) {
  const p = railPoint(l, s);
  return { ...p, y: p.y + RAIL_CONTACT_HEIGHT };
}
/** Heading change per metre at this spot; 0 on straight track. */
export const railCurve = (l: RailLine, s: number) => pieceAt(l, s).p.k;
/** The underground station whose platform reaches this spot, if any. */
export function railStationAt(l: RailLine, s: number) {
  return l.stations.find(
    (st) => st.underground && Math.abs(wrap(st.s - s, l.length)) < RAIL_STATION_HALF_LENGTH,
  );
}
export const railUnderground = (l: RailLine, s: number) => railHeight(l, s) < -0.2;
/** Close the trench only once the full tunnel roof fits below the street. */
export function railTunnelEnclosed(l: RailLine, s: number) {
  return railHeight(l, s) + ROOF < -0.05;
}
/** Track that is neither climbing nor curving, so a platform can sit beside it. */
function levelAndStraight(l: RailLine, s: number, half: number) {
  const y = railHeight(l, s);
  for (let d = -half; d <= half; d += 2) {
    if (Math.abs(railHeight(l, s + d) - y) > 1e-6) return false;
    if (pieceAt(l, s + d).p.k) return false;
  }
  return true;
}
/** True where a wide or narrow street crosses this spot. */
export function inCrossing(x: number, z: number, margin = 0) {
  return (
    AVENUES.some((r) => Math.abs(x - r.c) < r.w / 2 + margin) &&
    STREETS.some((r) => Math.abs(z - r.c) < r.w / 2 + margin)
  );
}
function crossingNear(l: RailLine, s: number, half: number, margin: number) {
  for (let d = -half; d <= half; d += 2) {
    const p = flat(l, s + d);
    if (inCrossing(p.x, p.z, margin)) return true;
  }
  return false;
}
/** The nearest spot along the track that satisfies `ok`. */
function shift(s: number, ok: (s: number) => boolean, reach = 140) {
  for (let d = 0; d <= reach; d += 2) {
    if (ok(s + d)) return s + d;
    if (ok(s - d)) return s - d;
  }
  return s;
}
function trackS(l: RailLine, x: number, z: number, heading: number) {
  for (const p of l.pieces) {
    if (p.k || Math.abs(wrap(p.h - heading, Math.PI * 2)) > 0.01) continue;
    const t = (x - p.x) * Math.sin(p.h) + (z - p.z) * Math.cos(p.h);
    const side = (x - p.x) * Math.cos(p.h) - (z - p.z) * Math.sin(p.h);
    if (t >= 0 && t <= p.len && Math.abs(side) < 0.01) return p.s0 + t;
  }
  throw new Error("Rail stop is off the track");
}
/** The ramp opens just past one crossing street and is roofed before the next one. */
function tunnel(alongX: boolean, c: number, depth: number, from: string, to: string): Tunnel {
  const roads = alongX ? AVENUES : STREETS,
    first = railRoad(alongX, from),
    last = railRoad(alongX, to),
    a = first.c + first.w / 2 + 3,
    b = last.c - last.w / 2 - 3;
  const after = Math.min(...roads.filter((r) => r.c > first.c + 1).map((r) => r.c - r.w / 2));
  const before = Math.max(...roads.filter((r) => r.c < last.c - 1).map((r) => r.c + r.w / 2));
  return {
    alongX,
    c,
    a,
    b,
    depth,
    slopeA: ENCLOSED_DROP / (after - 3 - a),
    slopeB: ENCLOSED_DROP / (b - before - 3),
  };
}
export function createRail(): Rail {
  const A = (name: string) => railRoad(true, name).c,
    S = (name: string) => railRoad(false, name).c,
    o = RAIL_OFFSET;
  /** Each track keeps right of its road's centre line, so a corner shifts right of both its legs. */
  const corners = (id: "J" | "K") => {
    const c = railCorners(id),
      n = c.length;
    return c.map(([x, z], i): [number, number] => {
      const unit = (p: [number, number], q: [number, number]) => {
        const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
        return [(q[0] - p[0]) / len, (q[1] - p[1]) / len] as const;
      };
      const before = unit(c[(i + n - 1) % n]!, [x, z]),
        after = unit([x, z], c[(i + 1) % n]!);
      return [x + (-before[1] - after[1]) * o, z + (before[0] + after[0]) * o];
    });
  };
  const plans = [
    {
      id: "J",
      name: "Union St Rail",
      elevated: true,
      corners: corners("J"),
      tunnels: [tunnel(true, S("Union St"), 10, "Fillmore St", "Potrero Av")],
      // Paired stops on the double track, then one on each turning loop.
      double: [{ from: [A("Van Ness Av"), S("Union St")], to: [A("Embarcadero"), S("Union St")] }],
      named: [
        {
          x: A("Van Ness Av") + o,
          z: S("Mission St") - 74,
          h: Math.PI,
          name: "Van Ness Av & Mission St",
          terminal: false,
        },
        {
          x: A("Broadway") - o,
          z: S("Mission St") + 74,
          h: 0,
          name: "Broadway & Mission St",
          terminal: false,
        },
        {
          x: A("Van Ness Av") + o,
          z: S("Fulton St") - 74,
          h: Math.PI,
          name: "Van Ness Av & Fulton St",
          terminal: false,
        },
        {
          x: A("Broadway") - o,
          z: S("Fulton St") + 74,
          h: 0,
          name: "Broadway & Fulton St",
          terminal: false,
        },
        {
          x: A("Sunset Blvd") + o,
          z: S("Market St") - 74,
          h: Math.PI,
          name: "Sunset Blvd & Market St",
          terminal: false,
        },
        {
          x: A("Embarcadero") - o,
          z: S("Market St") + 74,
          h: 0,
          name: "Embarcadero & Market St",
          terminal: false,
        },
        {
          x: A("Columbus Av"),
          z: S("Union St") + o,
          h: Math.PI / 2,
          name: "San Francisco Central",
          terminal: false,
        },
        {
          x: A("Columbus Av"),
          z: S("Union St") - o,
          h: -Math.PI / 2,
          name: "San Francisco Central",
          terminal: false,
        },
      ],
      terminalLoops: true,
      loops: [
        [A("Sunset Blvd") + o, (S("California St") + S("Geary Blvd")) / 2, Math.PI],
        [(A("Broadway") + A("Van Ness Av")) / 2, S("Judah St") + o, Math.PI / 2],
      ],
    },
    {
      id: "K",
      name: "Market–Mission Rail",
      elevated: false,
      corners: corners("K"),
      tunnels: [
        tunnel(false, A("Columbus Av"), 17, "Market St", "Howard St"),
        tunnel(true, S("Mission St"), 16, "Castro St", "Cesar Chavez St"),
      ],
      double: [
        { from: [A("Van Ness Av"), S("Market St")], to: [A("Columbus Av"), S("Market St")] },
        { from: [A("Columbus Av"), S("Market St")], to: [A("Columbus Av"), S("Mission St")] },
        { from: [A("Columbus Av"), S("Mission St")], to: [A("Potrero Av"), S("Mission St")] },
        { from: [A("Cesar Chavez St"), S("Judah St")], to: [A("Church St"), S("Judah St")] },
      ],
      // Market's surface platforms stand outside the hall: its terminal to the east and its return
      // platform one block west, leaving both bus driveways clear. Mission has underground platforms.
      named: [
        { x: A("Van Ness Av") + o, z: S("Geary Blvd") - 74, h: Math.PI, name: "Van Ness Av & Geary Blvd", terminal: false },
        { x: A("Broadway") - o, z: S("Geary Blvd") + 74, h: 0, name: "Broadway & Geary Blvd", terminal: false },
        { x: (A("Broadway") + A("Van Ness Av")) / 2, z: S("Market St") + o, h: Math.PI / 2, name: "Market St & 5th Av", terminal: false },
        {
          x: A("Columbus Av") + o,
          z: S("Union St"),
          h: Math.PI,
          name: "San Francisco Central",
          terminal: false,
        },
        { x: A("Columbus Av") - o, z: S("Union St"), h: 0, name: "San Francisco Central", terminal: false },
        {
          x: (SECOND_TERMINAL_SITE.minX + SECOND_TERMINAL_SITE.maxX) / 2 + 74,
          z: S("Market St") + o,
          h: Math.PI / 2,
          name: "Market Transit Center",
          terminal: true,
        },
        {
          x: (A("14th Av") + A("Fillmore St")) / 2,
          z: S("Market St") - o,
          h: -Math.PI / 2,
          name: "Market Transit Center",
          terminal: false,
        },
        {
          x: (TERMINAL_SITE.minX + TERMINAL_SITE.maxX) / 2,
          z: S("Mission St") + o,
          h: Math.PI / 2,
          name: "Mission Transit Center",
          terminal: false,
        },
        {
          x: (TERMINAL_SITE.minX + TERMINAL_SITE.maxX) / 2,
          z: S("Mission St") - o,
          h: -Math.PI / 2,
          name: "Mission Transit Center",
          terminal: true,
        },
      ],
      terminalLoops: false,
      loops: [
        [A("Church St") + o, (S("Judah St") + S("Fulton St")) / 2, Math.PI],
        [(A("Broadway") + A("Van Ness Av")) / 2, S("California St") - o, -Math.PI / 2],
      ],
    },
  ];
  const lines = plans.map((plan): RailLine => {
    const line: RailLine = {
      id: plan.id,
      name: plan.name,
      ...circuit(plan.corners),
      tunnels: plan.tunnels,
      elevated: [],
      stations: [],
      directionEnds: [],
    };
    if (plan.elevated) {
      const a = trackS(line, A("Broadway") - o, S("Liberty St"), 0),
        b = line.length + trackS(line, A("Van Ness Av") + o, S("Liberty St"), Math.PI);
      line.elevated.push({ a, b, height: 14, ramp: 320 });
    }
    /** Street stops already placed: two transit-only stop lanes must never lie side by side. */
    const street: { x: number; z: number }[] = [];
    const besideAnother = (at: number) => {
      const p = flat(line, at);
      return street.some((o) => {
        const along = (o.x - p.x) * Math.sin(p.heading) + (o.z - p.z) * Math.cos(p.heading),
          across = (o.x - p.x) * Math.cos(p.heading) - (o.z - p.z) * Math.sin(p.heading);
        return (
          Math.abs(across) < 12 &&
          Math.abs(along) < RAIL_STREET_PLATFORM + 2 * RAIL_TRANSIT_LANE_RUN + 2
        );
      });
    };
    const place = (
      x: number,
      z: number,
      heading: number,
      terminal: boolean,
      fixed = false,
      name?: string,
    ) => {
      const half = RAIL_STATION_HALF_LENGTH;
      if (line.id === "K" && !name && crossStreets(x, z, true) === "Columbus Av & 16th St")
        z = S("15th St");
      const on = trackS(line, x, z, heading);
      const s = fixed
        ? on
        : shift(
            on,
            (at) =>
              levelAndStraight(line, at, half + 4) &&
              (railUnderground(line, at) ||
                (!crossingNear(line, at, RAIL_STREET_PLATFORM / 2 + 1, 2) && !besideAnother(at))),
          );
      const p = flat(line, s);
      if (!railUnderground(line, s)) street.push({ x: p.x, z: p.z });
      if (line.stations.some((st) => Math.abs(wrap(st.s - s, line.length)) < 2 * half + 8))
        return p;
      line.stations.push({
        s: mod(s, line.length),
        name: name ?? crossStreets(p.x, p.z, Math.abs(Math.cos(p.heading)) > 0.5),
        underground: railUnderground(line, s),
        terminal,
        waiting: 0,
        arriving: 0,
      });
      return p;
    };
    for (const stop of plan.named) place(stop.x, stop.z, stop.h, stop.terminal, false, stop.name);
    for (const d of plan.double) {
      const [x0 = 0, z0 = 0] = d.from,
        [x1 = 0, z1 = 0] = d.to,
        len = Math.hypot(x1 - x0, z1 - z0),
        ux = (x1 - x0) / len,
        uz = (z1 - z0) / len,
        h = Math.atan2(ux, uz),
        n = Math.max(1, Math.round(len / 450));
      for (let k = 0; k < n; k++) {
        const at = ((k + 0.5) * len) / n,
          x = x0 + ux * at,
          z = z0 + uz * at;
        // Outbound keeps right of the centre line; inbound is its mirror.
        const out = place(x - Math.cos(h) * o, z + Math.sin(h) * o, h, false);
        // Underground the inbound platform faces the outbound one across both tracks; on the
        // street the two are staggered, so their transit-only lanes are never side by side.
        place(
          out.x + Math.cos(h) * 2 * o,
          out.z - Math.sin(h) * 2 * o,
          h + Math.PI,
          false,
          heightAt(line, out.x, out.z) < -0.2,
        );
      }
    }
    for (const [x = 0, z = 0, h = 0] of plan.loops) {
      const p = place(x, z, h, plan.terminalLoops);
      line.directionEnds.push(mod(trackS(line, p.x, p.z, h), line.length));
    }
    line.directionEnds.sort((a, b) => a - b);
    line.stations.sort((a, b) => a.s - b.s);
    // Platforms start with a few people; terminals are where the crowds gather.
    line.stations.forEach((st, i) => (st.waiting = (st.terminal ? 5 : 1) + ((i * 5) % 6)));
    return line;
  });
  const trains = lines.flatMap((l, line) => {
    const start = startingStation(l);
    const lead = newTrain(l, line, start, Infinity);
    const opposite = 1 - railDirection(l, lead.s);
    return [lead, ...Array.from({ length: OPPOSITE_TRAMS }, (_, i) => {
      const t = newTrain(l, line, start, Infinity);
      placeOppositeTrain(l, t, opposite, i);
      return t;
    })];
  });
  return { lines, trains, player: null };
}
/** Six spaced services instead of the former single opposing tram. */
export const OPPOSITE_TRAMS = 6;
export function railDirection(l: RailLine, s: number): number {
  const a = l.directionEnds[0] ?? 0, b = l.directionEnds[1] ?? l.length / 2;
  const at = mod(s, l.length);
  return at >= a && at < b ? 0 : 1;
}
/** Sample the whole articulated body, including both cabs and surface parts of ramps. */
export function railTrafficHazards(r: Rail): { x: number; z: number; r: number; vx: number; vz: number }[] {
  const hazards: { x: number; z: number; r: number; vx: number; vz: number }[] = [];
  for (const t of r.trains) {
    const l = r.lines[t.line];
    if (!l) continue;
    const count = Math.ceil(TRAIN_LENGTH / 2);
    for (let i = 0; i <= count; i++) {
      const at = t.s - TRAIN_LENGTH / 2 + i * TRAIN_LENGTH / count;
      const p = railPoint(l, at);
      if (p.y < -2.5 || p.y > 0.42) continue;
      const future = railPoint(l, at + t.v * 0.1);
      hazards.push({ x: p.x, z: p.z, r: 1.4, vx: (future.x - p.x) * 10, vz: (future.z - p.z) * 10 });
    }
  }
  return hazards;
}
function directionRun(l: RailLine, direction: number) {
  const a = l.directionEnds[0] ?? 0, b = l.directionEnds[1] ?? l.length / 2;
  return direction === 0 ? { start: a, length: b - a } : { start: b, length: l.length - b + a };
}
function placeOppositeTrain(l: RailLine, t: Train, direction: number, slot: number) {
  const run = directionRun(l, direction);
  const s = mod(run.start + (slot + 0.5) * run.length / OPPOSITE_TRAMS, l.length);
  const next = l.stations.findIndex((st) => st.s > s);
  Object.assign(t, newTrain(l, t.line, 0, Infinity), { s, next: next < 0 ? 0 : next });
}
/** Recycle before the loop brings a service onto the player's side of the line. */
function keepOppositeTrams(r: Rail) {
  const player = r.trains[r.player ?? -1], l = player && r.lines[player.line];
  if (!player || !l) return;
  const opposite = 1 - railDirection(l, player.s), run = directionRun(l, opposite);
  for (let i = 0; i < r.trains.length; i++) {
    const t = r.trains[i];
    if (!t || i === r.player || t.line !== player.line) continue;
    if (railDirection(l, t.s) === opposite &&
      mod(t.s - run.start, l.length) < run.length - TRAIN_LENGTH - 10) continue;
    // Pick the most separated slot, including trams already placed this frame.
    let slot = 0, best = -1;
    for (let k = 0; k < OPPOSITE_TRAMS; k++) {
      const s = mod(run.start + (k + 0.5) * run.length / OPPOSITE_TRAMS, l.length);
      const clearance = Math.min(...r.trains.filter((other, j) =>
        j !== i && other.line === t.line).map((other) => Math.abs(wrap(other.s - s, l.length))));
      if (clearance > best) { best = clearance; slot = k; }
    }
    placeOppositeTrain(l, t, opposite, slot);
  }
}
/** K departs from its northwest loop toward Market; J keeps its existing departure. */
function startingStation(l: RailLine) {
  if (l.id !== "K") return 0;
  return l.stations.reduce((best, st, i) =>
    railPoint(l, st.s).z < railPoint(l, l.stations[best]?.s ?? 0).z ? i : best, 0);
}
/** Stops from `from` up to and including the next turning-loop stop. */
function stopsToTerminal(l: RailLine, from: number) {
  const n = l.stations.length;
  for (let k = 0; k < n; k++) if (l.stations[mod(from + k, n)]?.terminal) return k + 1;
  return n;
}
function newTrain(l: RailLine, line: number, start: number, goal: number): Train {
  const n = l.stations.length;
  return {
    line,
    s: l.stations[mod(start, n)]?.s ?? 0,
    v: 0,
    gear: 1,
    next: mod(start + 1, n),
    doors: false,
    dwell: 0,
    served: 0,
    goal,
    complete: false,
    passengers: 0,
    carried: 0,
    earnings: 0,
    fines: 0,
    missed: 0,
    missedStops: [],
    recovering: null,
    violations: [],
    collisionActive: false,
    toAlight: 0,
    toBoard: 0,
    boardTimer: 0,
  };
}
/** The turning-loop stop this tram is heading for. */
export function railDestination(l: RailLine, t: Train) {
  const n = l.stations.length;
  return l.stations[mod(t.next + stopsToTerminal(l, t.next) - 1, n)]?.name ?? "Terminal";
}
/** Wire supports about every 25 m of track, never in a crossing street. */
export function railWireSupports(l: RailLine): { s: number; kind: "mast" | "wall" | "ceiling" }[] {
  const out: { s: number; kind: "mast" | "wall" | "ceiling" }[] = [];
  let last = -100;
  for (let grid = 0; grid < l.length; grid += 35) {
    const clear = (at: number) => {
      const p = railOffset(l, at, -RAIL_OFFSET);
      return railUnderground(l, at) || !inCrossing(p.x, p.z, RAIL_MAST_CLEARANCE);
    };
    const s = shift(grid, clear, 40);
    if (!clear(s) || s - last < 8 || s >= l.length) continue;
    last = s;
    const drop = RAIL_SURFACE - railHeight(l, s);
    out.push({
      s,
      kind: railStationAt(l, s) ? "ceiling" : drop > 4.7 ? "wall" : "mast",
    });
  }
  return out;
}
export const RAIL_SPAN_POLE_HEIGHT = 7.4;
/**
 * Curves are hung like trolleybus corners: four poles on the corners of the crossing, a square of
 * span cables between them, and pull-off cables holding the wire out towards the outside of the bend.
 */
export function railCurveSuspension(l: RailLine) {
  type P = { x: number; y: number; z: number };
  const poles: P[] = [],
    cables: [P, P][] = [];
  for (const piece of l.pieces) {
    if (!piece.k) continue;
    const mid = flat(l, piece.s0 + piece.len / 2);
    const near = (roads: { c: number; w: number }[], v: number) =>
      roads.reduce((a, b) => (Math.abs(b.c - v) < Math.abs(a.c - v) ? b : a));
    const av = near(AVENUES, mid.x),
      st = near(STREETS, mid.z);
    const top = railHeight(l, piece.s0 + piece.len / 2) + RAIL_SPAN_POLE_HEIGHT;
    const corners = [-1, 1].flatMap((i) =>
      [-1, 1].map((j) => ({
        x: av.c + i * (av.w / 2 + 1.6),
        y: top,
        z: st.c + j * (st.w / 2 + 1.6),
      })),
    );
    poles.push(...corners);
    for (const [a, b] of [
      [0, 1],
      [1, 3],
      [3, 2],
      [2, 0],
    ] as const)
      cables.push([corners[a]!, corners[b]!]);
    // Centre of the bend: to the left of travel when k > 0.
    const r = 1 / piece.k,
      cx = piece.x + Math.cos(piece.h) * r,
      cz = piece.z - Math.sin(piece.h) * r;
    for (const f of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const p = flat(l, piece.s0 + piece.len * f);
      const ox = p.x - cx,
        oz = p.z - cz;
      let best = corners[0]!,
        bestD = Infinity;
      for (const c of corners) {
        const d = Math.hypot(c.x - p.x, c.z - p.z);
        if ((c.x - p.x) * ox + (c.z - p.z) * oz > 0 && d < bestD) {
          best = c;
          bestD = d;
        }
      }
      cables.push([
        { x: p.x, y: railHeight(l, piece.s0 + piece.len * f) + RAIL_CONTACT_HEIGHT + 0.12, z: p.z },
        best,
      ]);
    }
  }
  return { poles, cables };
}
/** Each articulated body spans its own chord of the track, on ramps and round curves. */
export function railBodyPose(l: RailLine, s: number, offset: number, length: number) {
  const front = railPoint(l, s + offset + length / 2);
  const rear = railPoint(l, s + offset - length / 2);
  const dx = front.x - rear.x,
    dz = front.z - rear.z;
  return {
    x: (front.x + rear.x) / 2,
    y: (front.y + rear.y) / 2,
    z: (front.z + rear.z) / 2,
    heading: Math.atan2(dx, dz),
    pitch: Math.atan2(front.y - rear.y, Math.hypot(dx, dz)),
  };
}
/** The open part of each ramp: the only place the street is cut away. */
export function railPortals(lines: RailLine[]): Box[] {
  return lines.flatMap((l) =>
    l.tunnels.flatMap((t) => {
      const w = 3.75,
        // Exactly where the roof drops below the street.
        open = ROOF + RAIL_SURFACE + 0.05;
      return [
        [t.a - 0.5, t.a + open / t.slopeA],
        [t.b - open / t.slopeB, t.b + 0.5],
      ].map(([from = 0, to = 0]) =>
        t.alongX
          ? { minX: from, maxX: to, minZ: t.c - w, maxZ: t.c + w }
          : { minX: t.c - w, maxX: t.c + w, minZ: from, maxZ: to },
      );
    }),
  );
}
/** Every underground corridor, stations included: buried city geometry is cleared here. */
export function railTunnelBoxes(lines: RailLine[]): Box[] {
  return lines.flatMap((l) =>
    l.tunnels.map((t) => {
      const w = 7.3;
      return t.alongX
        ? { minX: t.a, maxX: t.b, minZ: t.c - w, maxZ: t.c + w }
        : { minX: t.c - w, maxX: t.c + w, minZ: t.a, maxZ: t.b };
    }),
  );
}
let trenches: Box[] | null = null;
/** The open ramps as holes in the street: road vehicles steer round them and cannot enter. */
export function railTrenches(): Box[] {
  return (trenches ??= railPortals(createRail().lines));
}
/** The transit-only lane at a street stop runs this far beyond each end of the platform. */
export const RAIL_TRANSIT_LANE_RUN = 4;
/** Its sides, in metres right of the track centre: the tram's own lane out to the back of the platform. */
export const RAIL_TRANSIT_LANE_SIDES = [-1.6, RAIL_PLATFORM_EDGE + 0.9] as const;
/** The lane beside every street platform, reserved for trams. */
export function railTransitLanes(lines: RailLine[]): Box[] {
  const half = RAIL_STREET_PLATFORM / 2 + RAIL_TRANSIT_LANE_RUN;
  return lines.flatMap((l) =>
    l.stations
      .filter((st) => !st.underground && railHeight(l, st.s) <= RAIL_SURFACE + 0.3)
      .map((st) => {
        const xs: number[] = [],
          zs: number[] = [];
        for (const along of [-half, half])
          for (const right of RAIL_TRANSIT_LANE_SIDES) {
            const p = railOffset(l, st.s + along, right);
            xs.push(p.x);
            zs.push(p.z);
          }
        return {
          minX: Math.min(...xs),
          maxX: Math.max(...xs),
          minZ: Math.min(...zs),
          maxZ: Math.max(...zs),
        };
      }),
  );
}
let transitOnly: Box[] | null = null;
/** The tram-only lanes at street stops, for rules that must not put another transit lane beside one. */
export function railTransitOnly(): Box[] {
  return (transitOnly ??= railTransitLanes(createRail().lines));
}
let elevatedApproaches: Box[] | null = null;
/** Low ends of the viaduct are reserved for rail; road vehicles cannot fit underneath yet. */
export function railElevatedApproaches(): Box[] {
  if (!elevatedApproaches) {
    elevatedApproaches = createRail().lines.flatMap((l) =>
      l.elevated.flatMap((e) => {
        const run = (e.ramp * 5.2) / e.height;
        return [
          [e.a, e.a + run],
          [e.b - run, e.b],
        ].map(([a = 0, b = 0]) => {
          const start = railPoint(l, a),
            end = railPoint(l, b),
            w = 1.6;
          return {
            minX: Math.min(start.x, end.x) - (Math.abs(Math.cos(start.heading)) > 0.5 ? w : 0),
            maxX: Math.max(start.x, end.x) + (Math.abs(Math.cos(start.heading)) > 0.5 ? w : 0),
            minZ: Math.min(start.z, end.z) - (Math.abs(Math.sin(start.heading)) > 0.5 ? w : 0),
            maxZ: Math.max(start.z, end.z) + (Math.abs(Math.sin(start.heading)) > 0.5 ? w : 0),
          };
        });
      }),
    );
  }
  return elevatedApproaches;
}
/** Bridge piers stand on the median between crossings, never on a turning arc or crosswalk. */
export function railViaductSupports(l: RailLine): { s: number; box: Box }[] {
  const supports: { s: number; box: Box }[] = [];
  for (let target = 0; target < l.length; target += 35) {
    for (let d = 0; d <= 18; d += 2) {
      let found = false;
      for (const s of d ? [mod(target + d, l.length), mod(target - d, l.length)] : [target]) {
        if (railHeight(l, s) <= 5 || railCurve(l, s)) continue;
        const p = railOffset(l, s, -RAIL_OFFSET);
        const alongAvenue = Math.abs(Math.cos(p.heading)) > 0.9;
        const ownRoad = (alongAvenue ? AVENUES : STREETS).find(
          (r) => Math.abs((alongAvenue ? p.x : p.z) - r.c) < 0.1,
        );
        if (!ownRoad || inCrossing(p.x, p.z, 3)) continue;
        const hx = alongAvenue ? 0.425 : 0.6,
          hz = alongAvenue ? 0.6 : 0.425;
        const box = { minX: p.x - hx, maxX: p.x + hx, minZ: p.z - hz, maxZ: p.z + hz };
        if (supports.some((o) => Math.hypot(o.box.minX - box.minX, o.box.minZ - box.minZ) < 15))
          continue;
        supports.push({ s, box });
        found = true;
        break;
      }
      if (found) break;
    }
  }
  return supports;
}
let viaductPiers: Box[] | null = null;
/** Same pier footprints as the scene, used for solid road-vehicle collisions. */
export function railViaductPiers(): Box[] {
  return (viaductPiers ??= createRail().lines.flatMap((l) =>
    railViaductSupports(l).map((p) => p.box),
  ));
}
let keepOut: Box[] | null = null;
/** Everything road traffic steers round: the open ramps and the transit-only lanes at street stops. */
export function railKeepOut(): Box[] {
  if (!keepOut) {
    const lines = createRail().lines;
    keepOut = [...railPortals(lines), ...railTransitLanes(lines), ...railElevatedApproaches(), ...ROAD_CLOSURES];
  }
  return keepOut;
}
let lampMoves: { x: number; z: number; y: number; dx: number; dz: number }[] | null = null;
/** Relocate streetlights out of the tram's swept envelope on both viaduct ramps. */
export function railLampMoves() {
  if (lampMoves) return lampMoves;
  const samples = createRail().lines.flatMap((l) => l.elevated.flatMap((e) => {
    const out = [];
    for (let s = e.a - 20; s <= e.b + 20; s += 2) {
      const p = railPoint(l, s);
      if (p.y >= 0 && p.y < 9) out.push(p);
    }
    return out;
  }));
  lampMoves = LAMPS.flatMap((lamp) => {
    const p = samples.find((p) => Math.hypot(p.x - lamp.x, p.z - lamp.z) < 4.5 && p.y < lamp.y + 0.3);
    if (!p) return [];
    const alongZ = Math.abs(Math.cos(p.heading)) > 0.9;
    const road = (alongZ ? AVENUES : STREETS).find((r) => Math.abs(r.c - (alongZ ? lamp.x : lamp.z)) < r.w / 2);
    if (!road) return [];
    const side = (alongZ ? p.x : p.z) >= road.c ? 1 : -1;
    // The two heads share a median shaft: translate the whole fixture, not each head separately.
    const shift = side * (road.w / 2 + 4);
    return [{ ...lamp, dx: alongZ ? shift : 0, dz: alongZ ? 0 : shift }];
  });
  return lampMoves;
}
/** Standing and seated room in the five-section tram. */
export const TRAM_CAPACITY = 150;
/** Most people a platform holds, and how often another turns up. */
export const RAIL_PLATFORM_CROWD = 12;
export const RAIL_ARRIVAL_EVERY = 9;
/** Seconds per person through the doors; several doors work at once. */
export const TRAM_BOARD_INTERVAL = 0.3;
/** Works out who gets off and on as the doors open at a station. */
function openDoors(t: Train, st: RailStop | undefined) {
  t.doors = true;
  t.dwell = 0;
  t.boardTimer = 0;
  // Everyone leaves at the end of the line; elsewhere about a third of the riders do.
  t.toAlight = st?.terminal
    ? t.passengers
    : t.passengers > 0
      ? Math.max(1, Math.round(t.passengers * 0.35))
      : 0;
  t.toBoard = Math.min(st?.waiting ?? 0, TRAM_CAPACITY - (t.passengers - t.toAlight));
}
/** True while people are still getting off or on. */
export const tramBoarding = (t: Train) => t.doors && t.toAlight + t.toBoard > 0;
const reversing = (t: Train, player: boolean) =>
  player && (t.v < -0.05 || (Math.abs(t.v) <= 0.05 && t.gear === -1));
/** Surface trams share bus priority; underground trains never request street greens. */
export function requestRailPriority(r: Rail, priority: TransitPriority, clock: number) {
  for (let i = 0; i < r.trains.length; i++) {
    const t = r.trains[i];
    const l = t && r.lines[t.line];
    if (!t || !l || t.complete || t.doors) continue;
    const p = railPoint(l, t.s);
    if (p.y <= -0.2 || p.y > RAIL_SURFACE + 0.3) continue;
    const motion = reversing(t, true) ? -1 : 1;
    const approach = lightAhead(
      p.x,
      p.z,
      Math.sin(p.heading) * motion,
      Math.cos(p.heading) * motion,
      clock,
      false,
      priority,
    );
    if (approach?.crossing && approach.dist < 100)
      requestTransitPriority(
        priority,
        clock,
        approach.crossing.x,
        approach.crossing.z,
        Math.abs(Math.cos(p.heading)) > Math.abs(Math.sin(p.heading)),
      );
  }
}
export function driveTrain(r: Rail, line: number) {
  const index = r.trains.findIndex((t) => t.line === line);
  const l = r.lines[line];
  if (index < 0 || !l) return;
  if (r.player !== null && r.player !== index) {
    const old = r.trains[r.player];
    if (old) old.goal = Infinity;
  }
  const start = startingStation(l);
  r.trains[index] = newTrain(l, line, start, stopsToTerminal(l, mod(start + 1, l.stations.length)));
  r.player = index;
  keepOppositeTrams(r);
}
/** After a finished trip the same tram carries on round the loop to the other end. */
export function continueTrain(r: Rail) {
  const t = r.trains[r.player ?? -1];
  const l = t && r.lines[t.line];
  if (!t || !l || !t.complete) return;
  t.complete = false;
  t.gear = 1;
  t.served = 0;
  t.missed = 0;
  t.missedStops = [];
  t.recovering = null;
  t.goal = stopsToTerminal(l, t.next);
  keepOppositeTrams(r);
}
/** In reverse, guide the player back to the nearest unresolved stop behind them. */
export function trainStop(l: RailLine, t: Train): RailStop | undefined {
  if (t.recovering !== null) return l.stations[t.recovering];
  if (t.gear === -1) {
    const behind = t.missedStops.map((m) => ({
      station: l.stations[m.station],
      distance: wrap(t.s - (l.stations[m.station]?.s ?? 0), l.length),
    })).filter((m) => m.station && m.distance >= -6)
      .sort((a, b) => a.distance - b.distance)[0];
    if (behind) return behind.station;
  }
  return l.stations[t.next];
}
export function trainDoors(r: Rail): boolean {
  const t = r.trains[r.player ?? -1];
  const l = t && r.lines[t.line];
  if (!t || !l || Math.abs(t.v) > 0.15) return false;
  const st = trainStop(l, t);
  if (!t.doors && (!st || Math.abs(wrap(t.s - st.s, l.length)) > 6)) return false;
  if (t.doors && (t.dwell < 5 || tramBoarding(t))) return false;
  if (!t.doors) {
    const missed = t.missedStops.find((m) => l.stations[m.station] === st);
    t.recovering = missed?.station ?? null;
    openDoors(t, st);
  }
  else {
    t.doors = false;
    advanceStation(t, l);
  }
  return true;
}
/** Reverse changes motion, never the track or the ordered trip stops. */
export function selectTrainGear(r: Rail, gear: -1 | 0 | 1): boolean {
  const t = r.trains[r.player ?? -1];
  if (!t || Math.abs(t.v) > 0.15) return false;
  t.gear = gear;
  t.v = 0;
  return true;
}
function advanceStation(t: Train, l: RailLine) {
  if (t.recovering !== null) {
    const index = t.missedStops.findIndex((m) => m.station === t.recovering);
    const missed = t.missedStops[index];
    if (missed) {
      t.missedStops.splice(index, 1);
      t.missed--;
      t.fines = Math.round((t.fines - TRAM_FINES.missed) * 100) / 100;
      t.earnings = Math.round((t.earnings + missed.paid) * 100) / 100;
      t.violations.push(`Served ${l.stations[missed.station]?.name} · missed-stop fine removed`);
    }
    t.recovering = null;
    t.served++;
    t.dwell = 0;
    if (t.served + t.missed >= t.goal) { t.complete = true; t.v = 0; }
    return;
  }
  t.served++;
  t.dwell = 0;
  t.next = mod(t.next + 1, l.stations.length);
  if (t.served + t.missed >= t.goal) {
    t.complete = true;
    t.v = 0;
  }
}

/** Gentle safety fines; the player's balance cannot become negative. */
export const TRAM_FINES = { red: 5, missed: 5, collision: 10 };
function tramFine(t: Train, amount: number, reason: string) {
  t.fines = Math.round((t.fines + amount) * 100) / 100;
  t.earnings = Math.max(0, Math.round((t.earnings - amount) * 100) / 100);
  t.violations.push(`${reason} · $${amount.toFixed(2)} fine`);
}
/** Metres to the next curve in the direction of motion; 0 on one. */
function curveAhead(l: RailLine, s: number, motion: number) {
  const { p, t } = pieceAt(l, s);
  return p.k ? 0 : motion > 0 ? p.len - t : t;
}
export function stepRail(
  r: Rail,
  input: BusInput,
  dt: number,
  clock: number,
  priority?: TransitPriority,
  hazards: { x: number; z: number; r: number }[] = [],
) {
  // People keep turning up on every platform, wherever the trams are.
  for (const l of r.lines)
    for (const st of l.stations) {
      st.arriving += dt;
      while (st.arriving >= RAIL_ARRIVAL_EVERY) {
        st.arriving -= RAIL_ARRIVAL_EVERY;
        if (st.waiting < RAIL_PLATFORM_CROWD) st.waiting++;
      }
    }
  for (let i = 0; i < r.trains.length; i++) {
    const t = r.trains[i];
    const l = t && r.lines[t.line];
    if (!t || !l) continue;
    const player = r.player === i;
    if (t.complete) continue;
    if (t.doors) {
      t.v = 0;
      t.dwell += dt;
      const at = trainStop(l, t);
      t.boardTimer += dt;
      while (t.boardTimer >= TRAM_BOARD_INTERVAL && tramBoarding(t)) {
        t.boardTimer -= TRAM_BOARD_INTERVAL;
        if (t.toAlight > 0) {
          t.toAlight--;
          t.passengers--;
        } else {
          t.toBoard--;
          if (at && at.waiting > 0) {
            at.waiting--;
            t.passengers++;
            t.carried++;
            t.earnings = Math.round((t.earnings + FARE) * 100) / 100;
          }
        }
      }
      if (!player && t.dwell >= 7 && !tramBoarding(t)) {
        t.doors = false;
        advanceStation(t, l);
      }
      continue;
    }
    const st = l.stations[t.next];
    const gap = st ? wrap(st.s - t.s, l.length) : 0;
    const motion = reversing(t, player) ? -1 : 1;
    let limit =
      motion === -1
        ? 6
        : Math.min(player ? 18 : 14, Math.sqrt(2 * RAIL_BRAKE * Math.max(0, gap - 1)));
    if (!player) limit = Math.min(
      limit,
      Math.sqrt(RAIL_CURVE_SPEED ** 2 + 2 * RAIL_BRAKE * 0.7 * curveAhead(l, t.s, motion)),
    );
    const p = railPoint(l, t.s),
      fx = Math.sin(p.heading) * motion,
      fz = Math.cos(p.heading) * motion;
    if (!player && p.y > -0.2 && p.y <= RAIL_SURFACE + 0.3) {
      const light = lightAhead(p.x, p.z, fx, fz, clock, false, priority);
      // Yellow is a warning to proceed with care; only a red light brakes the tram.
      if (light && light.state === RED)
        limit = Math.min(
          limit,
          Math.sqrt(2 * RAIL_BRAKE * Math.max(0, light.dist - TRAIN_LENGTH / 2 - 2)),
        );
      for (const h of hazards) {
        const dx = h.x - p.x,
          dz = h.z - p.z,
          along = dx * fx + dz * fz,
          side = Math.abs(dx * fz - dz * fx);
        if (along > 0 && side < 1.5 + h.r)
          limit = Math.min(
            limit,
            Math.sqrt(2 * RAIL_BRAKE * Math.max(0, along - TRAIN_LENGTH / 2 - h.r - 2)),
          );
      }
    }
    for (let j = 0; !player && j < r.trains.length; j++) {
      const other = r.trains[j];
      if (j === i || !other || other.line !== t.line) continue;
      const d = mod((other.s - t.s) * motion, l.length);
      if (d < 300)
        limit = Math.min(limit, Math.sqrt(2 * RAIL_BRAKE * Math.max(0, d - TRAIN_LENGTH - 5)));
    }
    if (player) limit = motion === -1 ? 6 : 18;
    const power = player ? input.throttle * Math.abs(t.gear) : 1;
    const brake = player ? (input.handbrake ? 1 : input.brake) : 0;
    t.v =
      motion *
      Math.max(
        0,
        Math.min(limit, Math.abs(t.v) + (power * RAIL_ACCEL - brake * RAIL_BRAKE - 0.06) * dt),
      );
    if (t.v === 0) t.v = 0; // Normalize reverse's negative zero at a standstill.
    const travel = t.v * dt;
    if (player) {
      const front = railPoint(l, t.s + motion * TRAIN_LENGTH / 2);
      const light = front.y > -0.2 && front.y <= RAIL_SURFACE + 0.3
        ? lightAhead(front.x, front.z, fx, fz, clock, false, priority) : null;
      if (light?.state === RED && light.dist <= Math.abs(travel))
        tramFine(t, TRAM_FINES.red, "Red light");
      if (motion === 1 && st && gap >= -6 && gap - travel < -6) {
        const paid = Math.min(t.earnings, TRAM_FINES.missed);
        tramFine(t, TRAM_FINES.missed, `Missed ${st.name}`);
        t.missedStops.push({ station: t.next, paid });
        t.missed++;
        t.next = mod(t.next + 1, l.stations.length);
        // Leave the final missed stop recoverable rather than locking the player in a summary.
      }
      const collided = (p.y > -0.2 && p.y <= RAIL_SURFACE + 0.3 && hazards.some((h) => {
        const dx = h.x - p.x, dz = h.z - p.z;
        return Math.abs(dx * fx + dz * fz) < TRAIN_LENGTH / 2 + h.r &&
          Math.abs(dx * fz - dz * fx) < 1.5 + h.r;
      })) || r.trains.some((other, j) => j !== i && other.line === t.line &&
        Math.abs(wrap(other.s - t.s, l.length)) < TRAIN_LENGTH);
      if (collided && !t.collisionActive && Math.abs(t.v) > 0.5)
        tramFine(t, TRAM_FINES.collision, "Collision");
      t.collisionActive = collided;
    }
    t.s = mod(t.s + t.v * dt, l.length);
    if (!player && gap <= 1.2 && gap >= -1 && t.v < 0.5) {
      t.s = st?.s ?? t.s;
      t.v = 0;
      openDoors(t, st);
    }
  }
  keepOppositeTrams(r);
}
