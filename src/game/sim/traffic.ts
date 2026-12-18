// Background traffic: cars follow the inner lanes, queue behind each other and the bus,
// and take turns at junctions. Pure TypeScript.
import { type Network, type Sample, pointAt } from "./network";
import { RED, YELLOW, signalOffset, signalState } from "./signals";

export interface Car {
  edge: number;
  s: number;
  v: number;
  next: number;
  x: number;
  z: number;
  heading: number;
  look: number;
}

export interface Traffic {
  net: Network;
  cars: Car[];
  locks: { h: number; n: number }[];
  /** when each crossing's stoplight starts its cycle */
  offsets: number[];
}

const CRUISE = 10;
const TURN_SPEED = 5.5;
const CAR_GAP = 7;
const tmp: Sample = { x: 0, z: 0, tx: 0, tz: 1 };

export function createTraffic(net: Network, count: number): Traffic {
  const lanes = net.edges.filter((e) => e.kind === "lane" && e.len > 30);
  const cars: Car[] = [];
  for (let i = 0; i < count && lanes.length > 0; i++) {
    const e = lanes[(i * 7 + 3) % lanes.length];
    if (!e) continue;
    const s = 6 + ((i * 37) % Math.max(1, Math.floor(e.len - 20)));
    pointAt(e, s, tmp);
    cars.push({ edge: e.id, s, v: 0, next: -1, x: tmp.x, z: tmp.z, heading: Math.atan2(tmp.tx, tmp.tz), look: i });
  }
  return { net, cars, locks: net.junctions.map(() => ({ h: -1, n: 0 })), offsets: net.junctions.map((j) => signalOffset(j.x, j.z)) };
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
  const far = cars.filter((c) => Math.hypot(c.x - bx, c.z - bz) > FAR && net.edges[c.edge]?.kind === "lane");
  if (far.length === 0) return;
  const near = net.edges.filter((e) => {
    if (e.kind !== "lane" || e.len < 30) return false;
    pointAt(e, e.len / 2, tmp);
    const d = Math.hypot(tmp.x - bx, tmp.z - bz);
    return d > SPAWN_MIN && d < SPAWN_MAX;
  });
  if (near.length === 0) return;
  for (const c of far) {
    const e = near[Math.floor(Math.random() * near.length)];
    if (!e) continue;
    const s = 8 + Math.random() * (e.len - 20);
    pointAt(e, s, tmp);
    if (Math.hypot(tmp.x - bx, tmp.z - bz) < SPAWN_MIN - 30) continue;
    if (cars.some((o) => o !== c && o.edge === e.id && Math.abs(o.s - s) < 14)) continue;
    c.edge = e.id;
    c.s = s;
    c.v = CRUISE * 0.6;
    c.next = -1;
    c.x = tmp.x;
    c.z = tmp.z;
    c.heading = Math.atan2(tmp.tx, tmp.tz);
  }
}

export function stepTraffic(t: Traffic, dt: number, busPts: readonly { x: number; z: number }[], clock = 0) {
  const { net, cars, locks } = t;
  for (const c of cars) {
    const e = net.edges[c.edge];
    if (!e) continue;
    if (c.next < 0) {
      const outs = net.nodes[e.to]?.out ?? [];
      c.next = outs[Math.floor(Math.random() * outs.length)] ?? -1;
    }
    let gap = Infinity;
    for (const o of cars) {
      if (o === c) continue;
      if (o.edge === c.edge && o.s > c.s) gap = Math.min(gap, o.s - c.s - CAR_GAP);
      else if (o.edge === c.next) gap = Math.min(gap, e.len - c.s + o.s - CAR_GAP);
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
    // wait at a red light, and at a yellow one when there is still room to stop
    const light = e.kind === "lane" && nextEdge ? signalState(clock, t.offsets[nextEdge.junction] ?? 0, e.heading % 2 === 0) : undefined;
    const toLine = e.len - c.s;
    if (light === RED || (light === YELLOW && toLine > 2 + (c.v * c.v) / 8)) gap = Math.min(gap, toLine - 0.6);
    const limit = e.kind === "lane" ? CRUISE : TURN_SPEED;
    const want = gap <= 0 ? 0 : Math.min(limit, Math.sqrt(2 * 2.5 * gap));
    c.v += Math.max(-7 * dt, Math.min(2.2 * dt, want - c.v));
    if (c.v < 0) c.v = 0;
    c.s += c.v * dt;
    if (c.s >= e.len) {
      if (!nextEdge || !mayEnter || light === RED) {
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
        c.edge = nextEdge.id;
        c.next = -1;
      }
    }
    const cur = net.edges[c.edge];
    if (cur) {
      pointAt(cur, c.s, tmp);
      c.x = tmp.x;
      c.z = tmp.z;
      c.heading = Math.atan2(tmp.tx, tmp.tz);
    }
  }
}
