// A bounded pool of walkers on sidewalks and signal-controlled crosswalks.
import { type Network, type Pt, pointAt } from "./network";
import { signalOffset, pedestrianMayStart, type TransitPriority } from "./signals";
import { AVENUES, STREETS, TERMINAL_SITES, OBSTACLES, BOUNDS } from "./world";

export const SIDEWALK_WALKERS = 192;
export const CROSSWALK_WALKERS = 32;
export const PARKED_CAR_LIMIT = 128;

export interface ParkedCar {
  x: number;
  z: number;
  heading: number;
  look: number;
}

/** Curb parking on side streets only: the wide roads carry cycle and transit lanes. */
export function createParkedCars(bx: number, bz: number): ParkedCar[] {
  const cars: ParkedCar[] = [];
  const blocked = [...OBSTACLES, ...TERMINAL_SITES];
  for (const [alongX, roads, crossings] of [
    [false, AVENUES, STREETS],
    [true, STREETS, AVENUES],
  ] as const) {
    for (const road of roads) {
      if (road.w >= 16 || Math.abs(road.c - (alongX ? bz : bx)) > 300) continue;
      const focus = alongX ? bx : bz;
      for (let along = Math.ceil((focus - 300) / 11) * 11; along < focus + 300; along += 11) {
        if (crossings.some((r) => Math.abs(r.c - along) < r.w / 2 + 9)) continue;
        for (const side of [-1, 1]) {
          const across = road.c + side * (road.w / 2 - 1.25);
          const x = alongX ? along : across,
            z = alongX ? across : along;
          if (Math.hypot(x - bx, z - bz) > 320) continue;
          if (
            x < BOUNDS.minX + 3 ||
            x > BOUNDS.maxX - 3 ||
            z < BOUNDS.minZ + 3 ||
            z > BOUNDS.maxZ - 3
          )
            continue;
          if (
            blocked.some(
              (b) => x > b.minX - 3 && x < b.maxX + 3 && z > b.minZ - 3 && z < b.maxZ + 3,
            )
          )
            continue;
          cars.push({
            x,
            z,
            heading: alongX ? (side * Math.PI) / 2 : side < 0 ? 0 : Math.PI,
            look: cars.length % 4,
          });
        }
      }
    }
  }
  return cars
    .sort((a, b) => Math.hypot(a.x - bx, a.z - bz) - Math.hypot(b.x - bx, b.z - bz))
    .slice(0, PARKED_CAR_LIMIT);
}

export function parkedCarCircles(cars: readonly ParkedCar[]) {
  return cars.flatMap((c) =>
    [-1.1, 1.1].map((o) => ({
      x: c.x + Math.sin(c.heading) * o,
      z: c.z + Math.cos(c.heading) * o,
      r: 1.05,
    })),
  );
}

export interface Walker {
  a: Pt;
  b: Pt;
  x: number;
  z: number;
  s: number;
  len: number;
  direction: 1 | -1;
  heading: number;
  moving: boolean;
  crossing: boolean;
  offset: number;
  alongAvenue: boolean;
  speed: number;
  pause: number;
  distance: number;
  crossingCenter?: Pt;
}
export interface StreetLife {
  walkers: Walker[];
}

function route(a: Pt, b: Pt, crossing: boolean, offset = 0, alongAvenue = false, s = 0): Walker {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  return {
    a,
    b,
    len,
    s,
    x: a.x + ((b.x - a.x) * s) / len,
    z: a.z + ((b.z - a.z) * s) / len,
    direction: 1,
    heading: Math.atan2(b.x - a.x, b.z - a.z),
    moving: false,
    crossing,
    offset,
    alongAvenue,
    speed: 0,
    pause: 0,
    distance: 0,
  };
}

export function createStreetLife(net: Network, bx: number, bz: number): StreetLife {
  const walkers: Walker[] = [];
  const sample = { x: 0, z: 0, tx: 0, tz: 0 };
  const lanes = net.edges
    .filter((e) => e.kind === "lane" && e.len > 35)
    .sort((a, b) => {
      pointAt(a, a.len / 2, sample);
      const da = Math.hypot(sample.x - bx, sample.z - bz);
      pointAt(b, b.len / 2, sample);
      return da - Math.hypot(sample.x - bx, sample.z - bz);
    });
  for (let i = 0; i < SIDEWALK_WALKERS; i++) {
    const e = lanes[i % Math.max(1, Math.min(lanes.length, 32))];
    if (!e) break;
    const a = pointAt(e, 5, { ...sample }),
      b = pointAt(e, e.len - 5, { ...sample });
    const r = e.curb + 0.9 + (Math.floor(i / 32) % 3) * 0.55;
    const p = { x: a.x - a.tz * r, z: a.z + a.tx * r },
      q = { x: b.x - b.tz * r, z: b.z + b.tx * r };
    if (
      [p, q].some((p) =>
        TERMINAL_SITES.some((s) => p.x > s.minX && p.x < s.maxX && p.z > s.minZ && p.z < s.maxZ),
      )
    )
      continue;
    walkers.push(route(p, q, false, 0, false, (i * 17.3) % (e.len - 10)));
  }
  const junctions = [...net.junctions].sort(
    (a, b) => Math.hypot(a.x - bx, a.z - bz) - Math.hypot(b.x - bx, b.z - bz),
  );
  for (const [i, j] of Array.from(
    { length: CROSSWALK_WALKERS },
    (_, i) => junctions[i % Math.min(12, junctions.length)],
  ).entries()) {
    if (!j) continue;
    const av = AVENUES.find((a) => Math.abs(a.c - j.x) < 0.1),
      st = STREETS.find((s) => Math.abs(s.c - j.z) < 0.1);
    if (!av || !st) continue;
    const x = j.x + av.w / 2 + 1.1 + Math.floor(i / 12) * 0.45;
    const a = { x, z: j.z - st.w / 2 - 1.25 },
      b = { x, z: j.z + st.w / 2 + 1.25 };
    const walker = route(a, b, true, signalOffset(j.x, j.z), true);
    walker.crossingCenter = j;
    if (i % 2) {
      walker.s = walker.len;
      walker.direction = -1;
      walker.x = b.x;
      walker.z = b.z;
    }
    walkers.push(walker);
  }
  return { walkers };
}

export function stepStreetLife(
  life: StreetLife,
  dt: number,
  clock: number,
  priority?: TransitPriority,
) {
  for (const [i, p] of life.walkers.entries()) {
    const waiting = p.s <= 0 || p.s >= p.len;
    // Finish crossing once committed, even if the signal changes midway.
    const speed = 1.1 + (i % 4) * 0.1;
    p.pause = Math.max(0, p.pause - dt);
    const offset = p.crossingCenter
      ? signalOffset(p.crossingCenter.x, p.crossingCenter.z, priority)
      : p.offset;
    const allowed =
      p.pause === 0 &&
      (!p.crossing || !waiting || pedestrianMayStart(clock, offset, p.len / speed + 1));
    // Slow down at the end of a sidewalk, rather than instantly reversing at full speed.
    const remaining = p.direction === 1 ? p.len - p.s : p.s;
    const target = allowed ? Math.min(speed, Math.sqrt(2 * 1.5 * remaining)) : 0;
    p.speed += Math.max(-2 * dt, Math.min(1.5 * dt, target - p.speed));
    const before = p.s;
    if (allowed) p.s = Math.max(0, Math.min(p.len, p.s + p.direction * p.speed * dt));
    p.distance += Math.abs(p.s - before);
    p.moving = Math.abs(p.s - before) > 0.00001;
    if (allowed && (p.direction === 1 ? p.s >= p.len - 0.015 : p.s <= 0.015)) {
      p.s = p.direction === 1 ? p.len : 0;
      p.direction = p.direction === 1 ? -1 : 1;
      p.pause = 2 + (i % 4) * 0.7;
      p.speed = 0;
      p.moving = false;
    }
    const t = p.s / p.len;
    p.x = p.a.x + (p.b.x - p.a.x) * t;
    p.z = p.a.z + (p.b.z - p.a.z) * t;
    const heading = Math.atan2((p.b.x - p.a.x) * p.direction, (p.b.z - p.a.z) * p.direction);
    p.heading +=
      Math.atan2(Math.sin(heading - p.heading), Math.cos(heading - p.heading)) *
      (1 - Math.exp(-4 * dt));
  }
}
