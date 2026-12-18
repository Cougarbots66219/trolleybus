// How crossings of two wide roads are controlled. Where bus routes meet or turn, and where two trunk
// roads cross, a stoplight runs a fixed cycle. Everywhere else the crossing is a two-way stop: the side
// road has stop signs and the road the bus route runs along goes straight through.
// Pure TypeScript: no React, no three.js.
import { GRID_AVENUES, GRID_STREETS, wiredAt } from "./routes";
import type { RoadSpec } from "./world";

export const GREEN_TIME = 14;
export const YELLOW_TIME = 3;
/** Both ways show red for a moment so the crossing can clear. */
export const CLEAR_TIME = 1.5;
export const LEFT_TIME = 6;
export const WALK_TIME = 26;
export const VEHICLE_HALF = LEFT_TIME + CLEAR_TIME + GREEN_TIME + YELLOW_TIME + CLEAR_TIME;
export const SIGNAL_CYCLE = 2 * VEHICLE_HALF + WALK_TIME + CLEAR_TIME;

export const RED = 0;
export const YELLOW = 1;
export const GREEN = 2;
export type Light = 0 | 1 | 2;

/** Crossings do not all change together: each starts its cycle at its own moment. */
export function signalOffset(x: number, z: number, priority?: TransitPriority): number {
  const n = Math.round(x) * 7 + Math.round(z) * 13;
  return ((n % 37) + 37) % 37 + (priority?.entries.get(spot(x, z))?.shift ?? 0);
}

interface PriorityEntry {
  x: number; z: number; shift: number; extension: number; lastRequest: number; cooldown: number;
  pending?: { at: number; target: number; yellowAt?: number; yellowTarget?: number };
}
export interface TransitPriority { entries: Map<string, PriorityEntry>; version: number }
export const createTransitPriority = (): TransitPriority => ({ entries: new Map(), version: 0 });
const setPriorityPhase = (p: TransitPriority, e: PriorityEntry, at: number, target: number) => {
  e.shift = target - at - signalOffset(e.x, e.z);
  p.version++;
};
/** Advance only from the game's stepper. Every lamp and road user reads this same shifted cycle. */
export function stepTransitPriority(p: TransitPriority, clock: number) {
  for (const e of p.entries.values()) {
    const pending = e.pending;
    if (!pending) continue;
    if (pending.yellowAt !== undefined && pending.yellowTarget !== undefined && clock >= pending.yellowAt) {
      setPriorityPhase(p, e, pending.yellowAt, pending.yellowTarget);
      delete pending.yellowAt;
      delete pending.yellowTarget;
    }
    if (clock >= pending.at) {
      setPriorityPhase(p, e, pending.at, pending.target);
      delete e.pending;
      e.extension = 0;
      e.cooldown = clock + 10;
    }
  }
}
/** Early green / up to eight extra green seconds, never skipping yellow, all-red or a WALK phase. */
export function requestTransitPriority(p: TransitPriority, clock: number, x: number, z: number, axis: boolean, left = false) {
  if (controlAt(x, z) !== "signal") return;
  const key = spot(x, z);
  let e = p.entries.get(key);
  if (!e) { e = { x, z, shift: 0, extension: 0, lastRequest: clock, cooldown: 0 }; p.entries.set(key, e); }
  const offset = signalOffset(x, z, p);
  const t = cycleTime(clock, offset);
  const protectedLeft = left && protectedAt(x, z);
  const target = (axis ? 0 : VEHICLE_HALF) + (protectedLeft ? 0 : LEFT_TIME + CLEAR_TIME);
  const duration = protectedLeft ? LEFT_TIME : GREEN_TIME;
  if (t >= target && t < target + duration) {
    const dt = Math.max(0, Math.min(0.05, clock - e.lastRequest));
    if (t > target + duration - 3 && e.extension < 8 && !e.pending) {
      const extend = Math.min(dt, 8 - e.extension);
      e.shift -= extend; e.extension += extend; p.version++;
    }
    e.lastRequest = clock;
    return;
  }
  e.lastRequest = clock;
  if (e.pending || clock < e.cooldown) return;
  let wait: number;
  let yellowAt: number | undefined, yellowTarget: number | undefined;
  if (t >= 2 * VEHICLE_HALF) {
    wait = SIGNAL_CYCLE - t; // finish the walk and its clearance, even if nobody seems to be walking
  } else {
    const half = t >= VEHICLE_HALF ? VEHICLE_HALF : 0;
    const phase = t - half;
    const start = LEFT_TIME + CLEAR_TIME;
    if (phase < start) wait = start - phase; // protected turn and its all-red
    else if (phase < start + GREEN_TIME) {
      const minimum = Math.max(0, 6 - (phase - start));
      yellowAt = clock + minimum;
      yellowTarget = half + start + GREEN_TIME;
      wait = minimum + YELLOW_TIME + CLEAR_TIME;
    } else wait = VEHICLE_HALF - phase; // finish yellow and all-red
  }
  e.pending = { at: clock + wait, target,
    ...(yellowAt === undefined ? {} : { yellowAt }), ...(yellowTarget === undefined ? {} : { yellowTarget }) };
  stepTransitPriority(p, clock);
}

/** What a light shows to traffic on the avenue (north-south) or on the street (east-west). */
export function signalState(clock: number, offset: number, alongAvenue: boolean): Light {
  const t = cycleTime(clock, offset) - (alongAvenue ? 0 : VEHICLE_HALF);
  const start = LEFT_TIME + CLEAR_TIME;
  return t >= start && t < start + GREEN_TIME
    ? GREEN
    : t >= start + GREEN_TIME && t < start + GREEN_TIME + YELLOW_TIME
      ? YELLOW
      : RED;
}

const cycleTime = (clock: number, offset: number) =>
  (((clock + offset) % SIGNAL_CYCLE) + SIGNAL_CYCLE) % SIGNAL_CYCLE;
/** Dedicated walk phase: no vehicles have green, including protected turns. */
export const pedestrianState = (clock: number, offset: number): Light => {
  const t = cycleTime(clock, offset);
  return t >= 2 * VEHICLE_HALF && t < 2 * VEHICLE_HALF + WALK_TIME ? GREEN : RED;
};
export const pedestrianMayStart = (clock: number, offset: number, crossingSeconds: number) => {
  const t = cycleTime(clock, offset) - 2 * VEHICLE_HALF;
  return t >= 0 && t + crossingSeconds + 0.5 < WALK_TIME;
};
/** Protected left arrows at crossings of two 24-metre trunk roads. */
export const protectedAt = (x: number, z: number) =>
  GRID_AVENUES.some((a) => Math.abs(a.c - x) < 0.1 && a.w >= 24) &&
  GRID_STREETS.some((s) => Math.abs(s.c - z) < 0.1 && s.w >= 24);
export function movementState(
  clock: number,
  x: number,
  z: number,
  alongAvenue: boolean,
  left = false,
  priority?: TransitPriority,
): Light {
  const offset = signalOffset(x, z, priority);
  if (left && protectedAt(x, z)) {
    const t = cycleTime(clock, offset) - (alongAvenue ? 0 : VEHICLE_HALF);
    return t >= 0 && t < LEFT_TIME ? GREEN : RED;
  }
  return signalState(clock, offset, alongAvenue);
}

/** "signal": a stoplight. Otherwise a two-way stop, named after the road whose traffic has the stop signs. */
export type Control = "signal" | "avenueStops" | "streetStops";

const TRUNK = 24;

/** How the crossing of wide avenue i and wide street j is controlled. */
export function crossingControl(i: number, j: number): Control {
  const av = GRID_AVENUES[i];
  const st = GRID_STREETS[j];
  const wired = wiredAt(i, j);
  if ((wired.avenue && wired.street) || ((av?.w ?? 0) >= TRUNK && (st?.w ?? 0) >= TRUNK))
    return "signal";
  if (wired.avenue) return "streetStops";
  if (wired.street) return "avenueStops";
  // no bus route here: the narrower road gives way
  return (av?.w ?? 0) >= (st?.w ?? 0) ? "streetStops" : "avenueStops";
}

const spot = (x: number, z: number) => `${Math.round(x)}:${Math.round(z)}`;
const controls = new Map<string, Control>();
GRID_AVENUES.forEach((a, i) =>
  GRID_STREETS.forEach((s, j) => controls.set(spot(a.c, s.c), crossingControl(i, j))),
);

/** How the crossing centred on (x, z) is controlled. */
export const controlAt = (x: number, z: number): Control => controls.get(spot(x, z)) ?? "signal";

/** Whether traffic driving along the avenue (or along the street) has a stop sign at a crossing. */
export const mustStop = (control: Control, alongAvenue: boolean) =>
  control === (alongAvenue ? "avenueStops" : "streetStops");

const roadAt = (roads: RoadSpec[], c: number) => roads.find((r) => Math.abs(c - r.c) < r.w / 2);

/** The signalled crossing a point stands in, if any. */
export function crossingAt(x: number, z: number): { x: number; z: number } | null {
  const av = roadAt(GRID_AVENUES, x);
  const st = roadAt(GRID_STREETS, z);
  return av && st ? { x: av.c, z: st.c } : null;
}

export interface LightAhead {
  crossing?: { x: number; z: number };
  /** "signal": a stoplight; "stop": a stop sign for this vehicle; "through": the cross traffic has the stop signs */
  control: "signal" | "stop" | "through";
  /** what a stoplight shows; red at a stop sign, green where this road goes through */
  state: Light;
  /** metres to the near kerb of the crossing */
  dist: number;
}

/** The next controlled crossing ahead of a vehicle at (x, z) facing (fx, fz) on a wide road. */
export function lightAhead(
  x: number,
  z: number,
  fx: number,
  fz: number,
  clock: number,
  left = false,
  priority?: TransitPriority,
): LightAhead | null {
  const alongAvenue = Math.abs(fz) > Math.abs(fx);
  const own = roadAt(alongAvenue ? GRID_AVENUES : GRID_STREETS, alongAvenue ? x : z);
  if (!own) return null;
  const pos = alongAvenue ? z : x;
  const dir = Math.sign(alongAvenue ? fz : fx);
  let dist = Infinity;
  let cross: RoadSpec | undefined;
  for (const r of alongAvenue ? GRID_STREETS : GRID_AVENUES) {
    const d = (r.c - pos) * dir - r.w / 2;
    if (d > 0 && d < dist) {
      dist = d;
      cross = r;
    }
  }
  if (!cross) return null;
  const ax = alongAvenue ? own.c : cross.c;
  const sz = alongAvenue ? cross.c : own.c;
  const control = controlAt(ax, sz);
  const crossing = { x: ax, z: sz };
  if (pedestrianState(clock, signalOffset(ax, sz, priority)) === GREEN) return { control: "signal", state: RED, dist, crossing };
  if (control !== "signal")
    return mustStop(control, alongAvenue)
      ? { control: "stop", state: RED, dist }
      : { control: "through", state: GREEN, dist };
  return { control, state: movementState(clock, ax, sz, alongAvenue, left, priority), dist, crossing };
}
