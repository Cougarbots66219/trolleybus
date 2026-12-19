// Sidewalk bulge-outs (kerb extensions), as on San Francisco's bus streets: at each stop the sidewalk
// comes out to meet the bus so it boards without leaving its lane, and at each two-way stop crossing the
// corners come out to shorten the walk across. They only ever fill the kerb-side strip the wires and
// the traffic lanes leave free.
// Pure TypeScript: no React, no three.js.
import { HALF_WIDTH } from "./bus";
import type { Edge, Pt } from "./network";
import { GRID_AVENUES, GRID_STREETS, wireOffset, wiredAt } from "./routes";

/** The gap left between the side of a bus under the wires and the face of a bulge-out. */
export const BULB_GAP = 0.6;
/** How far a stop's bulge-out reaches behind and ahead of the stop point, and the length of its sloped ends. */
export const STOP_BULB_BACK = 15;
export const STOP_BULB_AHEAD = 4;
const TAPER = 2.5;
/** How far a corner bulge-out runs back along each kerb. */
export const CORNER_BULB_LENGTH = 9;

/** How far a bulge-out comes out from a kerb that is `curb` metres from the middle of the bus lane. */
export const bulbDepth = (curb: number) => Math.max(0, curb - HALF_WIDTH - BULB_GAP);
const roadBulbDepth = (w: number) => bulbDepth(w / 2 - wireOffset(w));

export interface Bulb {
  kind: "stop" | "corner";
  /** outline on the ground; every other corner can be seen from the first one */
  pts: Pt[];
}

/** The bulge-out of a stop standing `s` metres along a wired lane. */
export function stopBulb(e: Edge, s: number): Bulb | null {
  const a = e.pts[0];
  const b = e.pts[e.pts.length - 1];
  const depth = bulbDepth(e.curb);
  if (!a || !b || depth < 0.5) return null;
  const dx = (b.x - a.x) / e.len;
  const dz = (b.z - a.z) / e.len;
  // the driver's right is (-dz, dx)
  const at = (along: number, right: number): Pt => ({
    x: a.x + dx * (s + along) - dz * right,
    z: a.z + dz * (s + along) + dx * right,
  });
  const face = e.curb - depth;
  return {
    kind: "stop",
    pts: [
      at(-STOP_BULB_BACK, face),
      at(STOP_BULB_AHEAD, face),
      at(STOP_BULB_AHEAD + TAPER, e.curb),
      at(-STOP_BULB_BACK - TAPER, e.curb),
    ],
  };
}

/** Keep the selected side-street extensions; route turns and trunk crossings need clear corners. */
export function cornerBulbs(): Bulb[] {
  const out: Bulb[] = [];
  const L = CORNER_BULB_LENGTH;
  GRID_AVENUES.forEach((av, i) => {
    GRID_STREETS.forEach((st, j) => {
      const wired = wiredAt(i, j);
      if ((wired.avenue && wired.street) || (av.w >= 24 && st.w >= 24)) return;
      const da = roadBulbDepth(av.w);
      const ds = roadBulbDepth(st.w);
      if (da < 0.5 || ds < 0.5) return;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          // u runs from the kerb corner into the block along the street, v along the avenue
          const at = (u: number, v: number): Pt => ({
            x: av.c + sx * (av.w / 2 + u),
            z: st.c + sz * (st.w / 2 + v),
          });
          out.push({
            kind: "corner",
            pts: [at(-da, -ds), at(L - ds, -ds), at(L, 0), at(0, 0), at(0, L), at(-da, L - da)],
          });
        }
      }
    });
  });
  return out;
}

/** Distance from a point to the outline of a bulge-out, 0 when the point is on it. */
export function distanceToBulb(b: Bulb, x: number, z: number): number {
  const o = b.pts[0];
  let best = Infinity;
  let inside = false;
  for (let i = 0; i < b.pts.length; i++) {
    const p = b.pts[i];
    const q = b.pts[(i + 1) % b.pts.length];
    if (!p || !q || !o) continue;
    const ex = q.x - p.x;
    const ez = q.z - p.z;
    const t = Math.min(
      1,
      Math.max(0, ((x - p.x) * ex + (z - p.z) * ez) / (ex * ex + ez * ez || 1)),
    );
    best = Math.min(best, Math.hypot(p.x + ex * t - x, p.z + ez * t - z));
    // the outline is a fan of triangles round its first corner
    if (i > 0 && i < b.pts.length - 1) {
      const d1 = (p.x - o.x) * (z - o.z) - (p.z - o.z) * (x - o.x);
      const d2 = (q.x - p.x) * (z - p.z) - (q.z - p.z) * (x - p.x);
      const d3 = (o.x - q.x) * (z - q.z) - (o.z - q.z) * (x - q.x);
      if ((d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0)) inside = true;
    }
  }
  return inside ? 0 : best;
}
