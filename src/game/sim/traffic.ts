// Background traffic: cars follow the inner lanes, queue behind each other and the bus,
// and take turns at junctions. Pure TypeScript.
import { buildLines } from "./lines";
import { BUS_LANE_HALF_WIDTH, isBusLane } from "./buslanes";
import { type Network, type Sample, pointAt } from "./network";
import {
  type Control,
  RED,
  GREEN,
  YELLOW,
  controlAt,
  mustStop,
  signalOffset,
  movementState,
  pedestrianState,
} from "./signals";

export interface Car {
  edge: number;
  s: number;
  v: number;
  next: number;
  x: number;
  z: number;
  heading: number;
  look: number;
  kind: "car" | "bike" | "bus";
  route: string;
  routePath: number[];
  routeIndex: number;
  /** at a stop sign: the car has come to a halt and may go when the way is clear */
  waited: boolean;
  /** turn signal: -1 left, 1 right, 0 off */
  signal: -1 | 0 | 1;
  /** metres the car has moved over to the right of its lane line, to turn right from the kerb-side lane */
  lat: number;
  /** Continuous travelled distance, for wheel animation across edge changes. */
  distance: number;
}

export interface Traffic {
  net: Network;
  cars: Car[];
  locks: { h: number; n: number }[];
  /** when each crossing's stoplight starts its cycle */
  offsets: number[];
  /** stoplight or two-way stop, for each crossing */
  controls: Control[];
  /** Maximum rightward drift before a car's body would enter red bus-only paint. */
  rightClearance: number[];
}

const CRUISE = 10;
const TURN_SPEED = 5.5;
const CAR_GAP = 7;
/** Cars signal a turn from this far before the crossing. */
export const SIGNAL_AHEAD = 55;
/** A car turning right moves this far over to the kerb-side lane, starting this far before the crossing. */
export const RIGHT_LANE_SHIFT = 3;
const RIGHT_LANE_AHEAD = 45;
const tmp: Sample = { x: 0, z: 0, tx: 0, tz: 1 };

export function createTraffic(net: Network, count: number, bikes = 0, buses = 0, wired?: Network): Traffic {
  const lines = buses > 0 ? buildLines(net).lines : [];
  const painted = wired?.edges.filter(isBusLane) ?? [];
  const rightClearance = net.edges.map((e) => {
    const a = e.pts[0], b = e.pts[e.pts.length - 1];
    if (e.kind !== "lane" || !a || !b) return RIGHT_LANE_SHIFT;
    const alongX = e.heading % 2 === 1;
    let limit = RIGHT_LANE_SHIFT;
    for (const p of painted) {
      const pa = p.pts[0], pb = p.pts[p.pts.length - 1];
      if (p.heading !== e.heading || !pa || !pb) continue;
      const start = alongX ? a.x : a.z, end = alongX ? b.x : b.z;
      const pstart = alongX ? pa.x : pa.z, pend = alongX ? pb.x : pb.z;
      if (Math.max(start, end) <= Math.min(pstart, pend) || Math.min(start, end) >= Math.max(pstart, pend)) continue;
      const gap = Math.abs(alongX ? pa.z - a.z : pa.x - a.x);
      if (gap < 8) limit = Math.min(limit, Math.max(0, gap - BUS_LANE_HALF_WIDTH - 1.2));
    }
    return limit;
  });
  const lanes = net.edges.filter((e) => e.kind === "lane" && e.len > 30);
  const cars: Car[] = [];
  for (let i = 0; i < count && lanes.length > 0; i++) {
    const e = lanes[(i * 7 + 3) % lanes.length];
    if (!e) continue;
    const s = 6 + ((i * 37) % Math.max(1, Math.floor(e.len - 20)));
    pointAt(e, s, tmp);
    cars.push({
      edge: e.id,
      s,
      v: 0,
      next: -1,
      x: tmp.x,
      z: tmp.z,
      heading: Math.atan2(tmp.tx, tmp.tz),
      look: i,
      kind: i >= count - bikes ? "bike" : i >= count - bikes - buses ? "bus" : "car",
      route: "",
      routePath: [],
      routeIndex: 0,
      waited: false,
      signal: 0,
      lat: 0,
      distance: 0,
    });
  }
  for (const [i, c] of cars.filter((c) => c.kind === "bus").entries()) {
    const line = lines[i % lines.length];
    if (!line) continue;
    c.route = line.def.id;
    c.routePath = line.path;
    c.routeIndex = Math.floor((i * line.path.length) / Math.max(1, buses));
    c.edge = line.path[c.routeIndex] ?? c.edge;
    c.s = 1;
    pointAt(net.edges[c.edge]!, c.s, tmp);
    c.x = tmp.x;
    c.z = tmp.z;
    c.heading = Math.atan2(tmp.tx, tmp.tz);
  }
  return {
    net,
    cars,
    locks: net.junctions.map(() => ({ h: -1, n: 0 })),
    offsets: net.junctions.map((j) => signalOffset(j.x, j.z)),
    controls: net.junctions.map((j) => controlAt(j.x, j.z)),
    rightClearance,
  };
}

const FAR = 430;
const SPAWN_MIN = 170;
const SPAWN_MAX = 360;

/**
 * The city is far bigger than the traffic: cars that have fallen far behind the bus are moved to a
 * lane a few blocks from it, out of close view, so there is always traffic around.
 */
export function recycleTraffic(t: Traffic, bx: number, bz: number) {
  const { net, cars } = t;
  const far = cars.filter(
    (c) => Math.hypot(c.x - bx, c.z - bz) > FAR && net.edges[c.edge]?.kind === "lane",
  );
  if (far.length === 0) return;
  const near = net.edges.filter((e) => {
    if (e.kind !== "lane" || e.len < 30) return false;
    pointAt(e, e.len / 2, tmp);
    const d = Math.hypot(tmp.x - bx, tmp.z - bz);
    return d > SPAWN_MIN && d < SPAWN_MAX;
  });
  if (near.length === 0) return;
  for (const c of far) {
    const choices = c.routePath.length ? near.filter((e) => c.routePath.includes(e.id)) : near;
    const e = choices[Math.floor(Math.random() * choices.length)];
    if (!e) continue;
    const s = 8 + Math.random() * (e.len - 20);
    pointAt(e, s, tmp);
    if (Math.hypot(tmp.x - bx, tmp.z - bz) < SPAWN_MIN - 30) continue;
    if (cars.some((o) => o !== c && o.edge === e.id && Math.abs(o.s - s) < 14)) continue;
    c.edge = e.id;
    if (c.routePath.length) c.routeIndex = c.routePath.indexOf(e.id);
    c.s = s;
    c.v = (c.kind === "bike" ? 4.5 : CRUISE) * 0.6;
    c.next = -1;
    c.waited = false;
    c.signal = 0;
    c.lat = 0;
    c.x = tmp.x;
    c.z = tmp.z;
    c.heading = Math.atan2(tmp.tx, tmp.tz);
  }
}

/** A waiting car gives way to anything on the through road this close to the crossing. */
const GIVE_WAY = 30;

/** Whether a car waiting at a stop sign may pull out: nothing is coming along the road that goes through. */
function wayClear(
  t: Traffic,
  junction: number,
  alongAvenue: boolean,
  busPts: readonly { x: number; z: number }[],
): boolean {
  const { net, cars } = t;
  const j = net.junctions[junction];
  if (!j) return true;
  for (const p of busPts) if (Math.hypot(p.x - j.x, p.z - j.z) < GIVE_WAY) return false;
  for (const o of cars) {
    const e = net.edges[o.edge];
    if (!e || e.kind !== "lane" || (e.heading % 2 === 0) === alongAvenue || o.v < 1.5) continue;
    if (e.len - o.s < GIVE_WAY && net.edges[net.nodes[e.to]?.out[0] ?? -1]?.junction === junction)
      return false;
  }
  return true;
}

export function stepTraffic(
  t: Traffic,
  dt: number,
  busPts: readonly { x: number; z: number }[],
  clock = 0,
) {
  const { net, cars, locks } = t;
  for (const c of cars) {
    const e = net.edges[c.edge];
    if (!e) continue;
    if (c.next < 0) {
      const outs = net.nodes[e.to]?.out ?? [];
      c.next = c.routePath.length
        ? (c.routePath[(c.routeIndex + 1) % c.routePath.length] ?? -1)
        : (outs[Math.floor(Math.random() * outs.length)] ?? -1);
    }
    let gap = Infinity;
    for (const o of cars) {
      if (o === c) continue;
      const spacing = CAR_GAP + (c.kind === "bus" ? 4 : 0) + (o.kind === "bus" ? 4 : 0);
      if (o.edge === c.edge && o.s > c.s) gap = Math.min(gap, o.s - c.s - spacing);
      else if (o.edge === c.next) gap = Math.min(gap, e.len - c.s + o.s - spacing);
    }
    const tx = Math.sin(c.heading);
    const tz = Math.cos(c.heading);
    for (const p of busPts) {
      const dx = p.x - c.x;
      const dz = p.z - c.z;
      const ahead = dx * tx + dz * tz;
      const lat = dx * -tz + dz * tx;
      if (ahead > 0 && ahead < 24 && Math.abs(lat) < 2.9) gap = Math.min(gap, ahead - 5.5);
    }
    const nextEdge = net.edges[c.next];
    const lock = e.kind === "lane" && nextEdge ? locks[nextEdge.junction] : undefined;
    const mayEnter = !lock || lock.n === 0 || lock.h === e.heading;
    if (!mayEnter) gap = Math.min(gap, e.len - c.s - 0.6);
    const control = e.kind === "lane" && nextEdge ? t.controls[nextEdge.junction] : undefined;
    const alongAvenue = e.heading % 2 === 0;
    // wait at a red light, and at a yellow one when there is still room to stop
    const light =
      control === "signal" && nextEdge
        ? movementState(
            clock,
            net.junctions[nextEdge.junction]?.x ?? 0,
            net.junctions[nextEdge.junction]?.z ?? 0,
            alongAvenue,
            nextEdge.kind === "left",
          )
        : undefined;
    const toLine = e.len - c.s;
    if (light === RED || (light === YELLOW && toLine > 2 + (c.v * c.v) / 8))
      gap = Math.min(gap, toLine - 0.6);
    const walk =
      e.kind === "lane" &&
      nextEdge &&
      pedestrianState(clock, t.offsets[nextEdge.junction] ?? 0) === GREEN;
    if (walk) gap = Math.min(gap, toLine - 0.6);
    // at a stop sign: halt at the line, then go once nothing is coming on the through road
    let held = false;
    if (control && nextEdge && mustStop(control, alongAvenue)) {
      if (!c.waited && c.v < 0.3 && toLine < 3) c.waited = true;
      held = !c.waited || !wayClear(t, nextEdge.junction, alongAvenue, busPts);
      if (held) gap = Math.min(gap, toLine - 0.6);
    }
    const limit =
      c.kind === "bike" ? (e.kind === "lane" ? 4.5 : 3) : e.kind === "lane" ? CRUISE : TURN_SPEED;
    const want = gap <= 0 ? 0 : Math.min(limit, Math.sqrt(2 * 2.5 * gap));
    c.v += Math.max(-7 * dt, Math.min(2.2 * dt, want - c.v));
    if (c.v < 0) c.v = 0;
    c.s += c.v * dt;
    c.distance += c.v * dt;
    if (c.s >= e.len) {
      if (!nextEdge || !mayEnter || light === RED || held || walk) {
        c.s = e.len - 0.01;
        c.v = 0;
      } else {
        if (e.kind === "lane") {
          const l = locks[nextEdge.junction];
          if (l) {
            l.n++;
            l.h = e.heading;
          }
        } else {
          const l = locks[e.junction];
          if (l) l.n = Math.max(0, l.n - 1);
        }
        c.s -= e.len;
        c.waited = false;
        c.edge = nextEdge.id;
        if (c.routePath.length) c.routeIndex = (c.routeIndex + 1) % c.routePath.length;
        c.next = -1;
      }
    }
    const cur = net.edges[c.edge];
    if (cur) {
      if (c.next < 0) {
        const outs = net.nodes[cur.to]?.out ?? [];
        c.next = c.routePath.length
          ? (c.routePath[(c.routeIndex + 1) % c.routePath.length] ?? -1)
          : (outs[Math.floor(Math.random() * outs.length)] ?? -1);
      }
      // blinkers: on before the turn and through it
      const turn = cur.kind === "lane" ? net.edges[c.next]?.kind : cur.kind;
      const close = cur.kind !== "lane" || cur.len - c.s < SIGNAL_AHEAD;
      c.signal = close && turn === "left" ? -1 : close && turn === "right" ? 1 : 0;
      // a right turn is made from the kerb-side lane, where the corner has no bulge-out in the way
      const junction = cur.kind === "lane" ? (net.edges[c.next]?.junction ?? -1) : cur.junction;
      const kerbLane =
        turn === "right" &&
        t.controls[junction] === "signal" &&
        c.kind !== "bus" &&
        (cur.kind !== "lane" || cur.len - c.s < RIGHT_LANE_AHEAD);
      const drift = 0.25 * c.v * dt;
      const clearance = c.kind === "bus" ? RIGHT_LANE_SHIFT : (t.rightClearance[cur.id] ?? RIGHT_LANE_SHIFT);
      c.lat += Math.max(-drift, Math.min(drift, (kerbLane ? clearance : 0) - c.lat));
      // Clamp on entering a painted road too: a turn may finish with a larger lateral offset.
      c.lat = Math.min(c.lat, clearance);
      pointAt(cur, c.s, tmp);
      // the driver's right is (-tz, tx)
      c.x = tmp.x - tmp.tz * c.lat;
      c.z = tmp.z + tmp.tx * c.lat;
      const heading = Math.atan2(tmp.tx, tmp.tz);
      c.heading += Math.atan2(Math.sin(heading - c.heading), Math.cos(heading - c.heading)) * (1 - Math.exp(-8 * dt));
    }
  }
}
