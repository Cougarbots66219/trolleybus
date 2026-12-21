// Painted bus lanes: on some stretches of the main streets the lane under the wires is red and
// marked BUS ONLY, as in San Francisco. Pure TypeScript: no React, no three.js.
import type { Edge } from "./network";
import { railTransitOnly } from "./rail";
import { BOUNDS } from "./world";

/** Half the width of the red paint, centred under the wires. */
export const BUS_LANE_HALF_WIDTH = 1.7;
/** The lettering repeats this often along the lane. */
export const BUS_LANE_MARK_EVERY = 36;

/** Only the widest roads have room for a lane of their own next to the car lanes. */
const MIN_KERB_ROOM = 5;
/** Bus lanes are a downtown thing: the middle of the city, between these shares of its width and height. */
const DOWNTOWN = { x0: 0.1, x1: 0.9, z0: 0.06, z1: 0.95 };

/** Whether a wired lane is painted as a bus lane. */
export function isBusLane(e: Edge): boolean {
  const a = e.pts[0];
  const b = e.pts[e.pts.length - 1];
  if (e.kind !== "lane" || !a || !b || e.curb < MIN_KERB_ROOM) return false;
  const u = ((a.x + b.x) / 2 - BOUNDS.minX) / (BOUNDS.maxX - BOUNDS.minX);
  const v = ((a.z + b.z) / 2 - BOUNDS.minZ) / (BOUNDS.maxZ - BOUNDS.minZ);
  if (!(u > DOWNTOWN.x0 && u < DOWNTOWN.x1 && v > DOWNTOWN.z0 && v < DOWNTOWN.z1)) return false;
  return !besideTramLane(a, b);
}

/** Two transit-only lanes are never side by side: a car lane always lies between them. */
export const TRANSIT_LANE_GAP = 3;

/** A tram-only stop lane runs right beside this lane somewhere along it. */
function besideTramLane(a: { x: number; z: number }, b: { x: number; z: number }): boolean {
  const alongX = Math.abs(b.x - a.x) > Math.abs(b.z - a.z);
  const reach = BUS_LANE_HALF_WIDTH + TRANSIT_LANE_GAP;
  return railTransitOnly().some((t) =>
    alongX
      ? Math.min(a.x, b.x) < t.maxX &&
        Math.max(a.x, b.x) > t.minX &&
        a.z > t.minZ - reach &&
        a.z < t.maxZ + reach
      : Math.min(a.z, b.z) < t.maxZ &&
        Math.max(a.z, b.z) > t.minZ &&
        a.x > t.minX - reach &&
        a.x < t.maxX + reach,
  );
}
