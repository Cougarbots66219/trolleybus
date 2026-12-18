// Painted bus lanes: on some stretches of the main streets the lane under the wires is red and
// marked BUS ONLY, as in San Francisco. Pure TypeScript: no React, no three.js.
import type { Edge } from "./network";
import { BOUNDS } from "./world";

/** Half the width of the red paint, centred under the wires. */
export const BUS_LANE_HALF_WIDTH = 1.7;
/** The lettering repeats this often along the lane. */
export const BUS_LANE_MARK_EVERY = 36;

/** Only the widest roads have room for a lane of their own next to the car lanes. */
const MIN_KERB_ROOM = 5;
/** Bus lanes are a downtown thing: the middle of the city, between these shares of its width and height. */
const DOWNTOWN = { x0: 0.3, x1: 0.72, z0: 0.12, z1: 0.9 };

/** Whether a wired lane is painted as a bus lane. */
export function isBusLane(e: Edge): boolean {
  const a = e.pts[0];
  const b = e.pts[e.pts.length - 1];
  if (e.kind !== "lane" || !a || !b || e.curb < MIN_KERB_ROOM) return false;
  const u = ((a.x + b.x) / 2 - BOUNDS.minX) / (BOUNDS.maxX - BOUNDS.minX);
  const v = ((a.z + b.z) / 2 - BOUNDS.minZ) / (BOUNDS.maxZ - BOUNDS.minZ);
  return u > DOWNTOWN.x0 && u < DOWNTOWN.x1 && v > DOWNTOWN.z0 && v < DOWNTOWN.z1;
}
