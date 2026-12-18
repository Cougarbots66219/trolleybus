// Stoplights: every crossing of two wide roads has one, running a fixed cycle.
// Pure TypeScript: no React, no three.js.
import { GRID_AVENUES, GRID_STREETS } from "./routes";
import type { RoadSpec } from "./world";

export const GREEN_TIME = 14;
export const YELLOW_TIME = 3;
/** Both ways show red for a moment so the crossing can clear. */
export const CLEAR_TIME = 1.5;
export const SIGNAL_CYCLE = 2 * (GREEN_TIME + YELLOW_TIME + CLEAR_TIME);

export const RED = 0;
export const YELLOW = 1;
export const GREEN = 2;
export type Light = 0 | 1 | 2;

/** Crossings do not all change together: each starts its cycle at its own moment. */
export function signalOffset(x: number, z: number): number {
  const n = Math.round(x) * 7 + Math.round(z) * 13;
  return ((n % 37) + 37) % 37;
}

/** What a light shows to traffic on the avenue (north-south) or on the street (east-west). */
export function signalState(clock: number, offset: number, alongAvenue: boolean): Light {
  const t = (((clock + offset + (alongAvenue ? 0 : SIGNAL_CYCLE / 2)) % SIGNAL_CYCLE) + SIGNAL_CYCLE) % SIGNAL_CYCLE;
  return t < GREEN_TIME ? GREEN : t < GREEN_TIME + YELLOW_TIME ? YELLOW : RED;
}

const roadAt = (roads: RoadSpec[], c: number) => roads.find((r) => Math.abs(c - r.c) < r.w / 2);

/** The signalled crossing a point stands in, if any. */
export function crossingAt(x: number, z: number): { x: number; z: number } | null {
  const av = roadAt(GRID_AVENUES, x);
  const st = roadAt(GRID_STREETS, z);
  return av && st ? { x: av.c, z: st.c } : null;
}

export interface LightAhead {
  state: Light;
  /** metres to the near kerb of the crossing */
  dist: number;
}

/** The next stoplight ahead of a vehicle at (x, z) facing (fx, fz) on a wide road. */
export function lightAhead(x: number, z: number, fx: number, fz: number, clock: number): LightAhead | null {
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
  const offset = alongAvenue ? signalOffset(own.c, cross.c) : signalOffset(cross.c, own.c);
  return { state: signalState(clock, offset, alongAvenue), dist };
}
